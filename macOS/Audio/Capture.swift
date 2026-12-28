import CoreAudio
import Foundation

// Owned by the serial routing queue. A private input aggregate never contains a microphone.
final class Capture {
    private var tap: HALObject = 0
    private(set) var aggregate: HALObject = 0
    private var core: OpaquePointer?
    private let uuid = UUID()
    private var description: CATapDescription?
    private(set) var pids = [HALObject]()
    private(set) var initialRate: Double = 0
    private func descriptor(_ source: Source) -> CATapDescription {
        let tap = CATapDescription(stereoMixdownOfProcesses: source.processes)
        tap.uuid = uuid
        tap.name = "SplitSound - " + source.name
        tap.isPrivate = true
        tap.muteBehavior = .mutedWhenTapped
        return tap
    }
    func start(_ source: Source) throws {
        let desc = descriptor(source)
        description = desc
        let create = AudioHardwareCreateProcessTap(desc, &tap)
        try requireOK(create, "Audio capture")
        let sub: [String: Any] = [kAudioSubTapUIDKey: uuid.uuidString, kAudioSubTapDriftCompensationKey: true]
        let config: [String: Any] = [
            kAudioAggregateDeviceNameKey: "SplitSound - " + source.name,
            kAudioAggregateDeviceUIDKey: "app.splitsound.tap." + UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [sub]
        ]
        let status = AudioHardwareCreateAggregateDevice(config as CFDictionary, &aggregate)
        try requireOK(status, "Process tap device")
        let opened = SSCreate(aggregate, &core)
        try requireOK(opened, "Capture stream")
        initialRate = Hardware.rate(aggregate)
        pids = source.processes
    }
    func update(_ source: Source) throws {
        guard pids != source.processes else { return }
        let new = descriptor(source)
        var property = Hardware.address(kAudioTapPropertyDescription)
        var object = Unmanaged.passUnretained(new)
        let size = UInt32(MemoryLayout.size(ofValue: object))
        let code = AudioObjectSetPropertyData(tap, &property, 0, nil, size, &object)
        try requireOK(code, "Refreshing audio processes")
        description = new
        pids = source.processes
    }
    func connect(_ device: Device, gain: Float) throws {
        guard let core, Hardware.string(device.object, kAudioDevicePropertyDeviceUID) == device.id else {
            throw Failure("Output disconnected. Select another device.")
        }
        try requireOK(SSConnect(core, device.object, gain), "Output switch")
    }
    func level(_ gain: Float) { if let core { SSGain(core, gain) } }
    func suspend() { if let core { _ = SSSuspend(core) } }
    var drops: UInt32 { core.map { SSDrops($0) } ?? 0 }
    var inputFrames: UInt32 { core.map { SSFrames($0) } ?? 0 }
    var outputFrames: UInt32 { core.map { SSRendered($0) } ?? 0 }
    @discardableResult func stop() -> Bool {
        if let core {
            guard SSDestroy(core) == noErr else { return false }
            self.core = nil
        }
        if aggregate != 0 {
            guard AudioHardwareDestroyAggregateDevice(aggregate) == noErr else { return false }
            aggregate = 0
        }
        if tap != 0 {
            guard AudioHardwareDestroyProcessTap(tap) == noErr else { return false }
            tap = 0
        }
        description = nil
        return true
    }
    deinit { stop() }
}
