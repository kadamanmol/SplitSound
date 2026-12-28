import Foundation
import CoreAudio

typealias HALObject = AudioObjectID
struct Device: Identifiable, Equatable {
    let id: String
    let object: HALObject
    let name: String
    let rate: Double
}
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
    var gain: Float { muted ? 0 : RoutePolicy.safeLevel(level) }
}
enum RoutePolicy {
    static func canResume(_ device: Device?, preferred: String, enabled: Bool) -> Bool {
        enabled && device?.id == preferred
    }
    static func safeLevel(_ level: Float) -> Float {
        level.isFinite ? min(1, max(0, level)) : 0
    }
}
