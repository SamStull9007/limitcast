import AppKit
import SwiftUI
import WebKit

/// The pages are plain local HTML with no script. Links stay inside the app, except web links, which open in the browser.
final class PageGuard: NSObject, WKNavigationDelegate {
  enum Role { case main, popover }
  let role: Role
  weak var app: AppDelegate?
  /// Script that puts the page back as it was before a reload: which pane is open and how far it is scrolled.
  var restore: String?
  init(role: Role) { self.role = role }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard let script = restore else { return }
    restore = nil
    webView.evaluateJavaScript(script)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
    let clicked = navigationAction.navigationType == .linkActivated
    if url.isFileURL {
      let name = url.lastPathComponent
      if clicked, role == .popover, name == "dashboard.html" { app?.showMain(); return decisionHandler(.cancel) }
      if clicked, role == .main, name == "menu.html" { app?.showSummary(); return decisionHandler(.cancel) }
      return decisionHandler(.allow)
    }
    if url.scheme == "about" { return decisionHandler(.allow) }
    if clicked, url.scheme?.hasPrefix("http") == true { NSWorkspace.shared.open(url) }
    decisionHandler(.cancel)
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSToolbarDelegate {
  let defaults = UserDefaults.standard
  let model = SettingsModel.shared
  let mainGuard = PageGuard(role: .main)
  let popGuard = PageGuard(role: .popover)
  var window: NSWindow!
  var mainWeb: WKWebView!
  var popoverWeb: WKWebView!
  let popover = NSPopover()
  var statusItem: NSStatusItem?
  var settingsWindow: NSWindow?
  var timer: Timer?
  var refreshing = false
  /// Set when the dashboard period or summary span changed during a refresh, so the pages are drawn again after it.
  var refreshAgain = false
  var lastRefresh = Date.distantPast
  var cliCache: CLI?
  var statusTimer: Timer?
  var readings: [Reading] = []
  var pollingStatus = false

  var dashboardURL: URL { stateDirURL().appendingPathComponent("dashboard.html") }
  var menuURL: URL { stateDirURL().appendingPathComponent("menu.html") }

  func applicationDidFinishLaunching(_ notification: Notification) {
    defaults.register(defaults: ["showMenuBar": true, "showDock": true, "openWindow": true, "menuMetric": MenuMetric.worst.rawValue, "zoom": 1.0, "menuSpan": MenuSpan.today.rawValue, "days": 7, "refreshMinutes": 5, "cliPath": ""])
    mainGuard.app = self
    popGuard.app = self
    model.cliProvider = { [unowned self] in self.cli() }
    model.menuBarHidden = { [unowned self] in self.defaults.bool(forKey: "showMenuBar") && self.statusItem != nil && !self.statusItemVisible }
    model.onPrefsChanged = { [unowned self] in self.applyPrefs() }
    model.onPagesChanged = { [unowned self] in self.pagesChanged() }
    buildMenu()
    buildMainWindow()
    buildPopover()
    applyPrefs()
    loadDashboard()
    loadMenu()
    // With the window turned off at launch there must still be a way in: the Dock or the menu bar item.
    if defaults.bool(forKey: "openWindow") { showMain() }
    refresh(announce: false)
    testHooks()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    showMain()
    return true
  }

  func applicationDidBecomeActive(_ notification: Notification) {
    if Date().timeIntervalSince(lastRefresh) > 300 { refresh(announce: false) }
  }

  // MARK: command line

  func cli() -> CLI? {
    if let cliCache { return cliCache }
    let repo = Bundle.main.object(forInfoDictionaryKey: "LimitcastRepo") as? String
    let built = Bundle.main.object(forInfoDictionaryKey: "LimitcastCLI") as? String
    let node = Bundle.main.object(forInfoDictionaryKey: "LimitcastNode") as? String
    cliCache = CLI.find(override: defaults.string(forKey: "cliPath"), repo: repo, built: built, node: node)
    return cliCache
  }

  // MARK: preferences

  func applyPrefs() {
    cliCache = nil
    var dock = defaults.bool(forKey: "showDock")
    let bar = defaults.bool(forKey: "showMenuBar")
    if !dock && !bar {
      // With neither, there would be no way back in.
      dock = true
      defaults.set(true, forKey: "showDock")
    }
    NSApp.setActivationPolicy(dock ? .regular : .accessory)
    if bar { installStatusItem() } else { removeStatusItem() }
    statusTimer?.invalidate()
    statusTimer = nil
    if bar, menuMetric() != .off {
      statusTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.pollStatus() }
      }
      pollStatus()
    }
    renderStatusTitle()
    timer?.invalidate()
    timer = nil
    let minutes = defaults.integer(forKey: "refreshMinutes")
    if minutes > 0 {
      timer = Timer.scheduledTimer(withTimeInterval: Double(minutes) * 60, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self else { return }
          // Nobody is looking at the window or the summary: skip the work. Opening either one refreshes.
          guard self.window.isVisible || self.popover.isShown else { return }
          self.refresh(announce: false)
        }
      }
    }
    if dock { NSApp.activate() }
  }

  /// The dashboard period or the summary's opening span changed: draw both pages again with the new choice.
  func pagesChanged() {
    if refreshing { refreshAgain = true } else { refresh(announce: false, keepMenuPlace: false) }
  }

  // MARK: windows

  func buildMainWindow() {
    let config = WKWebViewConfiguration()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    mainWeb = WKWebView(frame: .zero, configuration: config)
    mainWeb.navigationDelegate = mainGuard
    mainWeb.setValue(false, forKey: "drawsBackground")
    mainWeb.pageZoom = CGFloat(max(0.5, min(3.0, defaults.double(forKey: "zoom"))))
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Limitcast"
    // The dashboard is always dark, so the title bar and toolbar are too, whatever the Mac is set to.
    window.appearance = NSAppearance(named: .darkAqua)
    window.minSize = NSSize(width: 760, height: 520)
    window.isReleasedWhenClosed = false
    window.backgroundColor = NSColor(srgbRed: 16 / 255, green: 18 / 255, blue: 20 / 255, alpha: 1)
    window.center()
    window.setFrameAutosaveName("LimitcastMain")
    let toolbar = NSToolbar(identifier: "main")
    toolbar.delegate = self
    toolbar.displayMode = .iconOnly
    window.toolbar = toolbar
    window.toolbarStyle = .unified
    window.contentView = mainWeb
  }

  func buildPopover() {
    let config = WKWebViewConfiguration()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    popoverWeb = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 680), configuration: config)
    popoverWeb.navigationDelegate = popGuard
    popoverWeb.setValue(false, forKey: "drawsBackground")
    let controller = NSViewController()
    controller.view = popoverWeb
    popover.contentViewController = controller
    popover.contentSize = NSSize(width: 400, height: 680)
    popover.behavior = .transient
    popover.appearance = NSAppearance(named: .darkAqua)
  }

  func showMain() {
    popover.performClose(nil)
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate()
  }

  /// True when the menu bar item is on screen. macOS, or a menu bar manager such as Bartender, can hide it: the item
  /// is still there but its window collapses to nothing, and anything anchored to it would appear in the screen corner.
  var statusItemVisible: Bool {
    guard let w = statusItem?.button?.window, w.isVisible, w.frame.height > 4 else { return false }
    return NSScreen.screens.contains { $0.frame.intersects(w.frame) }
  }

  @objc func showSummary() {
    loadMenu()  // opens on the period chosen in Settings, not wherever it was last left
    if statusItemVisible, let button = statusItem?.button {
      popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
    } else {
      // No usable menu bar item: show it from the top right of the window instead.
      if !window.isVisible { showMain() }
      if let content = window.contentView {
        // The page view is flipped (y grows downward), so its top is minY and the popover opens toward maxY.
        let top = content.isFlipped ? content.bounds.minY : content.bounds.maxY - 1
        popover.show(relativeTo: NSRect(x: content.bounds.maxX - 40, y: top, width: 1, height: 1), of: content, preferredEdge: content.isFlipped ? .maxY : .minY)
      }
    }
    NSApp.activate()
    refresh(announce: false)
  }

  @objc func showSettings() {
    popover.performClose(nil)
    if settingsWindow == nil {
      let controller = NSHostingController(rootView: SettingsView(model: model))
      let panel = NSWindow(contentViewController: controller)
      panel.title = "Limitcast Settings"
      panel.styleMask = [.titled, .closable, .resizable]
      panel.isReleasedWhenClosed = false
      let room = (NSScreen.main?.visibleFrame.height ?? 800) - 80
      panel.setContentSize(NSSize(width: 560, height: min(720, room)))
      panel.center()
      panel.setFrameAutosaveName("LimitcastSettings3")
      settingsWindow = panel
    }
    model.reload()
    settingsWindow?.makeKeyAndOrderFront(nil)
    NSApp.activate()
  }

  // MARK: menu bar item

  func installStatusItem() {
    if statusItem != nil { return }
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item.button?.target = self
    item.button?.action = #selector(statusClick)
    item.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
    statusItem = item
    renderStatusTitle()
  }

  func menuMetric() -> MenuMetric { MenuMetric(rawValue: defaults.string(forKey: "menuMetric") ?? "") ?? .worst }

  /// The L, and next to it the live percent chosen in Settings, in amber or red when a window is at risk.
  func renderStatusTitle() {
    guard let item = statusItem, let button = item.button else { return }
    let title = NSMutableAttributedString(string: "L", attributes: [
      .font: NSFont.systemFont(ofSize: 13, weight: .bold),
      .foregroundColor: NSColor(srgbRed: 173 / 255, green: 242 / 255, blue: 107 / 255, alpha: 1),
    ])
    if let shown = menuBarText(readings, menuMetric()) {
      let color: NSColor = severity(shown.verdict) >= 3 ? .systemRed : severity(shown.verdict) >= 1 ? .systemOrange : .labelColor
      title.append(NSAttributedString(string: " " + shown.text, attributes: [
        .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium), .foregroundColor: color,
      ]))
      item.length = NSStatusItem.variableLength
    } else {
      item.length = NSStatusItem.squareLength
    }
    button.attributedTitle = title
    button.toolTip = readingsTooltip(readings)
  }

  /// Read the current percentages. Cheap (a fifth of a second), so it runs every minute, apart from the full refresh.
  func pollStatus() {
    guard statusItem != nil, menuMetric() != .off, !pollingStatus, let cli = cli() else { return }
    pollingStatus = true
    DispatchQueue.global(qos: .utility).async {
      let result = cli.run(["status", "--json"], timeout: 20)
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self.pollingStatus = false
          if result.status == 0 { self.readings = parseStatus(Data(result.output.utf8)) }
          self.renderStatusTitle()
        }
      }
    }
  }

  func removeStatusItem() {
    popover.performClose(nil)
    if let item = statusItem { NSStatusBar.system.removeStatusItem(item) }
    statusItem = nil
  }

  @objc func statusClick() {
    if NSApp.currentEvent?.type == .rightMouseUp {
      let menu = NSMenu()
      menu.addItem(withTitle: "Open Limitcast", action: #selector(openMain), keyEquivalent: "").target = self
      menu.addItem(withTitle: "Refresh", action: #selector(refreshAction), keyEquivalent: "").target = self
      menu.addItem(withTitle: "Settings…", action: #selector(showSettings), keyEquivalent: "").target = self
      menu.addItem(.separator())
      menu.addItem(withTitle: "Quit Limitcast", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
      statusItem?.menu = menu
      statusItem?.button?.performClick(nil)
      statusItem?.menu = nil
      return
    }
    if popover.isShown { popover.performClose(nil) } else { showSummary() }
  }

  // MARK: pages

  func fileExists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }

  func load(_ web: WKWebView, _ url: URL) {
    web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
  }

  /// Read the page again from disk without losing your place. The pages have no script of their own, so the app asks
  /// the page which radio buttons are checked and how far it is scrolled, loads the new file, then puts that back.
  func reload(_ web: WKWebView, _ url: URL, guard pageGuard: PageGuard) {
    let capture = """
    (() => { const all = [...document.querySelectorAll('*')];
      return JSON.stringify({ c: [...document.querySelectorAll('input:checked')].map(i => i.id).filter(Boolean),
        y: window.scrollY, s: all.map((e, i) => [i, e.scrollTop]).filter(p => p[1] > 0) }); })()
    """
    web.evaluateJavaScript(capture) { [weak self] result, _ in
      if let text = result as? String, text.contains("\"c\":[") {
        pageGuard.restore = """
        (() => { const st = \(text); const all = [...document.querySelectorAll('*')];
          st.c.forEach(id => { const e = document.getElementById(id); if (e) e.checked = true; });
          window.scrollTo(0, st.y); st.s.forEach(p => { if (all[p[0]]) all[p[0]].scrollTop = p[1]; }); })()
        """
      }
      MainActor.assumeIsolated { self?.load(web, url) }
    }
  }

  func loadDashboard(keepPlace: Bool = false) {
    guard fileExists(dashboardURL) else { return showMessage("Reading this computer…<br>The first read can take a minute.") }
    if keepPlace { reload(mainWeb, dashboardURL, guard: mainGuard) } else { load(mainWeb, dashboardURL) }
  }

  func loadMenu(keepPlace: Bool = false) {
    guard fileExists(menuURL) else { return }
    if keepPlace { reload(popoverWeb, menuURL, guard: popGuard) } else { popGuard.restore = nil; load(popoverWeb, menuURL) }
  }

  func showMessage(_ text: String) {
    let page = "<body style='margin:0;display:grid;place-items:center;height:100vh;background:#101214;color:#edf1f4;font:15px -apple-system,sans-serif'><p style='max-width:30em;text-align:center;line-height:1.5'>\(text)</p>"
    mainWeb.loadHTMLString(page, baseURL: nil)
  }

  // MARK: refresh

  @objc func refreshAction() { refresh(announce: true) }

  /// Ask the CLI to rewrite the pages, then show them both. `announce`: tell the user if it failed.
  func refresh(announce: Bool, keepMenuPlace: Bool = true) {
    if refreshing { return }
    guard let cli = cli() else {
      if !fileExists(dashboardURL) {
        showMessage("Limitcast could not find the <b>limitcast</b> command.<br>Install it with <code>npm install -g limitcast</code>, or choose it under Settings → Advanced.")
      }
      return
    }
    refreshing = true
    window.subtitle = "Refreshing…"
    let days = max(1, defaults.integer(forKey: "days"))
    let span = defaults.string(forKey: "menuSpan") ?? MenuSpan.today.rawValue
    DispatchQueue.global(qos: .userInitiated).async {
      // The first run reads every transcript and can take a minute or two.
      let result = cli.run(["results", "--html", "--no-open", "--days", "\(days)"], env: ["LIMITCAST_MENU_SPAN": span], timeout: 300)
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self.refreshing = false
          if result.status == 0 {
            self.lastRefresh = Date()
            self.pollStatus()
            let formatter = DateFormatter()
            formatter.timeStyle = .short
            self.window.subtitle = "Updated " + formatter.string(from: self.lastRefresh)
            self.loadMenu(keepPlace: keepMenuPlace)
            self.loadDashboard(keepPlace: true)
          } else {
            self.window.subtitle = "Could not refresh"
            if announce {
              let alert = NSAlert()
              alert.messageText = "Limitcast could not refresh"
              alert.informativeText = String(result.output.prefix(500))
              alert.runModal()
            }
          }
          if self.refreshAgain {
            self.refreshAgain = false
            self.refresh(announce: false, keepMenuPlace: false)
          }
        }
      }
    }
  }

  // MARK: menus and toolbar

  @objc func openMain() { showMain() }

  func setZoom(_ value: Double) {
    let zoom = max(0.5, min(3.0, (value * 100).rounded() / 100))
    defaults.set(zoom, forKey: "zoom")
    mainWeb.pageZoom = CGFloat(zoom)
  }
  @objc func zoomIn() { setZoom(defaults.double(forKey: "zoom") + 0.1) }
  @objc func zoomOut() { setZoom(defaults.double(forKey: "zoom") - 0.1) }
  @objc func zoomReset() { setZoom(1.0) }

  @objc func openInBrowser() {
    if fileExists(dashboardURL) { NSWorkspace.shared.open(dashboardURL) }
  }

  @objc func openDataFolder() { NSWorkspace.shared.open(stateDirURL()) }

  @objc func openSite() { NSWorkspace.shared.open(URL(string: "https://limitcast.dev")!) }

  func buildMenu() {
    let main = NSMenu()
    func submenu(_ title: String, _ build: (NSMenu) -> Void) {
      let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      let menu = NSMenu(title: title)
      build(menu)
      item.submenu = menu
      main.addItem(item)
    }
    func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String = "", target: AnyObject? = nil, mods: NSEvent.ModifierFlags = .command) {
      let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = mods
      item.target = target
    }
    submenu("Limitcast") { menu in
      add(menu, "About Limitcast", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
      menu.addItem(.separator())
      add(menu, "Settings…", #selector(showSettings), ",", target: self)
      menu.addItem(.separator())
      add(menu, "Hide Limitcast", #selector(NSApplication.hide(_:)), "h")
      add(menu, "Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", mods: [.command, .option])
      menu.addItem(.separator())
      add(menu, "Quit Limitcast", #selector(NSApplication.terminate(_:)), "q")
    }
    submenu("File") { menu in
      add(menu, "Refresh", #selector(refreshAction), "r", target: self)
      add(menu, "Show Menu Summary", #selector(showSummary), "m", target: self, mods: [.command, .shift])
      menu.addItem(.separator())
      add(menu, "Open Dashboard in Browser", #selector(openInBrowser), "", target: self)
      add(menu, "Open the Data Folder", #selector(openDataFolder), "", target: self)
      menu.addItem(.separator())
      add(menu, "Close Window", #selector(NSWindow.performClose(_:)), "w")
    }
    submenu("View") { menu in
      add(menu, "Zoom In", #selector(zoomIn), "=", target: self)
      add(menu, "Zoom Out", #selector(zoomOut), "-", target: self)
      add(menu, "Actual Size", #selector(zoomReset), "0", target: self)
    }
    submenu("Window") { menu in
      add(menu, "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")
      add(menu, "Zoom", #selector(NSWindow.performZoom(_:)))
      menu.addItem(.separator())
      add(menu, "Limitcast", #selector(openMain), "1", target: self)
      NSApp.windowsMenu = menu
    }
    submenu("Help") { menu in
      add(menu, "Limitcast on the Web", #selector(openSite), "", target: self)
    }
    NSApp.mainMenu = main
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [.init("refresh"), .flexibleSpace, .init("settings")]
  }

  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    toolbarDefaultItemIdentifiers(toolbar)
  }

  func toolbar(
    _ toolbar: NSToolbar,
    itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    let item = NSToolbarItem(itemIdentifier: itemIdentifier)
    item.target = self
    switch itemIdentifier.rawValue {
    case "refresh":
      item.label = "Refresh"
      item.toolTip = "Read this computer again (⌘R)"
      item.image = NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: "Refresh")
      item.action = #selector(refreshAction)
    case "settings":
      item.label = "Settings"
      item.toolTip = "Settings (⌘,)"
      item.image = NSImage(systemSymbolName: "gearshape", accessibilityDescription: "Settings")
      item.action = #selector(showSettings)
    default:
      return nil
    }
    return item
  }

  // MARK: test hooks

  /// Environment switches the build script and I use to look at the windows without clicking.
  func testHooks() {
    let env = ProcessInfo.processInfo.environment
    guard let file = env["LIMITCAST_APP_WINDOWS"] else { return }
    if env["LIMITCAST_APP_APPEARANCE"] == "light" { NSApp.appearance = NSAppearance(named: .aqua) }
    if env["LIMITCAST_APP_SETTINGS"] == "1" { showSettings() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
      MainActor.assumeIsolated {
        if env["LIMITCAST_APP_POPOVER"] == "1" { self.showSummary() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
          MainActor.assumeIsolated {
            var lines = ["main=\(self.window.windowNumber)"]
            if let number = self.settingsWindow?.windowNumber { lines.append("settings=\(number)") }
            if let number = self.popover.contentViewController?.view.window?.windowNumber, self.popover.isShown { lines.append("popover=\(number)") }
            if let button = self.statusItem?.button {
              let frame = button.window?.frame ?? .zero
              lines.append("statusitem=\(Int(frame.origin.x)),\(Int(frame.origin.y)),\(Int(frame.width)),\(Int(frame.height)) visible=\(self.statusItemVisible) screens=\(NSScreen.screens.map { Int($0.frame.maxX) })")
              lines.append("statustitle=\(button.attributedTitle.string)")
              lines.append("tooltip=\((button.toolTip ?? "").replacingOccurrences(of: "\n", with: " | "))")
              // The menu bar slot may be collapsed, so draw the same title on a stand-in bar instead of reading the slot.
              if let out = env["LIMITCAST_APP_ICON_OUT"] {
                let text = button.attributedTitle
                let size = NSSize(width: ceil(text.size().width) + 28, height: 24)
                let image = NSImage(size: size)
                image.lockFocus()
                NSColor(srgbRed: 0.36, green: 0.30, blue: 0.62, alpha: 1).setFill()
                NSRect(origin: .zero, size: size).fill()
                text.draw(at: NSPoint(x: 14, y: (size.height - text.size().height) / 2))
                image.unlockFocus()
                if let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                  try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: out))
                }
              }
            } else {
              lines.append("statusitem=none")
            }
            try? lines.joined(separator: "\n").write(toFile: file, atomically: true, encoding: .utf8)
          }
        }
      }
    }
    // Open a pane and scroll it, refresh, and report whether the page kept its place.
    if let pane = env["LIMITCAST_APP_PROBE"], let out = env["LIMITCAST_APP_PROBE_OUT"] {
      DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
        MainActor.assumeIsolated {
          let setup = "(() => { document.getElementById('\(pane)').checked = true; const sc = [...document.querySelectorAll('*')].find(x => x !== document.body && x !== document.documentElement && x.scrollHeight > x.clientHeight + 50 && x.clientHeight > 0 && ['auto','scroll'].includes(getComputedStyle(x).overflowY)); if (sc) sc.scrollTop = 120; return sc ? 'scrollable' : 'none'; })()"
          self.mainWeb.evaluateJavaScript(setup) { first, _ in
            MainActor.assumeIsolated { self.refresh(announce: false) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 9) {
              MainActor.assumeIsolated {
                self.mainWeb.evaluateJavaScript("JSON.stringify({ pane: document.querySelector('input[name=pane]:checked').id, scrolled: [...document.querySelectorAll('*')].filter(x => x.scrollTop > 0).map(x => x.scrollTop) })") { after, _ in
                  try? "setup=\(first ?? "nil")\nafter=\(after ?? "nil")\n".write(toFile: out, atomically: true, encoding: .utf8)
                }
              }
            }
          }
        }
      }
    }
    if let seconds = env["LIMITCAST_APP_EXIT_AFTER"].flatMap(Double.init) {
      DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { NSApp.terminate(nil) }
    }
  }
}
