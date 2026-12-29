import AppKit
import ServiceManagement
import SwiftUI

/// Everything the Settings window shows. Limitcast's own options are written by running the `limitcast`
/// command, so the app and the terminal can never disagree. The window shows what the files say afterwards.
@MainActor
final class SettingsModel: ObservableObject {
  static let shared = SettingsModel()

  var cliProvider: () -> CLI? = { nil }
  /// Asks the app whether the menu bar item is switched on but not actually visible.
  var menuBarHidden: () -> Bool = { false }
  @Published var iconHidden = false
  var onPrefsChanged: () -> Void = {}
  /// The dashboard period or the summary's opening span changed, so the pages need drawing again.
  var onPagesChanged: () -> Void = {}

  @Published var config = LimitcastConfig()
  @Published var notifyOn = false
  @Published var ntfy = ""
  @Published var webhookSet = false
  @Published var loginEnabled = false
  @Published var status = ""
  @Published var busy = false
  private var running = 0
  @Published var doctor = ""
  @Published var cliDescription = ""
  @Published var codexPlan: String? = nil
  @Published var cliVersion: String? = nil
  let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown"

  func reload() {
    let dir = stateDirURL()
    config = LimitcastConfig.parse(try? Data(contentsOf: dir.appendingPathComponent("config.json")))
    notifyOn = FileManager.default.fileExists(atPath: dir.appendingPathComponent("notify.on").path)
    let channels = (try? Data(contentsOf: dir.appendingPathComponent("notify.json")))
      .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: String] } ?? [:]
    ntfy = channels["ntfy"] ?? ""
    webhookSet = channels["webhook"] != nil
    loginEnabled = SMAppService.mainApp.status == .enabled
    cliDescription = cliProvider()?.describe ?? "not found"
    codexPlan = detectCodexPlan()
    iconHidden = menuBarHidden()
    if let cli = cliProvider() {
      Task.detached {
        let found = cli.version()
        await MainActor.run { self.cliVersion = found }
      }
    } else {
      cliVersion = nil
    }
  }

  /// Run one limitcast command, then re-read the files so the window shows the truth. `show` changes the window at once,
  /// so a switch does not jump back while the command runs; the re-read corrects it if the command failed.
  func run(_ args: [String], done: String, capture: Bool = false, timeout: TimeInterval = 60, show: (() -> Void)? = nil) {
    guard let cli = cliProvider() else {
      status = "The limitcast command was not found. Choose it under Advanced."
      return
    }
    show?()
    running += 1
    busy = true
    status = ""
    Task.detached {
      let result = cli.run(args, timeout: timeout)
      await MainActor.run {
        self.running -= 1
        self.busy = self.running > 0
        self.reload()
        if capture { self.doctor = result.output }
        self.status = result.status == 0 ? done : "Failed: " + String(result.output.prefix(240))
      }
    }
  }

  func setLogin(_ on: Bool) {
    do {
      if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
      status = on ? "Limitcast will open when you log in." : "Limitcast will not open at login."
    } catch {
      status = "Could not change the login item: \(error.localizedDescription)"
    }
    loginEnabled = SMAppService.mainApp.status == .enabled
  }

  func setNotify(_ on: Bool) { run(Cmd.notify(on), done: on ? "Notifications are on." : "Notifications are off.", show: { self.notifyOn = on }) }
  func setChannel(_ kind: String, _ value: String?) {
    run(Cmd.channel(kind, value), done: value == nil ? "Removed the \(kind) channel." : "Saved the \(kind) channel.")
  }
  func setPlan(_ plan: String?) { run(Cmd.plan(plan), done: "Plan saved.", show: { self.config.plan = plan }) }
  func setTodayHold(_ on: Bool) { run(Cmd.todayHold(on), done: "Saved.", show: { self.config.todayHold = on }) }
  func setSubagentBudget(_ pct: Int?) { run(Cmd.subagents(pct), done: "Saved.", show: { self.config.subagentBudget = pct }) }
  func setRunTokens(_ tokens: Int?) { run(Cmd.runTokens(tokens), done: "Saved.", show: { self.config.subagentRunTokens = tokens }) }
  func setGrokCap(_ window: String, _ usd: Int?) {
    run(Cmd.grokCap(window, usd), done: "Saved.", show: { if window == "7d" { self.config.grok7d = usd } else { self.config.grok5h = usd } })
  }
  func setGrokUsage(_ on: Bool) { run(Cmd.grokUsage(on), done: "Saved.", show: { self.config.grokQuota = on }) }
  func setUpdateCheck(_ on: Bool) { run(Cmd.updateCheck(on), done: "Saved.", show: { self.config.updateCheck = on }) }
  func runDoctor() { run(["doctor"], done: "Doctor finished.", capture: true, timeout: 120) }
}

private func options(_ current: Int, _ base: [Int]) -> [Int] {
  Array(Set(base + (current > 0 ? [current] : []))).sorted()
}

private func short(_ tokens: Int) -> String {
  tokens >= 1_000_000 ? "\(tokens / 1_000_000)M" : "\(tokens / 1000)k"
}

struct SettingsView: View {
  @ObservedObject var model: SettingsModel
  @AppStorage("showMenuBar") private var showMenuBar = true
  @AppStorage("showDock") private var showDock = true
  @AppStorage("menuSpan") private var menuSpan = MenuSpan.today.rawValue
  @AppStorage("days") private var days = 7
  @AppStorage("refreshMinutes") private var refreshMinutes = 5
  @AppStorage("openWindow") private var openWindow = true
  @AppStorage("menuMetric") private var menuMetric = MenuMetric.worst.rawValue
  @AppStorage("cliPath") private var cliPath = ""
  @State private var tab = ProcessInfo.processInfo.environment["LIMITCAST_APP_TAB"] ?? "general"
  @State private var ntfyDraft = ""
  @State private var webhookDraft = ""

  var body: some View {
    VStack(spacing: 0) {
      TabView(selection: $tab) {
        general.tabItem { Label("General", systemImage: "gearshape") }.tag("general")
        notifications.tabItem { Label("Notifications", systemImage: "bell") }.tag("notifications")
        limits.tabItem { Label("Limits", systemImage: "gauge.with.dots.needle.67percent") }.tag("limits")
        advanced.tabItem { Label("Advanced", systemImage: "wrench.and.screwdriver") }.tag("advanced")
      }
      HStack(spacing: 8) {
        if model.busy { ProgressView().controlSize(.small) }
        Text(model.status).font(.callout).foregroundStyle(.secondary).lineLimit(2)
        Spacer()
      }
      .padding(.horizontal, 20).padding(.vertical, 10)
    }
    .frame(minWidth: 520, idealWidth: 560, maxWidth: 720, minHeight: 440, idealHeight: 720, maxHeight: 900)
    .onAppear { model.reload() }
    .onChange(of: showMenuBar) { _, _ in model.onPrefsChanged() }
    .onChange(of: showDock) { _, _ in model.onPrefsChanged() }
    .onChange(of: refreshMinutes) { _, _ in model.onPrefsChanged() }
    .onChange(of: menuSpan) { _, _ in model.onPagesChanged() }
    .onChange(of: menuMetric) { _, _ in model.onPrefsChanged() }
    .onChange(of: days) { _, _ in model.onPagesChanged() }
  }

  private var general: some View {
    Form {
      Section {
        Picker("Summary opens to", selection: $menuSpan) {
          ForEach(MenuSpan.allCases) { Text($0.label).tag($0.rawValue) }
        }
        Picker("Dashboard shows", selection: $days) {
          ForEach([7, 14, 30], id: \.self) { Text("Last \($0) days").tag($0) }
        }
        Picker("Menu bar shows", selection: $menuMetric) {
          ForEach(MenuMetric.allCases) { Text($0.label).tag($0.rawValue) }
        }
        Picker("Refresh", selection: $refreshMinutes) {
          Text("Only when I ask").tag(0)
          ForEach([1, 5, 15, 30], id: \.self) { Text("Every \($0) min").tag($0) }
        }
      } header: {
        Text("Dashboard")
      } footer: {
        Text("The compact summary opens on this period. The menu bar shows the live percent next to the L, updated every minute. Nothing is sent anywhere.")
      }
      Section("App") {
        Toggle("Show in the menu bar", isOn: $showMenuBar).disabled(!showDock && showMenuBar)
        if model.iconHidden && showMenuBar {
          Label("The Limitcast icon is on, but something is hiding it, so it is not on your menu bar. It is probably a full menu bar, or a menu bar manager such as Bartender. Open that and move Limitcast to the visible part. ⌘⇧M opens the summary meanwhile.", systemImage: "eye.slash")
            .font(.callout).foregroundStyle(.orange)
        }
        Toggle("Show in the Dock", isOn: $showDock).disabled(!showMenuBar && showDock)
        Toggle("Open Limitcast at login", isOn: Binding(get: { model.loginEnabled }, set: { model.setLogin($0) }))
        Toggle("Open the window when Limitcast starts", isOn: $openWindow)
      }
    }
    .formStyle(.grouped)
  }

  private var notifications: some View {
    Form {
      Section {
        Toggle("Desktop notifications", isOn: Binding(get: { model.notifyOn }, set: { model.setNotify($0) }))
        Button("Send a test notification") { model.run(["notify", "test"], done: "Sent a test notification.") }
      } header: {
        Text("This Mac")
      } footer: {
        Text("Tells you when a window turns near, at risk or reached, when it resets, and when your Claude limit changes.")
      }
      Section {
        if model.ntfy.isEmpty {
          TextField("Topic or https URL", text: $ntfyDraft)
          Button("Save phone channel") { model.setChannel("ntfy", ntfyDraft); ntfyDraft = "" }.disabled(ntfyDraft.isEmpty)
        } else {
          LabeledContent("Sending to", value: model.ntfy)
          Button("Remove") { model.setChannel("ntfy", nil) }
        }
      } header: {
        Text("Phone (ntfy.sh)")
      }
      Section {
        if model.webhookSet {
          LabeledContent("Webhook", value: "Saved")
          Button("Remove") { model.setChannel("webhook", nil) }
        } else {
          SecureField("https:// webhook URL", text: $webhookDraft)
          Button("Save webhook") { model.setChannel("webhook", webhookDraft); webhookDraft = "" }.disabled(webhookDraft.isEmpty)
        }
      } header: {
        Text("Slack or Discord")
      } footer: {
        Text("A webhook URL is a secret. It is kept in a file only you can read.")
      }
    }
    .formStyle(.grouped)
  }

  private var limits: some View {
    Form {
      Section {
        Picker("Claude plan", selection: Binding(get: { model.config.plan ?? "" }, set: { model.setPlan($0.isEmpty ? nil : $0) })) {
          Text("Not set").tag("")
          Text("Pro").tag("pro")
          Text("Max 5x").tag("max5")
          Text("Max 20x").tag("max20")
        }
      } header: {
        Text("Plan")
      } footer: {
        Text("Used to tell you whether your plan fits the way you work.")
      }
      Section {
        LabeledContent("Codex plan", value: model.codexPlan ?? "Not found yet")
      } footer: {
        Text("Read from Codex's own logs, so there is nothing to set. It shows once Codex has run.")
      }
      Section {
        Toggle("Hold new subagents once today's share is used", isOn: Binding(get: { model.config.todayHold }, set: { model.setTodayHold($0) }))
        Picker("Hold new subagents at", selection: Binding(
          get: { model.config.subagentBudget ?? 0 },
          set: { model.setSubagentBudget($0 == 0 ? nil : $0) }
        )) {
          Text("Off").tag(0)
          ForEach(options(model.config.subagentBudget ?? 0, Array(stride(from: 10, through: 90, by: 10))), id: \.self) {
            Text("\($0)% of the 5-hour window").tag($0)
          }
        }
        Picker("Stop a subagent past", selection: Binding(
          get: { model.config.subagentRunTokens ?? 0 },
          set: { model.setRunTokens($0 == 0 ? nil : $0) }
        )) {
          Text("Off").tag(0)
          ForEach(options(model.config.subagentRunTokens ?? 0, [50_000, 100_000, 200_000, 500_000, 1_000_000]), id: \.self) {
            Text("\(short($0)) new tokens").tag($0)
          }
        }
      } header: {
        Text("Guard")
      } footer: {
        Text("These holds work once the guard is installed (limitcast install --guard).")
      }
      Section {
        Picker("5-hour cap", selection: Binding(
          get: { model.config.grok5h ?? 0 },
          set: { model.setGrokCap("5h", $0 == 0 ? nil : $0) }
        )) {
          Text("Not set").tag(0)
          ForEach(options(model.config.grok5h ?? 0, [10, 20, 40, 60, 100, 150, 200]), id: \.self) { Text("$\($0)").tag($0) }
        }
        Picker("Weekly cap", selection: Binding(
          get: { model.config.grok7d ?? 0 },
          set: { model.setGrokCap("7d", $0 == 0 ? nil : $0) }
        )) {
          Text("Not set").tag(0)
          ForEach(options(model.config.grok7d ?? 0, [50, 100, 200, 400, 600, 1000]), id: \.self) { Text("$\($0)").tag($0) }
        }
        Toggle("Show Grok's weekly % used", isOn: Binding(get: { model.config.grokQuota }, set: { model.setGrokUsage($0) }))
      } header: {
        Text("Grok")
      } footer: {
        Text("Grok does not report its plan or a percent used, so a dollar cap is its plan here: the forecast and the guard measure spend against it. The weekly percent reads the Cursor login or grok.com on this Mac, and is off by default.")
      }
    }
    .formStyle(.grouped)
  }

  private var advanced: some View {
    Form {
      Section {
        Toggle("Look for a newer version once a day", isOn: Binding(get: { model.config.updateCheck }, set: { model.setUpdateCheck($0) }))
      } header: {
        Text("Updates")
      } footer: {
        Text("The only request Limitcast ever makes, and only when this is on.")
      }
      Section {
        LabeledContent("Using", value: model.cliDescription)
        HStack {
          TextField("Path to limitcast (optional)", text: $cliPath).onSubmit { model.onPrefsChanged(); model.reload() }
          Button("Choose…") { chooseCommand() }
        }
      } header: {
        Text("Command")
      } footer: {
        Text("Limitcast runs the limitcast command for everything. Leave this empty to find it automatically.")
      }
      Section {
        LabeledContent("App", value: model.appVersion)
        LabeledContent("limitcast command", value: model.cliVersion ?? "unknown")
      } header: {
        Text("Version")
      } footer: {
        if let cli = model.cliVersion, cli != model.appVersion {
          Text("The app is older than the command, so a newer setting may be missing here. Update the app with: limitcast app")
        }
      }
      Section {
        HStack {
          Button("Run doctor") { model.runDoctor() }
          Button("Open the data folder") { NSWorkspace.shared.open(stateDirURL()) }
        }
        if !model.doctor.isEmpty {
          ScrollView {
            Text(model.doctor).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          .frame(height: 120)
        }
      } header: {
        Text("Troubleshooting")
      }
    }
    .formStyle(.grouped)
  }

  private func chooseCommand() {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = false
    panel.message = "Choose the limitcast command"
    if panel.runModal() == .OK, let url = panel.url {
      cliPath = url.path
      model.onPrefsChanged()
      model.reload()
    }
  }
}
