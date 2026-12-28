import XCTest
@testable import SplitSoundPolicy

final class PolicyTests: XCTestCase {
    let headphones = Device(id: "personal", object: 21, name: "Headphones", rate: 48000)
    func testReconnectionByPersistentIdentity() {
        let sameName = Device(id: "guest", object: 21, name: "Headphones", rate: 48000)
        let newObject = Device(id: "personal", object: 98, name: "New name", rate: 44100)
        XCTAssertFalse(RoutePolicy.canResume(sameName, preferred: headphones.id, enabled: true))
        XCTAssertTrue(RoutePolicy.canResume(newObject, preferred: headphones.id, enabled: true))
        XCTAssertFalse(RoutePolicy.canResume(nil, preferred: headphones.id, enabled: true))
        XCTAssertFalse(RoutePolicy.canResume(headphones, preferred: headphones.id, enabled: false))
    }
    func testLevelsAndMute() {
        var state = RouteInfo(device: headphones, level: 0.42)
        XCTAssertEqual(state.gain, 0.42)
        state.muted = true
        state.state = .suspended
        state.state = .reconnecting
        XCTAssertEqual(state.gain, 0)
        XCTAssertEqual(state.level, 0.42)
        state.muted = false
        XCTAssertEqual(state.gain, 0.42)
        XCTAssertEqual(RoutePolicy.safeLevel(.nan), 0)
        XCTAssertEqual(RoutePolicy.safeLevel(-1), 0)
        XCTAssertEqual(RoutePolicy.safeLevel(1.5), 1)
    }
    func testPreferenceContainsNoCaptureState() throws {
        let saved = Preference(device: headphones.id, level: 0.47)
        let data = try JSONEncoder().encode(saved)
        XCTAssertEqual(try JSONDecoder().decode(Preference.self, from: data), saved)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String:Any])
        XCTAssertEqual(Set(fields.keys), Set(["device","level"]))
    }
}
