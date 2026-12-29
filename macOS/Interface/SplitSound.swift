import SwiftUI
import AppKit
import Combine
import ServiceManagement
import Sparkle

@MainActor
final class Mixer: ObservableObject {
    @Published private(set) var snapshot = Snapshot()
    @Published var notice: String?
    private var observers = Set<AnyCancellable>()
    private lazy var engine = RoutingCoordinator { [weak self] snapshot in
        DispatchQueue.main.async { self?.snapshot = snapshot }
    }
    private(set) var updater: SPUStandardUpdaterController?
    init() {
        let bundle = Bundle.main
        if let feed = bundle.object(forInfoDictionaryKey: "SUFeedURL") as? String,
           feed.hasPrefix("https://"),
           let signingKey = bundle.object(forInfoDictionaryKey: "SUPublicEDKey") as? String,
           !signingKey.isEmpty {
            updater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        }
        let center = NSWorkspace.shared.notificationCenter
        center.publisher(for: NSWorkspace.willSleepNotification)
            .sink { [weak self] _ in self?.send(.sleep) }.store(in: &observers)
        center.publisher(for: NSWorkspace.didWakeNotification)
            .sink { [weak self] _ in self?.send(.wake) }.store(in: &observers)
        NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)
            .sink { [weak self] _ in self?.engine.finish() }.store(in: &observers)
        send(.refresh)
    }
    func send(_ command: Command) { engine.send(command) }
    func privacy() {
        guard let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") else { return }
        NSWorkspace.shared.open(url)
    }
}

@main
struct SplitSoundApp: App {
    @StateObject private var mixer = Mixer()
    var body: some Scene {
        MenuBarExtra {
            Panel(mixer: mixer)
        } label: {
            let waiting = mixer.snapshot.routes.values.contains { $0.state == .suspended || $0.state == .failed }
            Label("SplitSound", systemImage: waiting ? "exclamationmark.circle" : "waveform.circle")
        }.menuBarExtraStyle(.window)
        Settings { Preferences(mixer: mixer) }
    }
}

struct Panel: View {
    @ObservedObject var mixer: Mixer
    @State private var showAll = false
    @AppStorage("introSeen") private var introSeen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        let data = mixer.snapshot
        let apps = data.sources.filter { $0.playing || showAll || data.routes[$0.id] != nil }
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Image(systemName: "waveform.circle.fill").font(.title).foregroundStyle(Color.accentColor)
                Text("SplitSound").font(.title3.bold())
                Spacer()
                Text("\(data.routes.count) routed").font(.callout).foregroundStyle(.secondary)
                Button { mixer.send(.refresh) } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("Refresh audio devices")
                SettingsLink { Image(systemName: "gearshape") }
                    .accessibilityLabel("Settings")
            }.buttonStyle(.plain)
            if !introSeen {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Choose where each app plays").font(.headline)
                    Text("Start a video and pick its output. macOS may ask for system audio recording access. Live audio stays in memory. If capture ends, sound can return to your speakers.")
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Got It") { introSeen = true }
                }.padding(12).background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
            }
            if let message = data.message {
                HStack(alignment: .top) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                    VStack(alignment: .leading, spacing: 6) {
                        Text(message).font(.callout).fixedSize(horizontal: false, vertical: true)
                        Button("Audio Privacy Settings") { mixer.privacy() }.buttonStyle(.link)
                    }
                    Spacer()
                    Button { mixer.send(.dismiss) } label: { Image(systemName: "xmark") }
                        .buttonStyle(.plain).accessibilityLabel("Dismiss warning")
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Outputs").font(.headline).foregroundStyle(.secondary)
                    if data.devices.isEmpty { Text("Connect a speaker or headphones.") }
                    ForEach(data.devices) { device in
                        HStack {
                            Label(device.name, systemImage: "hifispeaker").lineLimit(1)
                            Spacer()
                            if data.routes.values.contains(where: { $0.device.id == device.id && $0.state == .active }) {
                                Text("In use").foregroundStyle(Color.accentColor)
                            } else { Text("Connected").foregroundStyle(.secondary) }
                        }.font(.callout)
                    }
                    Divider()
                    Text("Applications").font(.headline).foregroundStyle(.secondary)
                    if apps.isEmpty {
                        ContentUnavailableView("No audio playing", systemImage: "waveform",
                            description: Text("Play a video in each app, then choose an output."))
                            .frame(maxWidth: .infinity)
                    }
                    ForEach(apps) { app in
                        SourceRow(mixer: mixer, app: app)
                    }
                    Button(showAll ? "Show Playing Apps" : "Show Other Apps") { showAll.toggle() }
                        .buttonStyle(.link)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.trailing, 3)
            }.frame(height: introSeen ? 334 : 234)
            Divider()
            HStack {
                Button("Restore All") { mixer.send(.restoreAll) }.disabled(data.routes.isEmpty)
                Spacer()
                Button("Quit SplitSound") { NSApp.terminate(nil) }.keyboardShortcut("q")
            }
        }
        .padding(16).frame(width: 368)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: showAll)
        .onAppear { mixer.send(.refresh) }
    }
}

struct SourceRow: View {
    @ObservedObject var mixer: Mixer
    let app: Source
    @State private var dragLevel: Float?
    private func title(_ route: RouteInfo?) -> String {
        guard let route else { return "System Default" }
        switch route.state {
        case .suspended: return "Waiting for " + route.device.name
        case .preparing: return "Connecting..."
        case .reconnecting: return "Reconnecting..."
        case .failed: return "Capture unavailable"
        case .restoring: return "Restoring..."
        default: return route.device.name
        }
    }
    var body: some View {
        let state = mixer.snapshot
        let route = state.routes[app.id]
        let saved = state.saved[app.id]
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if !app.id.hasPrefix("pid-"), let icon = NSRunningApplication.runningApplications(withBundleIdentifier: app.id).first?.icon {
                    Image(nsImage: icon).resizable().frame(width: 24, height: 24).accessibilityHidden(true)
                } else { Image(systemName: "app").font(.title2) }
                Text(app.name).font(.headline).lineLimit(1).help(app.id)
                Spacer()
                if route != nil {
                    Button("Restore") { mixer.send(.restore(app.id)) }.buttonStyle(.link)
                }
            }
            Menu {
                ForEach(state.devices) { device in
                    let preferred = saved?.device == device.id
                    Button(device.name + (preferred ? " (Recent)" : "")) { mixer.send(.select(app, device)) }
                }
            } label: {
                Text(title(route)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            }.disabled(state.devices.isEmpty).accessibilityLabel("Output for " + app.name)
            if let route {
                let level = dragLevel ?? route.level
                HStack {
                    Button { mixer.send(.mute(app.id)) } label: {
                        Image(systemName: route.muted ? "speaker.slash.fill" : "speaker.wave.2.fill").frame(width: 22)
                    }.buttonStyle(.plain).accessibilityLabel((route.muted ? "Unmute " : "Mute ") + app.name)
                    Slider(value: Binding(get: { level }, set: {
                        dragLevel = $0
                        mixer.send(.volume(app.id, $0))
                    }), in: 0...1, onEditingChanged: { if !$0 { dragLevel = nil } })
                        .disabled(route.muted).accessibilityLabel("Volume for " + app.name)
                    Text("\(Int((level * 100).rounded()))%").monospacedDigit().frame(width: 40, alignment: .trailing)
                }
            }
            if app.id.hasPrefix("com.google.Chrome") {
                Text("Using the tab extension? Choose Restore for Chrome here. Route other apps normally.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }.padding(12).background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct Preferences: View {
    @ObservedObject var mixer: Mixer
    @AppStorage("remember") private var remember = true
    @AppStorage("reconnect") private var reconnect = true
    @AppStorage("introSeen") private var introSeen = false
    @State private var launch = SMAppService.mainApp.status == .enabled
    @State private var cleared = false
    var body: some View {
        TabView {
            Form {
                Toggle("Open at login", isOn: Binding(get: { launch }, set: { value in
                    do {
                        if value { try SMAppService.mainApp.register() }
                        else { try SMAppService.mainApp.unregister() }
                        launch = SMAppService.mainApp.status == .enabled
                        mixer.notice = value && !launch ? "Allow SplitSound in Login Items." : nil
                    } catch { mixer.notice = error.localizedDescription }
                }))
                if let notice = mixer.notice { Text(notice).foregroundStyle(.secondary) }
                Button("Show Welcome Again") { introSeen = false }
                Text("Select an output to start routing. Opening at login never starts capture.")
            }.tabItem { Label("General", systemImage: "gear") }
            Form {
                Toggle("Remember app outputs and levels", isOn: $remember)
                    .onChange(of: remember) { _, _ in mixer.send(.preferences) }
                Toggle("Reconnect the same device automatically", isOn: $reconnect)
                    .onChange(of: reconnect) { _, _ in mixer.send(.preferences) }
                Text("When disconnected, a route waits while capture is available. To retry manually, choose the output again.")
                Button("Clear Suggestions") { mixer.send(.clear); cleared = true }
                if cleared { Text("Suggestions cleared. Live routes are unchanged.") }
            }.tabItem { Label("Audio", systemImage: "speaker.wave.2") }
            Form {
                Text("Audio stays in memory. SplitSound does not record files, send audio or collect analytics.")
                Text("macOS requires system audio recording access to redirect apps. If capture ends, normal playback may resume.")
                Button("Open Privacy Settings") { mixer.privacy() }
                Button("Restore All Audio") { mixer.send(.restoreAll) }
            }.tabItem { Label("Privacy", systemImage: "hand.raised") }
            Form {
                Text("SplitSound 0.3.1 · Testing").font(.title2.bold())
                Text("Active routes: \(mixer.snapshot.routes.count)   Buffer events: \(mixer.snapshot.drops)")
                ForEach(Array(mixer.snapshot.diagnostics.enumerated()), id: \.offset) { item in
                    Text("Route \(item.offset + 1) · \(item.element)")
                        .font(.caption.monospacedDigit()).textSelection(.enabled)
                }
                Text("Frames show input and output block sizes. Queued time excludes Bluetooth delay.")
                    .font(.caption).foregroundStyle(.secondary)
                if let updater = mixer.updater {
                    Button("Check for Updates...") { updater.checkForUpdates(nil) }
                } else { Text("Development build. Signed updates are not configured.") }
                Link("Support and release notes", destination: URL(string: "https://github.com/kadamanmol/SplitSound")!)
            }.tabItem { Label("About", systemImage: "info.circle") }
        }.formStyle(.grouped).frame(width: 490, height: 380)
    }
}
