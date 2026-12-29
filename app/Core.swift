import Foundation

/// Where limitcast keeps its files. Mirrors stateDir() in src/store.mjs.
func stateDirURL(
  env: [String: String] = ProcessInfo.processInfo.environment,
  home: URL = FileManager.default.homeDirectoryForCurrentUser
) -> URL {
  if let state = env["LIMITCAST_STATE"] { return URL(fileURLWithPath: state) }
  if let xdg = env["XDG_STATE_HOME"] { return URL(fileURLWithPath: xdg).appendingPathComponent("limitcast") }
  return home.appendingPathComponent(".local/state/limitcast")
}

/// The settings the CLI keeps in config.json. A missing key means the CLI's own default: off.
struct LimitcastConfig: Equatable {
  var plan: String? = nil
  var grokQuota = false
  var subagentBudget: Int? = nil
  var subagentRunTokens: Int? = nil
  var todayHold = false
  var updateCheck = false
  /// Grok keeps no percent used on disk, so its "plan" in limitcast is a dollar cap per window.
  var grok5h: Int? = nil
  var grok7d: Int? = nil

  static func parse(_ data: Data?) -> LimitcastConfig {
    var out = LimitcastConfig()
    guard let data, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return out }
    if let plan = json["plan"] as? String, ["pro", "max5", "max20"].contains(plan) { out.plan = plan }
    out.grokQuota = json["grokQuota"] as? Bool == true
    out.todayHold = json["todayHold"] as? Bool == true
    out.updateCheck = json["updateCheck"] as? Bool == true
    if let pct = json["subagentBudget"] as? NSNumber, pct.intValue > 0 { out.subagentBudget = pct.intValue }
    if let tokens = json["subagentRunTokens"] as? NSNumber, tokens.intValue > 0 { out.subagentRunTokens = tokens.intValue }
    // grokBudget is a number (older: the 5-hour cap) or {"5h": usd, "7d": usd}.
    if let cap = json["grokBudget"] as? NSNumber, cap.intValue > 0 { out.grok5h = cap.intValue }
    if let caps = json["grokBudget"] as? [String: Any] {
      if let cap = caps["5h"] as? NSNumber, cap.intValue > 0 { out.grok5h = cap.intValue }
      if let cap = caps["7d"] as? NSNumber, cap.intValue > 0 { out.grok7d = cap.intValue }
    }
    return out
  }
}

/// The plan Codex reports in its own session logs (plan_type), newest log first. Nil when Codex has none.
func detectCodexPlan(env: [String: String] = ProcessInfo.processInfo.environment, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> String? {
  let fm = FileManager.default
  let codexHome = env["CODEX_HOME"].map { URL(fileURLWithPath: $0) } ?? home.appendingPathComponent(".codex")
  func children(_ url: URL) -> [String] {
    ((try? fm.contentsOfDirectory(atPath: url.path)) ?? []).sorted(by: >)
  }
  var checked = 0
  for year in children(codexHome.appendingPathComponent("sessions")) {
    for month in children(codexHome.appendingPathComponent("sessions/\(year)")) {
      for day in children(codexHome.appendingPathComponent("sessions/\(year)/\(month)")) {
        let dir = codexHome.appendingPathComponent("sessions/\(year)/\(month)/\(day)")
        let files = children(dir).filter { $0.hasSuffix(".jsonl") }
        for file in files {
          checked += 1
          if let plan = lastPlanType(in: dir.appendingPathComponent(file)) { return planLabel(plan) }
          if checked >= 8 { return nil }
        }
      }
    }
  }
  return nil
}

private func lastPlanType(in file: URL) -> String? {
  guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
  defer { try? handle.close() }
  let size = (try? handle.seekToEnd()) ?? 0
  try? handle.seek(toOffset: size > 262_144 ? size - 262_144 : 0)
  let text = String(decoding: (try? handle.readToEnd()) ?? Data(), as: UTF8.self)
  guard let regex = try? NSRegularExpression(pattern: #""plan_type":"([A-Za-z_]+)""#) else { return nil }
  let range = NSRange(text.startIndex..., in: text)
  guard let match = regex.matches(in: text, range: range).last, let found = Range(match.range(at: 1), in: text) else { return nil }
  let plan = String(text[found])
  return plan.lowercased() == "unknown" ? nil : plan
}

/// Codex's plan names for people: prolite is Pro Lite, the rest are capitalized.
func planLabel(_ raw: String) -> String {
  if raw.lowercased() == "prolite" { return "Pro Lite" }
  return raw.split(separator: "_").map { $0.prefix(1).uppercased() + $0.dropFirst().lowercased() }.joined(separator: " ")
}

/// How the app finds and runs the limitcast command line. It is a GUI app, so it has no shell PATH to lean on.
struct CLI {
  /// The executable to run, and the arguments that come before the limitcast ones (the script, for node).
  var executable: String
  var prefix: [String] = []
  var describe: String

  static let nodeCandidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]

  static func newestNvmNode(home: URL = FileManager.default.homeDirectoryForCurrentUser) -> String? {
    let root = home.appendingPathComponent(".nvm/versions/node")
    let versions = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
    let newest = versions.sorted { $0.compare($1, options: .numeric) == .orderedAscending }.last
    return newest.map { root.appendingPathComponent($0).appendingPathComponent("bin/node").path }
  }

  /// The newest version folder under `root`, with `tail` after it.
  static func newestVersion(_ root: String, _ tail: String) -> String? {
    let versions = ((try? FileManager.default.contentsOfDirectory(atPath: root)) ?? []).filter { name in
      (name.hasPrefix("v") ? name.dropFirst().first : name.first)?.isNumber == true
    }
    let newest = versions.sorted { $0.compare($1, options: .numeric) == .orderedAscending }.last
    return newest.map { root + "/" + $0 + "/" + tail }
  }

  /// Folders where PATH and the common Node managers (fnm, volta, mise, pnpm, bun, asdf) keep commands.
  static func searchDirs(env: [String: String] = ProcessInfo.processInfo.environment, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> [String] {
    let h = home.path
    let data = env["XDG_DATA_HOME"].flatMap { $0.isEmpty ? nil : $0 } ?? h + "/.local/share"
    func dirs(_ key: String, _ fallbacks: [String]) -> [String] {
      (env[key].flatMap { $0.isEmpty ? nil : [$0] } ?? []) + fallbacks
    }
    var out = (env["PATH"] ?? "").split(separator: ":").map(String.init).filter { $0.hasPrefix("/") }
    for fnm in dirs("FNM_DIR", [h + "/Library/Application Support/fnm", data + "/fnm", h + "/.fnm"]) {
      out.append(fnm + "/aliases/default/bin")
      if let v = newestVersion(fnm + "/node-versions", "installation/bin") { out.append(v) }
    }
    for volta in dirs("VOLTA_HOME", [h + "/.volta"]) { out.append(volta + "/bin") }
    for mise in dirs("MISE_DATA_DIR", [data + "/mise"]) {
      out.append(mise + "/shims")
      if let v = newestVersion(mise + "/installs/node", "bin") { out.append(v) }
    }
    out += dirs("PNPM_HOME", [h + "/Library/pnpm", data + "/pnpm"])
    for bun in dirs("BUN_INSTALL", [h + "/.bun"]) { out.append(bun + "/bin") }
    for asdf in dirs("ASDF_DATA_DIR", [h + "/.asdf"]) {
      out.append(asdf + "/shims")
      if let v = newestVersion(asdf + "/installs/nodejs", "bin") { out.append(v) }
    }
    var seen = Set<String>()
    return out.filter { seen.insert($0).inserted }
  }

  /// Node from the usual places, then the one that built the app, then PATH and the Node managers.
  static func findNode(
    built: String? = nil,
    env: [String: String] = ProcessInfo.processInfo.environment,
    home: URL = FileManager.default.homeDirectoryForCurrentUser
  ) -> String? {
    let fm = FileManager.default
    let usual = nodeCandidates + [newestNvmNode(home: home)].compactMap { $0 }
    if let found = usual.first(where: { fm.isExecutableFile(atPath: $0) }) { return found }
    if let built, !built.isEmpty, fm.isExecutableFile(atPath: built) { return built }
    return searchDirs(env: env, home: home).map { $0 + "/node" }.first { fm.isExecutableFile(atPath: $0) }
  }

  /// Order: the path chosen in Settings, the checkout this app was built from, the usual installed copies (which follow
  /// upgrades), the CLI that built it, then PATH and the Node managers.
  static func find(
    override: String?,
    repo: String?,
    built: String? = nil,
    node: String? = nil,
    home: URL = FileManager.default.homeDirectoryForCurrentUser,
    env: [String: String] = ProcessInfo.processInfo.environment
  ) -> CLI? {
    let fm = FileManager.default
    func make(_ path: String) -> CLI? {
      guard fm.fileExists(atPath: path) else { return nil }
      if path.hasSuffix(".mjs") {
        guard let runner = findNode(built: node, env: env) else { return nil }
        return CLI(executable: runner, prefix: [path], describe: "node \(path)")
      }
      return fm.isExecutableFile(atPath: path) ? CLI(executable: path, describe: path) : nil
    }
    if let override, !override.isEmpty, let cli = make(override) { return cli }
    if let repo, !repo.isEmpty, let cli = make(repo + "/bin/limitcast.mjs") { return cli }
    var installed = ["/opt/homebrew/bin/limitcast", "/usr/local/bin/limitcast", home.path + "/.npm-global/bin/limitcast"]
    if let nvm = newestNvmNode(home: home) { installed.append((nvm as NSString).deletingLastPathComponent + "/limitcast") }
    for path in installed { if let cli = make(path) { return cli } }
    if let built, !built.isEmpty, let cli = make(built) { return cli }
    for dir in searchDirs(env: env, home: home) { if let cli = make(dir + "/limitcast") { return cli } }
    return nil
  }

  /// Run one limitcast command. Blocks: call it off the main thread. A command that outlives `timeout` is stopped.
  func run(_ args: [String], env extra: [String: String] = [:], timeout: TimeInterval = 120) -> (status: Int32, output: String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = prefix + args
    var env = ProcessInfo.processInfo.environment
    let nodeDir = CLI.findNode().map { ($0 as NSString).deletingLastPathComponent }
    // A shim from a Node manager needs the node beside it.
    let ownDir = (executable as NSString).deletingLastPathComponent
    let base = [nodeDir, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", ownDir].compactMap { $0 }
    env["PATH"] = (base + [env["PATH"] ?? ""]).joined(separator: ":")
    for (key, value) in extra { env[key] = value }
    process.environment = env
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    do { try process.run() } catch { return (127, "Could not start \(describe): \(error.localizedDescription)") }
    let timedOut = Flag()
    let stopper = DispatchWorkItem { if process.isRunning { timedOut.set = true; process.terminate() } }
    DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: stopper)
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    stopper.cancel()
    let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    return timedOut.set ? (124, "Stopped after \(Int(timeout)) seconds. " + text) : (process.terminationStatus, text)
  }

  /// The version this command reports, such as "0.26.0".
  func version() -> String? {
    let result = run(["--version"], timeout: 20)
    guard result.status == 0 else { return nil }
    return result.output.split(whereSeparator: \.isWhitespace).last.map(String.init)
  }
}

final class Flag: @unchecked Sendable { var set = false }

/// The arguments for every setting the window can change. Kept in one place so the self-test can run each one.
enum Cmd {
  static func notify(_ on: Bool) -> [String] { ["notify", on ? "on" : "off"] }
  static func channel(_ kind: String, _ value: String?) -> [String] { ["notify", kind, value ?? "off"] }
  static func plan(_ plan: String?) -> [String] { ["plan", "set", plan ?? "off"] }
  static func todayHold(_ on: Bool) -> [String] { ["budget", "today", on ? "on" : "off"] }
  static func subagents(_ pct: Int?) -> [String] { ["budget", "subagents", pct.map(String.init) ?? "off"] }
  static func runTokens(_ tokens: Int?) -> [String] { ["budget", "run", tokens.map(String.init) ?? "off"] }
  static func grokCap(_ window: String, _ usd: Int?) -> [String] {
    ["budget", "grok"] + (window == "7d" ? ["7d"] : []) + [usd.map(String.init) ?? "off"]
  }
  static func grokUsage(_ on: Bool) -> [String] { ["grok-usage", on ? "on" : "off"] }
  static func updateCheck(_ on: Bool) -> [String] { ["update-check", on ? "on" : "off"] }
}

/// The period the compact summary opens on. The names match LIMITCAST_MENU_SPAN in the CLI.
enum MenuSpan: String, CaseIterable, Identifiable {
  case today, week, month, year
  var id: String { rawValue }
  var label: String {
    switch self {
    case .today: return "Today"
    case .week: return "7 days"
    case .month: return "Month"
    case .year: return "Year"
    }
  }
}

/// One window from `limitcast status --json`.
struct Reading: Equatable {
  var src: String
  var win: String
  var pct: Double
  var verdict: String

  var name: String { "\(src.prefix(1).uppercased() + src.dropFirst()) \(win == "7d" ? "week" : win)" }
}

/// The JSON the command prints. Anything it writes around the array (a notice on stderr) is ignored.
func parseStatus(_ data: Data) -> [Reading] {
  let text = String(decoding: data, as: UTF8.self)
  guard let open = text.firstIndex(of: "["), let close = text.lastIndex(of: "]"), open < close,
    let rows = (try? JSONSerialization.jsonObject(with: Data(text[open...close].utf8))) as? [[String: Any]]
  else { return [] }
  return rows.compactMap { row in
    guard let src = row["src"] as? String, let win = row["win"] as? String, let pct = (row["pct"] as? NSNumber)?.doubleValue else { return nil }
    return Reading(src: src, win: win, pct: pct, verdict: row["verdict"] as? String ?? "OK")
  }
}

/// What the menu bar item shows after the L.
enum MenuMetric: String, CaseIterable, Identifiable {
  case worst, claude5h, claude7d, both, off
  var id: String { rawValue }
  var label: String {
    switch self {
    case .worst: return "Most used window"
    case .claude5h: return "Claude 5-hour"
    case .claude7d: return "Claude week"
    case .both: return "Claude 5-hour · week"
    case .off: return "Just the L"
    }
  }
}

func severity(_ verdict: String) -> Int {
  switch verdict {
  case "HIT": return 3
  case "AT_RISK": return 2
  case "NEAR": return 1
  default: return 0
  }
}

/// The text for the menu bar and how worried to look (the highest severity of what it shows). Nil shows only the L.
func menuBarText(_ readings: [Reading], _ metric: MenuMetric) -> (text: String, verdict: String)? {
  func percent(_ r: Reading) -> String { "\(Int(r.pct.rounded()))%" }
  func claude(_ win: String) -> Reading? { readings.first { $0.src == "claude" && $0.win == win } }
  let shown: [Reading]
  switch metric {
  case .off: return nil
  case .worst: shown = readings.max { $0.pct < $1.pct }.map { [$0] } ?? []
  case .claude5h: shown = [claude("5h")].compactMap { $0 }
  case .claude7d: shown = [claude("7d")].compactMap { $0 }
  case .both: shown = [claude("5h"), claude("7d")].compactMap { $0 }
  }
  guard !shown.isEmpty else { return nil }
  return (shown.map(percent).joined(separator: " · "), shown.max { severity($0.verdict) < severity($1.verdict) }?.verdict ?? "OK")
}

func readingsTooltip(_ readings: [Reading]) -> String {
  readings.isEmpty ? "Limitcast" : "Limitcast\n" + readings.map { "\($0.name) \(Int($0.pct.rounded()))%" }.joined(separator: "\n")
}

func runSelfTest() -> Bool {
  var failures: [String] = []
  func check(_ ok: Bool, _ what: String) { if !ok { failures.append(what) } }
  let sample = #"{"plan":"max20","grokQuota":true,"subagentBudget":40,"subagentRunTokens":200000,"todayHold":true,"updateCheck":false,"other":1}"#
  let cfg = LimitcastConfig.parse(sample.data(using: .utf8))
  check(cfg.plan == "max20" && cfg.grokQuota && cfg.todayHold && !cfg.updateCheck, "config flags")
  check(cfg.subagentBudget == 40 && cfg.subagentRunTokens == 200_000, "config numbers")
  check(LimitcastConfig.parse(nil) == LimitcastConfig(), "no file means defaults")
  check(LimitcastConfig.parse(Data("[1]".utf8)) == LimitcastConfig(), "not an object means defaults")
  check(LimitcastConfig.parse(Data(#"{"plan":"gold","subagentBudget":0}"#.utf8)) == LimitcastConfig(), "bad values are ignored")
  check(LimitcastConfig.parse(Data(#"{"grokBudget":40}"#.utf8)).grok5h == 40, "old grok cap is the 5-hour cap")
  let caps = LimitcastConfig.parse(Data(#"{"grokBudget":{"5h":40,"7d":300}}"#.utf8))
  check(caps.grok5h == 40 && caps.grok7d == 300, "grok caps")
  check(planLabel("prolite") == "Pro Lite" && planLabel("plus") == "Plus" && planLabel("team_plus") == "Team Plus", "plan names")
  let fake = FileManager.default.temporaryDirectory.appendingPathComponent("limitcast-selftest-\(UUID().uuidString)")
  let day = fake.appendingPathComponent("sessions/2026/12/18")
  try? FileManager.default.createDirectory(at: day, withIntermediateDirectories: true)
  try? Data("{\"rate_limits\":{\"plan_type\":\"plus\"}}\n{\"rate_limits\":{\"plan_type\":\"prolite\"}}\n".utf8).write(to: day.appendingPathComponent("rollout-a.jsonl"))
  check(detectCodexPlan(env: ["CODEX_HOME": fake.path]) == "Pro Lite", "codex plan from the newest reading")
  check(detectCodexPlan(env: ["CODEX_HOME": fake.path + "-missing"]) == nil, "no codex logs, no plan")
  try? FileManager.default.removeItem(at: fake)
  check(Cmd.grokCap("7d", 300) == ["budget", "grok", "7d", "300"] && Cmd.grokCap("5h", nil) == ["budget", "grok", "off"], "grok cap commands")
  check(Cmd.plan(nil) == ["plan", "set", "off"] && Cmd.channel("ntfy", "t") == ["notify", "ntfy", "t"], "plan and channel commands")
  selfTestCLI(check)
  let sampleRows = #"npm notice hello\n[{"src":"codex","win":"7d","pct":43.4,"verdict":"OK"},{"src":"claude","win":"5h","pct":8,"verdict":"OK"},{"src":"claude","win":"7d","pct":91.6,"verdict":"AT_RISK"},{"src":"bad"}]\ntrailing"#
  let rows = parseStatus(Data(sampleRows.utf8))
  check(rows.count == 3 && rows[2].name == "Claude week" && rows[1].name == "Claude 5h", "status rows parse around noise")
  check(parseStatus(Data("nothing".utf8)).isEmpty && parseStatus(Data("[".utf8)).isEmpty, "no status rows")
  check(menuBarText(rows, .worst)?.text == "92%" && menuBarText(rows, .worst)?.verdict == "AT_RISK", "most used window")
  check(menuBarText(rows, .claude5h)?.text == "8%" && menuBarText(rows, .claude7d)?.text == "92%", "one claude window")
  check(menuBarText(rows, .both)?.text == "8% · 92%" && menuBarText(rows, .both)?.verdict == "AT_RISK", "both claude windows, worst verdict")
  check(menuBarText(rows, .off) == nil && menuBarText([], .worst) == nil && menuBarText([rows[0]], .claude5h) == nil, "nothing to show")
  check(readingsTooltip(rows).hasPrefix("Limitcast\nCodex week 43%"), "tooltip lists the windows")
  check(MenuMetric.allCases.map(\.rawValue).contains("worst"), "metric names")
  let home = URL(fileURLWithPath: "/h")
  check(stateDirURL(env: [:], home: home).path == "/h/.local/state/limitcast", "default state dir")
  check(stateDirURL(env: ["XDG_STATE_HOME": "/x"], home: home).path == "/x/limitcast", "XDG state dir")
  check(stateDirURL(env: ["LIMITCAST_STATE": "/s", "XDG_STATE_HOME": "/x"], home: home).path == "/s", "LIMITCAST_STATE wins")
  check(MenuSpan.allCases.map(\.rawValue) == ["today", "week", "month", "year"], "span names match the CLI")
  if failures.isEmpty { print("selftest ok") } else { print("selftest FAILED: " + failures.joined(separator: ", ")) }
  return failures.isEmpty
}

/// How the app finds the command, and whether every setting it can change round-trips through the real one.
private func selfTestCLI(_ check: (Bool, String) -> Void) {
  let fm = FileManager.default
  let dir = fm.temporaryDirectory.appendingPathComponent("limitcast-selftest-cli-\(UUID().uuidString)")
  defer { try? fm.removeItem(at: dir) }
  try? fm.createDirectory(at: dir.appendingPathComponent("bin"), withIntermediateDirectories: true)
  let override = dir.appendingPathComponent("mine")
  try? Data("#!/bin/sh\necho 1.2.3\n".utf8).write(to: override)
  try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: override.path)
  let found = CLI.find(override: override.path, repo: dir.path, home: dir)
  check(found?.executable == override.path, "a command chosen in Settings wins")
  check(CLI.find(override: "", repo: nil, home: dir)?.executable != override.path, "an empty choice is ignored")
  check(CLI.find(override: dir.path + "/missing", repo: nil, home: dir)?.executable != dir.path + "/missing", "a missing choice falls through")
  check(found?.version() == "1.2.3", "version is the last word of --version")
  let builder = dir.appendingPathComponent("builder")
  try? Data("#!/bin/sh\necho 2.0.0\n".utf8).write(to: builder)
  try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: builder.path)
  check(CLI.find(override: override.path, repo: nil, built: builder.path, home: dir)?.executable == override.path, "Settings wins over the CLI that built the app")
  let fallback = CLI.find(override: nil, repo: dir.path, home: dir, env: [:])
  let withBuilder = CLI.find(override: nil, repo: dir.path, built: builder.path, home: dir, env: [:])
  check(withBuilder?.executable == (fallback?.executable ?? builder.path), "the CLI that built the app follows the usual installs")
  let dirs = CLI.searchDirs(env: ["PATH": "/on/path:relative"], home: dir)
  check(dirs.first == "/on/path" && !dirs.contains("relative"), "absolute PATH folders are searched")
  for tail in ["/Library/Application Support/fnm/aliases/default/bin", "/.volta/bin", "/.local/share/mise/shims", "/Library/pnpm", "/.bun/bin", "/.asdf/shims"] {
    check(dirs.contains(dir.path + tail), "searches \(tail)")
  }
  try? fm.createDirectory(at: dir.appendingPathComponent(".fnm/node-versions/v22.1.0/installation/bin"), withIntermediateDirectories: true)
  check(CLI.searchDirs(env: [:], home: dir).contains(dir.path + "/.fnm/node-versions/v22.1.0/installation/bin"), "searches fnm versions")
  let slow = dir.appendingPathComponent("slow")
  try? Data("#!/bin/sh\nsleep 30\n".utf8).write(to: slow)
  try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: slow.path)
  let stopped = CLI(executable: slow.path, describe: "slow").run([], timeout: 1)
  check(stopped.status == 124, "a command that hangs is stopped")

  let processEnv = ProcessInfo.processInfo.environment
  guard let script = processEnv["LIMITCAST_SELFTEST_CLI"] else {
    print("selftest: skipped the real-command round trip (set LIMITCAST_SELFTEST_CLI, needs node)")
    return
  }
  let builtNode = processEnv["LIMITCAST_APP_NODE"]
  if script.hasSuffix(".mjs"), CLI.findNode(built: builtNode) == nil {
    print("selftest: Node could not be found, so the real-command round trip was skipped")
    return
  }
  guard let cli = CLI.find(override: script, repo: nil, node: builtNode, home: dir) else {
    print("selftest: skipped the real-command round trip (could not run \(script))")
    return
  }
  try? Data().write(to: dir.appendingPathComponent("bin/limitcast.mjs"))
  if CLI.findNode(built: builtNode) != nil {
    check(CLI.find(override: nil, repo: dir.path, built: builder.path, node: builtNode, home: dir)?.prefix == [dir.path + "/bin/limitcast.mjs"], "the checkout wins over the CLI that built the app")
  }
  let state = dir.appendingPathComponent("state")
  try? fm.createDirectory(at: state, withIntermediateDirectories: true)
  let env = ["LIMITCAST_STATE": state.path, "XDG_CONFIG_HOME": state.path]
  func config() -> LimitcastConfig { LimitcastConfig.parse(try? Data(contentsOf: state.appendingPathComponent("config.json"))) }
  func run(_ args: [String]) { _ = cli.run(args, env: env, timeout: 60) }
  run(Cmd.plan("max5")); check(config().plan == "max5", "plan set")
  run(Cmd.todayHold(true)); check(config().todayHold, "today hold on")
  run(Cmd.subagents(40)); check(config().subagentBudget == 40, "subagent budget")
  run(Cmd.runTokens(200_000)); check(config().subagentRunTokens == 200_000, "run tokens")
  run(Cmd.grokCap("5h", 40)); run(Cmd.grokCap("7d", 300)); check(config().grok5h == 40 && config().grok7d == 300, "grok caps")
  run(Cmd.updateCheck(true)); check(config().updateCheck, "update check on")
  run(Cmd.channel("ntfy", "selftest-topic")); check(fm.fileExists(atPath: state.appendingPathComponent("notify.json").path), "ntfy channel saved")
  run(Cmd.plan(nil)); check(config().plan == nil, "plan off")
  run(Cmd.todayHold(false)); check(!config().todayHold, "today hold off")
  run(Cmd.subagents(nil)); check(config().subagentBudget == nil, "subagent budget off")
  run(Cmd.runTokens(nil)); check(config().subagentRunTokens == nil, "run tokens off")
  run(Cmd.grokCap("7d", nil)); check(config().grok7d == nil && config().grok5h == 40, "weekly grok cap off keeps the 5-hour cap")
  run(Cmd.grokCap("5h", nil)); check(config().grok5h == nil, "5-hour grok cap off")
  run(Cmd.updateCheck(false)); check(!config().updateCheck, "update check off")
}
