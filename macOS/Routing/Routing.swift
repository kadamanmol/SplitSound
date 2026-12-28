import Foundation
import CoreAudio

struct Snapshot {
    var devices = [Device]()
    var sources = [Source]()
    var routes = [String: RouteInfo]()
    var saved = [String: Preference]()
    var message: String?
    var drops: UInt64 = 0
    var diagnostics = [String]()
}
enum Command {
    case refresh, sleep, wake, restoreAll, clear, dismiss, preferences
    case select(Source, Device)
    case restore(String)
    case volume(String, Float)
    case mute(String)
}
final class Session {
    var info: RouteInfo
    var capture: Capture
    var attempt: UInt64 = 0
    var rollback: RouteState?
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
        attempt &+= 1
        rollback = nil
        capture.suspend()
        info.state = .suspended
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
    private var pendingSave: DispatchWorkItem?
    private var lastScan = Date.distantPast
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
            flushPreferences()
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
        state.diagnostics = sessions.keys.sorted().compactMap { key -> String? in
            guard let s = self.sessions[key] else { return nil }
            return "\(s.info.state) · \(s.capture.diagnostics) · \(Int(s.info.device.rate)) Hz output"
        }
        if sessions.values.contains(where: { $0.capture.cleanupPending }) {
            state.message = "A previous output is still closing. SplitSound will retry."
        }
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
        pendingSave?.cancel()
        let task = DispatchWorkItem { [weak self] in self?.flushPreferences() }
        pendingSave = task
        queue.asyncAfter(deadline: .now() + .milliseconds(300), execute: task)
    }
    private func flushPreferences() {
        guard pendingSave != nil else { return }
        pendingSave?.cancel()
        pendingSave = nil
        guard remember else { return }
        if let data = try? JSONEncoder().encode(state.saved) { defaults.set(data, forKey: key) }
    }
    // Deadline-based readiness leaves the control queue free between checks.
    // A stop, suspension, or newer selection invalidates every older completion.
    private func begin(_ id: String, _ s: Session, _ target: Device, automaticResume: Bool = false) {
        s.attempt &+= 1
        let token = s.attempt
        s.rollback = s.rollback ?? s.info.state
        s.info.state = automaticResume ? .reconnecting : .preparing
        emit()
        do {
            try s.capture.begin(target)
            poll(id, s, target, token, .now() + .seconds(1))
        } catch { rollback(id, s, error) }
    }
    private func poll(_ id: String, _ s: Session, _ target: Device, _ token: UInt64, _ until: DispatchTime) {
        guard !stopped, sessions[id] === s, s.attempt == token else { return }
        do {
            if s.info.state == .reconnecting && !automatic {
                s.suspend()
                emit()
                return
            }
            if try s.capture.commit(target, gain: s.info.gain) {
                s.rollback = nil
                s.info.device = target
                s.info.state = .active
                s.lastProgress = Date()
                s.lastInput = Date()
                save(id, s.info)
                emit()
                queue.asyncAfter(deadline: .now() + .milliseconds(20)) { [weak self, weak s] in
                    guard let self, let s, self.sessions[id] === s else { return }
                    s.capture.reap()
                    if s.capture.cleanupPending { self.emit() }
                }
                return
            }
            guard DispatchTime.now() < until else { throw Failure("No complete audio buffer arrived. Check playback and permissions.") }
            queue.asyncAfter(deadline: .now() + .milliseconds(5)) { [weak self, weak s] in
                if let s { self?.poll(id, s, target, token, until) }
            }
        } catch { rollback(id, s, error) }
    }
    private func rollback(_ id: String, _ s: Session, _ error: Error) {
        s.capture.cancel()
        let previous = s.rollback ?? .inactive
        s.rollback = nil
        state.message = error.localizedDescription
        if previous == .inactive { remove(id) }
        else { s.info.state = previous }
        emit()
    }
    private func select(_ source: Source, _ device: Device) {
        guard !asleep else { return }
        state.message = nil
        if let existing = sessions[source.id] {
            guard existing.info.state != .failed else {
                state.message = "Restore the failed route and select the app again."
                return
            }
            begin(source.id, existing, device)
            return
        }
        let pref = state.saved[source.id]
        let level = pref?.device == device.id ? pref?.level ?? 0.65 : 0.65
        let info = RouteInfo(device: device, level: RoutePolicy.safeLevel(level), state: .inactive)
        let session = Session(info, Capture())
        sessions[source.id] = session
        do {
            guard let current = Hardware.sources()?.first(where: { $0.id == source.id }) else {
                throw Failure("Start playback in this app and try again.")
            }
            try session.capture.start(current)
            begin(source.id, session, device)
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
                if s.rollback == nil { save(id, s.info) }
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
            pendingSave?.cancel()
            pendingSave = nil
            state.saved = [:]
            defaults.removeObject(forKey: key)
        }
        emit()
    }
    private func refresh(checkProgress: Bool = false) {
        guard !stopped, !asleep else { return }
        retiring.removeAll { $0.stop() }
        // HAL events trigger full discovery. The watchdog normally checks counters only.
        let discover = !checkProgress || Date().timeIntervalSince(lastScan) >= 12 ||
            sessions.values.contains { $0.info.state != .active }
        if discover {
            if let outputs = Hardware.devices() { state.devices = outputs }
            if let apps = Hardware.sources() { state.sources = apps }
            lastScan = Date()
        }
        for (key,session) in Array(sessions) {
            if session.capture.cleanupPending { session.capture.reap() }
            if session.rollback != nil { continue }
            if session.capture.fault {
                session.suspend()
                session.info.state = .failed
                state.message = "The selected audio format exceeds the buffer capacity. Restore and choose a stereo device."
                continue
            }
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
            if session.info.state == .failed { continue }
            let currentRate = discover ? Hardware.rate(session.capture.aggregate) : session.capture.initialRate
            let formatChanged = currentRate > 0 && currentRate != session.capture.initialRate
            do {
                if formatChanged { throw Failure("Capture format changed.") }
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
                if !app.playing || !session.previouslyPlaying || output != session.rendered { session.lastProgress = Date() }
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
                begin(key, session, device, automaticResume: true)
            }
        }
        if discover { observe() }
        emit()
    }
}
