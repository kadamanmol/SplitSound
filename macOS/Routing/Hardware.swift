import Foundation
import CoreAudio
import AppKit

struct Source: Identifiable {
    let id: String
    let name: String
    var processes: [HALObject]
    var playing: Bool
}
struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}
func requireOK(_ status: OSStatus, _ operation: String) throws {
    guard status != noErr else { return }
    let reason: String
    switch status {
    case kAudioUnitErr_FormatNotSupported: reason = "Select a stereo output at 44.1 or 48 kHz."
    case -20003: reason = "This buffer size exceeds capacity. Use stereo at 44.1 or 48 kHz."
    case -20001: reason = "No complete audio buffer arrived. Start playback and retry."
    case -20002: reason = "The selected output is unavailable. Check its connection."
    default: reason = "Check audio capture permission and device availability."
    }
    throw Failure("\(operation) failed (\(status)). \(reason)")
}

enum Hardware {
    static let system = HALObject(kAudioObjectSystemObject)
    static func address(_ key: AudioObjectPropertySelector,
                        _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal)
                        -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: key, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }
    static func list(_ id: HALObject, _ key: AudioObjectPropertySelector,
                     _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [HALObject]? {
        var a = address(key, scope)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(id, &a, 0, nil, &size) == noErr else { return nil }
        guard size > 0 else { return [] }
        let stride = MemoryLayout<HALObject>.stride
        guard Int(size) % stride == 0 else { return nil }
        var items = [HALObject](repeating: 0, count: Int(size) / stride)
        let status = items.withUnsafeMutableBytes { raw in
            AudioObjectGetPropertyData(id, &a, 0, nil, &size, raw.baseAddress!)
        }
        return status == noErr ? Array(items.prefix(Int(size) / stride)) : nil
    }
    static func string(_ id: HALObject, _ key: AudioObjectPropertySelector) -> String? {
        var a = address(key)
        var ref: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout.size(ofValue: ref))
        let status = AudioObjectGetPropertyData(id, &a, 0, nil, &size, &ref)
        guard status == noErr, let value = ref else { return nil }
        return value.takeRetainedValue() as String
    }
    static func number(_ id: HALObject, _ key: AudioObjectPropertySelector) -> UInt32 {
        var a = address(key), n: UInt32 = 0
        var size = UInt32(MemoryLayout.size(ofValue: n))
        return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &n) == noErr ? n : 0
    }
    static func rate(_ id: HALObject) -> Double {
        var a = address(kAudioDevicePropertyNominalSampleRate), n: Double = 0
        var size = UInt32(MemoryLayout.size(ofValue: n))
        return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &n) == noErr ? n : 0
    }
    static func devices() -> [Device]? {
        guard let all = list(system, kAudioHardwarePropertyDevices) else { return nil }
        return all.compactMap { id -> Device? in
            guard number(id, kAudioDevicePropertyDeviceIsAlive) != 0,
                  let streams = list(id, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput),
                  !streams.isEmpty, let uid = string(id, kAudioDevicePropertyDeviceUID),
                  !uid.hasPrefix("app.splitsound.tap.") else { return nil }
            return Device(id: uid, object: id, name: string(id, kAudioObjectPropertyName) ?? "Output \(id)", rate: rate(id))
        }.sorted { $0.name < $1.name }
    }
    static func sources() -> [Source]? {
        guard let all = list(system, kAudioHardwarePropertyProcessObjectList) else { return nil }
        var groups = [String: Source]()
        for id in all {
            let pid = pid_t(bitPattern: number(id, kAudioProcessPropertyPID))
            guard pid > 0, pid != ProcessInfo.processInfo.processIdentifier else { continue }
            let app = NSRunningApplication(processIdentifier: pid)
            let bundle = string(id, kAudioProcessPropertyBundleID) ?? app?.bundleIdentifier ?? ""
            if bundle == Bundle.main.bundleIdentifier || bundle == "com.apple.audio.coreaudiod" { continue }
            // Avoid combining unidentifiable processes or shared WebKit helpers.
            let base = bundle.components(separatedBy: ".helper").first ?? bundle
            let separate = base.isEmpty || base.hasPrefix("com.apple.WebKit.")
            let key = separate ? "pid-\(pid)" : base
            let label = app?.localizedName ?? (bundle.isEmpty ? "Audio" : base)
            let playing = number(id, kAudioProcessPropertyIsRunningOutput) != 0
            var group = groups[key] ?? Source(id: key, name: separate ? "\(label) (\(pid))" : label,
                                               processes: [], playing: false)
            group.processes.append(id)
            group.processes.sort()
            group.playing = group.playing || playing
            groups[key] = group
        }
        return groups.values.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
}

final class Listeners {
    struct Watch: Hashable { let id: HALObject; let key: AudioObjectPropertySelector }
    private var blocks = [Watch: AudioObjectPropertyListenerBlock]()
    let queue: DispatchQueue
    init(_ queue: DispatchQueue) { self.queue = queue }
    func observe(_ wanted: Set<Watch>, changed: @escaping () -> Void) {
        for watch in Set(blocks.keys).subtracting(wanted) {
            var addr = Hardware.address(watch.key)
            if let block = blocks.removeValue(forKey: watch) {
                AudioObjectRemovePropertyListenerBlock(watch.id, &addr, queue, block)
            }
        }
        for watch in wanted where blocks[watch] == nil {
            var addr = Hardware.address(watch.key)
            let block: AudioObjectPropertyListenerBlock = { _, _ in changed() }
            if AudioObjectAddPropertyListenerBlock(watch.id, &addr, queue, block) == noErr {
                blocks[watch] = block
            }
        }
    }
}
