// swift-tools-version: 5.9
import PackageDescription

// Independent policy tests require no microphone permission, capture or UI.
let package = Package(
    name: "SplitSoundPolicy",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "SplitSoundPolicy", path: "macOS/Routing",
                exclude: ["Hardware.swift", "Routing.swift"], sources: ["Policy.swift"]),
        .testTarget(name: "PolicyTests", dependencies: ["SplitSoundPolicy"], path: "tests/macOS")
    ]
)
