import AppKit

if CommandLine.arguments.contains("--selftest") { exit(runSelfTest() ? 0 : 1) }

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate
  app.setActivationPolicy(.regular)
  app.run()
}
