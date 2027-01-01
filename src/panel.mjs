// @ts-check
// macOS menu bar app: the local dashboard, pinned under the menu bar. No network request.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch } from 'node:os';
import { join } from 'node:path';
import { stateDir, writeAtomic } from './store.mjs';

export const panelApp = () => join(stateDir(), 'limitcast-panel.app');
export const panelConfigPath = () => join(stateDir(), 'panel.json');
export const panelShowPath = () => join(stateDir(), 'panel.show');

/** Swift source for the menu bar panel. The window top is the top of the visible screen. */
export function panelSource() {
  return `import Cocoa
import Darwin
import WebKit

struct PanelConfig: Decodable {
  var page: String
  var refresh: [String]
  var env: [String: String]?
  var dashboard: String?
}

@MainActor
final class PanelApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
  static let shared = PanelApp()
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  var panel: NSPanel?
  var web: WKWebView?
  var watching: DispatchSourceFileSystemObject?
  var refreshing = false
  var failed = false
  var outside: Any?
  var keys: Any?

  func applicationDidFinishLaunching(_ notification: Notification) {
    let mark = NSAttributedString(string: "L", attributes: [
      .font: NSFont.systemFont(ofSize: 13, weight: .bold),
      .foregroundColor: NSColor(srgbRed: 173.0 / 255, green: 242.0 / 255, blue: 107.0 / 255, alpha: 1)
    ])
    item.button?.attributedTitle = mark
    item.button?.toolTip = "limitcast"
    item.button?.target = self
    item.button?.action = #selector(statusClick)
    item.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
    watchShowFile()
    present()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  @objc func statusClick() {
    if NSApp.currentEvent?.type == .rightMouseUp {
      let menu = NSMenu()
      let refreshItem = NSMenuItem(title: "Refresh", action: #selector(refreshNow), keyEquivalent: "")
      refreshItem.target = self
      menu.addItem(refreshItem)
      let quitItem = NSMenuItem(title: "Quit limitcast", action: #selector(quit), keyEquivalent: "q")
      quitItem.target = self
      menu.addItem(quitItem)
      item.menu = menu
      item.button?.performClick(nil)
      item.menu = nil
      return
    }
    if panel?.isVisible == true {
      dismiss()
    } else {
      present()
    }
  }

  func dismiss() {
    panel?.orderOut(nil)
    if let outside {
      NSEvent.removeMonitor(outside)
      self.outside = nil
    }
    if let keys {
      NSEvent.removeMonitor(keys)
      self.keys = nil
    }
  }

  func armOutside() {
    if outside == nil {
      outside = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { _ in
        DispatchQueue.main.async {
          MainActor.assumeIsolated { PanelApp.shared.dismiss() }
        }
      }
    }
    if keys == nil {
      keys = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { event in
        if event.keyCode == 53 {
          DispatchQueue.main.async {
            MainActor.assumeIsolated { PanelApp.shared.dismiss() }
          }
          return nil
        }
        return event
      }
    }
  }

  @objc func refreshNow() { present() }

  @objc func quit() { NSApp.terminate(nil) }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    dismiss()
    return false
  }

  func menuFrame() -> NSRect {
    let vis = screenUnderMouse().visibleFrame
    let width = min(400, vis.width - 16)
    let height = min(680, vis.height - 20)
    var x = vis.maxX - width - 12
    var y = vis.maxY - height
    if let button = item.button, let win = button.window {
      let rect = win.convertToScreen(button.convert(button.bounds, to: nil))
      x = rect.maxX - width
      if x < vis.minX + 8 { x = vis.minX + 8 }
      if x + width > vis.maxX - 8 { x = vis.maxX - width - 8 }
      y = rect.minY - height - 4
      if y < vis.minY + 8 { y = vis.maxY - height }
    }
    return NSRect(x: x, y: y, width: width, height: height)
  }

  func dashFrame() -> NSRect {
    let vis = screenUnderMouse().visibleFrame
    let width = min(1280, vis.width - 32)
    let height = min(820, vis.height - 16)
    return NSRect(x: vis.midX - width / 2, y: vis.maxY - height, width: width, height: height)
  }

  func setMode(_ expanded: Bool) {
    guard let window = panel else { return }
    window.setFrame(expanded ? dashFrame() : menuFrame(), display: true)
    window.hidesOnDeactivate = expanded ? false : true
    if expanded {
      if let outside {
        NSEvent.removeMonitor(outside)
        self.outside = nil
      }
    } else {
      armOutside()
    }
  }

  func present() {
    let config = readConfig()
    let frame = menuFrame()
    let window = ensurePanel(frame)
    window.setFrame(frame, display: true)
    window.hidesOnDeactivate = true
    window.orderFrontRegardless()
    NSApp.activate(ignoringOtherApps: true)
    if FileManager.default.fileExists(atPath: config.page) {
      load(config.page)
    } else {
      web?.loadHTMLString("<p style='font:14px sans-serif;color:#edf1f4'>Reading this computer.</p>", baseURL: nil)
    }
    startRefresh(config)
    armOutside()
  }

  func ensurePanel(_ frame: NSRect) -> NSPanel {
    if let panel { return panel }
    let window = NSPanel(
      contentRect: frame,
      styleMask: [.titled, .closable, .resizable, .fullSizeContentView, .nonactivatingPanel],
      backing: .buffered,
      defer: false
    )
    window.title = "limitcast"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isFloatingPanel = true
    window.level = .popUpMenu
    window.hidesOnDeactivate = true
    window.isMovableByWindowBackground = true
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    window.backgroundColor = NSColor(srgbRed: 16.0 / 255, green: 18.0 / 255, blue: 20.0 / 255, alpha: 1)
    window.isOpaque = false
    window.hasShadow = true
    window.delegate = self
    window.standardWindowButton(.miniaturizeButton)?.isHidden = true
    window.standardWindowButton(.zoomButton)?.isHidden = true
    window.contentView?.wantsLayer = true
    window.contentView?.layer?.cornerRadius = 16
    window.contentView?.layer?.masksToBounds = true
    window.contentView?.layer?.borderWidth = 1
    window.contentView?.layer?.borderColor = NSColor(srgbRed: 48.0 / 255, green: 54.0 / 255, blue: 61.0 / 255, alpha: 1).cgColor
    let config = WKWebViewConfiguration()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: window.contentView?.bounds ?? frame, configuration: config)
    view.autoresizingMask = [.width, .height]
    view.navigationDelegate = self
    view.setValue(false, forKey: "drawsBackground")
    window.contentView?.addSubview(view)
    panel = window
    web = view
    return window
  }

  func load(_ path: String) {
    let url = URL(fileURLWithPath: path)
    web?.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
  }

  func startRefresh(_ config: PanelConfig) {
    if refreshing || config.refresh.isEmpty { return }
    refreshing = true
    let cmd = config.refresh
    let page = config.page
    let dashboard = config.dashboard ?? ""
    let extra = config.env ?? [:]
    DispatchQueue.global(qos: .userInitiated).async {
      var started = false
      let process = Process()
      process.executableURL = URL(fileURLWithPath: cmd[0])
      process.arguments = Array(cmd.dropFirst())
      var current = ProcessInfo.processInfo.environment
      for (key, value) in extra { current[key] = value }
      process.environment = current
      process.standardOutput = FileHandle.nullDevice
      process.standardError = FileHandle.nullDevice
      do {
        try process.run()
        started = true
        process.waitUntilExit()
      } catch {
        started = false
      }
      let ok = started && process.terminationStatus == 0
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          PanelApp.shared.refreshing = false
          let current = PanelApp.shared.web?.url?.path ?? ""
          let target = (!dashboard.isEmpty && current == dashboard) ? dashboard : page
          if ok && FileManager.default.fileExists(atPath: target) { PanelApp.shared.load(target) }
        }
      }
    }
  }

  func showUnreadable() {
    if failed { return }
    failed = true
    web?.loadHTMLString("<p style='font:14px -apple-system,sans-serif;color:#edf1f4;background:#101214'>The dashboard on this computer could not be opened. Right-click L and choose Refresh.</p>", baseURL: nil)
  }

  func readConfig() -> PanelConfig {
    let url = configURL()
    let empty = PanelConfig(page: "", refresh: [], env: nil)
    guard let data = try? Data(contentsOf: url) else { return empty }
    return (try? JSONDecoder().decode(PanelConfig.self, from: data)) ?? empty
  }

  func configURL() -> URL {
    Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("panel.json")
  }

  func screenUnderMouse() -> NSScreen {
    let mouse = NSEvent.mouseLocation
    return NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.main ?? NSScreen.screens[0]
  }

  func watchShowFile() {
    let url = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("panel.show")
    if !FileManager.default.fileExists(atPath: url.path) {
      FileManager.default.createFile(atPath: url.path, contents: Data())
    }
    let fd = open(url.path, O_EVTONLY)
    if fd < 0 { return }
    let mask: DispatchSource.FileSystemEvent = [.write, .rename, .extend]
    let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: mask, queue: .main)
    source.setEventHandler { PanelApp.shared.present() }
    source.setCancelHandler { close(fd) }
    source.resume()
    watching = source
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    let url = navigationAction.request.url
    if url == nil || url?.isFileURL == true || url?.absoluteString == "about:blank" {
      decisionHandler(.allow)
    } else {
      decisionHandler(.cancel)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    failed = false
    let dash = readConfig().dashboard ?? ""
    let path = webView.url?.path ?? ""
    setMode(!dash.isEmpty && path == dash)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    showUnreadable()
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    showUnreadable()
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = PanelApp.shared
  app.delegate = delegate
  app.setActivationPolicy(.accessory)
  app.run()
}
`;
}

/**
 * @param {string} page
 * @param {string[]} refresh
 * @param {Record<string, string>} [env]
 * @param {string} [dashboard]
 */
export function writePanelConfig(page, refresh, env = {}, dashboard = '') {
  mkdirSync(stateDir(), { recursive: true });
  writeAtomic(panelConfigPath(), `${JSON.stringify({ page, refresh, env, dashboard })}\n`);
}

const plist = () => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>limitcast-panel</string>
<key>CFBundleIdentifier</key><string>dev.limitcast.panel</string>
<key>CFBundleName</key><string>limitcast</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`;

/** Compile the menu bar app into the state directory. A current build is left in place. @param {string} [platform] */
export function buildPanelApp(platform = process.platform) {
  if (platform !== 'darwin') return false;
  mkdirSync(stateDir(), { recursive: true });
  const app = panelApp();
  const macOS = join(app, 'Contents', 'MacOS');
  const resources = join(app, 'Contents', 'Resources');
  const stamp = createHash('sha256').update(panelSource()).digest('hex');
  const stampFile = join(resources, 'stamp');
  const bin = join(macOS, 'limitcast-panel');
  if (existsSync(bin) && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp) return true;
  mkdirSync(macOS, { recursive: true });
  mkdirSync(resources, { recursive: true });
  const src = join(stateDir(), 'panel.swift');
  writeFileSync(src, panelSource());
  const target = `${arch() === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx14.0`;
  const compiled = spawnSync(
    'xcrun',
    ['swiftc', '-warnings-as-errors', '-target', target, '-framework', 'Cocoa', '-framework', 'WebKit', '-o', bin, src],
    { encoding: 'utf8' },
  );
  if (compiled.status !== 0) return false;
  writeFileSync(join(app, 'Contents', 'Info.plist'), plist());
  writeFileSync(stampFile, stamp);
  chmodSync(bin, 0o755);
  const signed = spawnSync('codesign', ['--force', '--sign', '-', app], { encoding: 'utf8' });
  return signed.status === 0 && existsSync(bin);
}

/**
 * Write the local page path, build the app if needed, and show it.
 * @param {{ platform?: string, execPath?: string, script?: string, launch?: (cmd: string, args: string[]) => void, log?: (m: string) => void, error?: (m: string) => void }} [opts]
 * @returns {number}
 */
export function startPanel({
  platform = process.platform,
  execPath = process.execPath,
  script = '',
  launch,
  log = console.log,
  error = console.error,
} = {}) {
  if (platform !== 'darwin') {
    error('The menu bar panel is a macOS app. Open the page with limitcast results --html.');
    return 1;
  }
  const page = join(stateDir(), 'menu.html');
  const dashboard = join(stateDir(), 'dashboard.html');
  const folders = ['LIMITCAST_STATE', 'XDG_STATE_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME'];
  const env = Object.fromEntries(folders.filter((key) => process.env[key]).map((key) => [key, process.env[key] ?? '']));
  writePanelConfig(page, [execPath, script, 'results', '--html', '--no-open'], env, dashboard);
  if (!buildPanelApp()) {
    error('Could not build the menu bar app. Install the Xcode command line tools, which include the Swift compiler.');
    return 1;
  }
  openPanel(launch);
  log('limitcast is in the menu bar. Click L for the summary. Open dashboard expands it. Click outside the summary to hide it. Nothing is uploaded.');
  return 0;
}

/** Ask a running panel to show, then launch it if it is not already in the menu bar. @param {(cmd: string, args: string[]) => void} [launch] */
export function openPanel(launch) {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(panelShowPath(), `${Date.now()}\n`);
  const args = ['-a', panelApp()];
  if (launch) {
    launch('open', args);
    return;
  }
  const child = spawn('open', args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}
