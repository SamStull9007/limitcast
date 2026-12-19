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
  return String(text[found])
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

  static func findNode() -> String? {
    let fm = FileManager.default
    return (nodeCandidates + [newestNvmNode()].compactMap { $0 }).first { fm.isExecutableFile(atPath: $0) }
  }

  /// Order: the path chosen in Settings, the checkout this app was built from, then installed copies.
  static func find(override: String?, repo: String?, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> CLI? {
    let fm = FileManager.default
    func make(_ path: String) -> CLI? {
      guard fm.fileExists(atPath: path) else { return nil }
      if path.hasSuffix(".mjs") {
        guard let node = findNode() else { return nil }
        return CLI(executable: node, prefix: [path], describe: "node \(path)")
      }
      return fm.isExecutableFile(atPath: path) ? CLI(executable: path, describe: path) : nil
    }
    if let override, !override.isEmpty, let cli = make(override) { return cli }
    if let repo, !repo.isEmpty, let cli = make(repo + "/bin/limitcast.mjs") { return cli }
    var installed = ["/opt/homebrew/bin/limitcast", "/usr/local/bin/limitcast", home.path + "/.npm-global/bin/limitcast"]
    if let node = newestNvmNode(home: home) { installed.append((node as NSString).deletingLastPathComponent + "/limitcast") }
    for path in installed { if let cli = make(path) { return cli } }
    return nil
  }

  /// Run one limitcast command. Blocks: call it off the main thread.
  func run(_ args: [String], env extra: [String: String] = [:]) -> (status: Int32, output: String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = prefix + args
    var env = ProcessInfo.processInfo.environment
    let nodeDir = CLI.findNode().map { ($0 as NSString).deletingLastPathComponent }
    let base = [nodeDir, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].compactMap { $0 }
    env["PATH"] = (base + [env["PATH"] ?? ""]).joined(separator: ":")
    for (key, value) in extra { env[key] = value }
    process.environment = env
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    do { try process.run() } catch { return (127, "Could not start \(describe): \(error.localizedDescription)") }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
  }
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
  let home = URL(fileURLWithPath: "/h")
  check(stateDirURL(env: [:], home: home).path == "/h/.local/state/limitcast", "default state dir")
  check(stateDirURL(env: ["XDG_STATE_HOME": "/x"], home: home).path == "/x/limitcast", "XDG state dir")
  check(stateDirURL(env: ["LIMITCAST_STATE": "/s", "XDG_STATE_HOME": "/x"], home: home).path == "/s", "LIMITCAST_STATE wins")
  check(MenuSpan.allCases.map(\.rawValue) == ["today", "week", "month", "year"], "span names match the CLI")
  if failures.isEmpty { print("selftest ok") } else { print("selftest FAILED: " + failures.joined(separator: ", ")) }
  return failures.isEmpty
}
