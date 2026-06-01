// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "WorkBuddyComputerUseHelper",
    platforms: [
        .macOS(.v12)
    ],
    targets: [
        .executableTarget(
            name: "WorkBuddyComputerUseHelper",
            dependencies: [],
            path: "."
        )
    ]
)
