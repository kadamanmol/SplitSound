import Foundation
import CoreAudio

enum RouteState: Equatable {
    case inactive, preparing, active, suspended, reconnecting, restoring, failed
}
struct Preference: Codable, Equatable {
    var device: String
    var level: Float
}
struct RouteInfo {
    var device: Device
    var level: Float
    var muted = false
    var state: RouteState = .preparing
    var gain: Float { muted ? 0 : level }
}
struct Snapshot {
    var devices = [Device]()
    var sources = [Source]()
    var routes = [String: RouteInfo]()
    var saved = [String: Preference]()
    var message: String?
    var drops: UInt64 = 0
}
enum Command {
    case refresh, sleep, wake, restoreAll, clear, dismiss, preferences
    case select(Source, Device)
    case restore(String)
    case volume(String, Float)
    case mute(String)
}
enum RoutePolicy {
    static func canResume(_ device: Device?, preferred: String, enabled: Bool) -> Bool {
        enabled && device?.id == preferred
    }
    static func safeLevel(_ level: Float) -> Float {
        level.isFinite ? min(1, max(0, level)) : 0
    }
}
final class Session {
    var info: RouteInfo
    var capture: Capture
    var missingSince: Date?
    var rendered: UInt32 = 0
    var captured: UInt32 = 0
    var lastProgress = Date()
    var lastInput = Date()
    var previouslyPlaying = false
    init(_ info: RouteInfo, _ capture: Capture) {
        self.info = info
        self.capture = capture
    }
    func suspend() {
        capture.suspend()
        info.state = .suspended
    }
    func connect(_ device: Device) throws {
        try capture.connect(device, gain: info.gain)
        info.device = device
        info.state = .active
        lastProgress = Date()
        lastInput = Date()
    }
}

// All mutable state below, including HAL ownership, belongs to this private queue.
final class RoutingCoordinator {
    private let queue = DispatchQueue(label: "app.splitsound.routing", qos: .userInitiated)
    private lazy var listeners = Listeners(queue)
    private var sessions = [String: Session]()
    private var retiring = [Capture]()
    private var pending: DispatchWorkItem?
    private var timer: DispatchSourceTimer?
    private var asleep = false
    private var stopped = false
    private var state = Snapshot()
    private let publish: (Snapshot) -> Void
    private let defaults = UserDefaults.standard
    private let key = "routes.v1"
    private var remember: Bool { defaults.object(forKey: "remember") as? Bool ?? true }
    private var automatic: Bool { defaults.object(forKey: "reconnect") as? Bool ?? true }
    init(publish: @escaping (Snapshot) -> Void) {
        self.publish = publish
        if let data = defaults.data(forKey: key), remember {
            state.saved = (try? JSONDecoder().decode([String:Preference].self, from: data)) ?? [:]
        }
    }
    func send(_ command: Command) {
        queue.async { [weak self] in self?.apply(command) }
    }
    func finish() {
        queue.sync {
            stopped = true
            pending?.cancel()
            listeners.observe([]) {}
            timer?.cancel()
            for id in Array(sessions.keys) { remove(id) }
            retiring.removeAll { $0.stop() }
        }
    }
    private func emit() {
        state.routes = sessions.mapValues { $0.info }
        state.drops = sessions.values.reduce(UInt64(0)) { $0 + UInt64($1.capture.drops) }
        publish(state)
        let needed = !sessions.isEmpty || !retiring.isEmpty
        if needed && timer == nil && !stopped {
            let watchdog = DispatchSource.makeTimerSource(queue: queue)
            watchdog.schedule(deadline: .now() + 2, repeating: 2, leeway: .milliseconds(150))
            watchdog.setEventHandler { [weak self] in self?.refresh(checkProgress: true) }
            watchdog.resume()
            timer = watchdog
        } else if !needed {
            timer?.cancel()
            timer = nil
        }
    }
    private func schedule() {
        guard !stopped else { return }
        pending?.cancel()
        let task = DispatchWorkItem { [weak self] in self?.refresh() }
        pending = task
        queue.asyncAfter(deadline: .now() + .milliseconds(100), execute: task)
    }
    private func observe() {
        typealias W = Listeners.Watch
        var watches: Set<W> = [
            W(id: Hardware.system, key: kAudioHardwarePropertyDevices),
            W(id: Hardware.system, key: kAudioHardwarePropertyProcessObjectList)
        ]
        for device in state.devices {
            watches.insert(W(id: device.object, key: kAudioDevicePropertyDeviceIsAlive))
            watches.insert(W(id: device.object, key: kAudioDevicePropertyNominalSampleRate))
        }
        for source in state.sources {
            for pid in source.processes { watches.insert(W(id: pid, key: kAudioProcessPropertyIsRunningOutput)) }
        }
        for session in sessions.values {
            watches.insert(W(id: session.capture.aggregate, key: kAudioDevicePropertyNominalSampleRate))
        }
        listeners.observe(watches) { [weak self] in self?.schedule() }
    }
    private func retire(_ capture: Capture) {
        if !capture.stop() {
            retiring.append(capture)
            state.message = "Audio cleanup is still pending. Quit SplitSound if normal sound does not return."
        }
    }
    private func remove(_ key: String) {
        guard let route = sessions.removeValue(forKey: key) else { return }
        route.info.state = .restoring
        retire(route.capture)
    }
    private func save(_ id: String, _ info: RouteInfo) {
        guard remember, !id.hasPrefix("pid-") else { return }
        state.saved[id] = Preference(device: info.device.id, level: info.level)
        if let data = try? JSONEncoder().encode(state.saved) { defaults.set(data, forKey: key) }
    }
    private func select(_ source: Source, _ device: Device) {
        state.message = nil
        if let existing = sessions[source.id] {
            let previous = existing.info
            existing.info.state = .preparing
            emit()
            do {
                try existing.connect(device)
                save(source.id, existing.info)
            } catch {
                existing.info = previous
                state.message = error.localizedDescription
            }
            return
        }
        let pref = state.saved[source.id]
        let level = pref?.device == device.id ? pref?.level ?? 0.65 : 0.65
        let session = Session(RouteInfo(device: device, level: RoutePolicy.safeLevel(level)), Capture())
        sessions[source.id] = session
        emit()
        do {
            guard let current = Hardware.sources()?.first(where: { $0.id == source.id }) else {
                throw Failure("Start playback in this app and try again.")
            }
            try session.capture.start(current)
            try session.connect(device)
            save(source.id, session.info)
        } catch {
            remove(source.id)
            state.message = error.localizedDescription
        }
    }
    private func apply(_ command: Command) {
        guard !stopped else { return }
        switch command {
        case .refresh: refresh(); return
        case .select(let source, let target): select(source, target)
        case .volume(let id, let value):
            if let s = sessions[id] {
                s.info.level = RoutePolicy.safeLevel(value)
                s.capture.level(s.info.gain)
                save(id, s.info)
            }
        case .mute(let id):
            if let s = sessions[id] {
                s.info.muted.toggle()
                s.capture.level(s.info.gain)
            }
        case .sleep:
            asleep = true
            for s in sessions.values { s.suspend() }
        case .wake:
            asleep = false
            refresh()
            return
        case .restore(let id): remove(id)
        case .restoreAll:
            state.message = nil
            for id in Array(sessions.keys) { remove(id) }
        case .dismiss: state.message = nil
        case .preferences:
            if !remember { apply(.clear) }
            refresh()
            return
        case .clear:
            state.saved = [:]
            defaults.removeObject(forKey: key)
        }
        emit()
    }
    private func refresh(checkProgress: Bool = false) {
        guard !stopped, !asleep else { return }
        retiring.removeAll { $0.stop() }
        if let outputs = Hardware.devices() { state.devices = outputs }
        if let apps = Hardware.sources() { state.sources = apps }
        for (key,session) in Array(sessions) {
            guard let app = state.sources.first(where: { $0.id == key }) else {
                if session.missingSince == nil { session.missingSince = Date(); session.suspend() }
                if Date().timeIntervalSince(session.missingSince ?? Date()) > 8 {
                    remove(key)
                    state.message = "An audio source closed. Restart its route if playback resumes."
                }
                continue
            }
            session.missingSince = nil
            let device = state.devices.first { $0.id == session.info.device.id }
            let currentRate = Hardware.rate(session.capture.aggregate)
            let formatChanged = currentRate > 0 && currentRate != session.capture.initialRate
            do {
                if formatChanged || session.info.state == .failed { throw Failure("Capture format changed.") }
                try session.capture.update(app)
            } catch {
                // Some drivers reject in-place membership changes. Establish a
                // muted replacement tap before retiring the previous one.
                let replacement = Capture()
                do {
                    try replacement.start(app)
                    session.suspend()
                    let old = session.capture
                    session.capture = replacement
                    retire(old)
                } catch {
                    retire(replacement)
                    session.suspend()
                    session.info.state = .failed
                    state.message = "Capture changed for \(app.name). Normal speaker audio may resume. Restore and retry."
                    continue
                }
            }
            if session.info.state == .active && device != session.info.device { session.suspend() }
            if checkProgress && session.info.state == .active {
                let output = session.capture.outputFrames
                let input = session.capture.inputFrames
                if output != session.rendered { session.lastProgress = Date() }
                if input != session.captured || !app.playing || !session.previouslyPlaying { session.lastInput = Date() }
                session.previouslyPlaying = app.playing
                session.rendered = output
                session.captured = input
                if Date().timeIntervalSince(session.lastProgress) > 4 { session.suspend() }
                if Date().timeIntervalSince(session.lastInput) > 6 {
                    state.message = "No audio from \(app.name). Check permissions or protected playback. Restore and retry."
                    session.lastInput = Date()
                }
            }
            if session.info.state == .suspended, let device,
               RoutePolicy.canResume(device, preferred: session.info.device.id, enabled: automatic) {
                session.info.state = .reconnecting
                do { try session.connect(device) }
                catch { session.info.state = .suspended; state.message = error.localizedDescription }
            }
        }
        observe()
        emit()
    }
}
