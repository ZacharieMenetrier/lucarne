// The Mac player: a window holding a WKWebView (the WebKit that comes with macOS), playing the
// game's web build. server/mac.mjs makes each game's app from this one, with the web build in
// Contents/Resources/game, as server/packed.mjs lays it out:
//
//   the files, one after the other
//   the list   lines of text: the game's name, its id, the width and height of its screen
//              in game pixels, then each file as "path<TAB>start<TAB>length"
//   24 bytes   where the files start, how long the list is (two u64, little-endian), and
//              "LUCARNE1"
//
// The page is served from memory at lucarne://game, which WebKit takes for a secure origin as it
// does https (it keeps https for itself), so saves and online play work as in a browser. Its
// browser data (the saves) is kept by macOS per app, in ~/Library/WebKit/<bundle id>. Nothing of
// the Mac is given to the page.

import AppKit
import WebKit

let scheme = "lucarne"
/// The most of the screen the window takes at first: the rest shows it is a window.
let room = 0.85

struct Failure: Error {
  let text: String
}

struct Game {
  let name: String
  let width: Double
  let height: Double
  private let bytes: Data
  private var files: [String: Range<Int>] = [:]

  /// The game this app holds.
  init() throws {
    let alone = Failure(text: "This is Lucarne's Mac player alone: each game's build holds a copy of it with the game.")
    guard let url = Bundle.main.url(forResource: "game", withExtension: nil), let bytes = try? Data(contentsOf: url) else { throw alone }
    let end = bytes.count - 24
    guard end >= 0, bytes[(end + 16)...] == Data("LUCARNE1".utf8) else { throw alone }
    let number = { (at: Int) in Int(exactly: (0..<8).reduce(UInt64(0)) { $0 | UInt64(bytes[at + $1]) << UInt64(8 * $1) }) ?? .max }
    let start = number(end), listed = number(end + 8)
    guard start <= end, listed <= end - start else { throw alone }
    let filesEnd = end - listed
    let lines = String(decoding: bytes[filesEnd..<end], as: UTF8.self).components(separatedBy: "\n")
    guard lines.count >= 4, let width = Double(lines[2]), let height = Double(lines[3]), width > 0, height > 0 else { throw alone }
    self.bytes = bytes
    name = lines[0]
    self.width = width
    self.height = height
    for line in lines[4...] {
      let parts = line.components(separatedBy: "\t")
      guard parts.count == 3, let from = Int(parts[1]), let length = Int(parts[2]), from >= 0, length >= 0,
        from <= filesEnd - start, length <= filesEnd - start - from
      else { throw alone }
      files[parts[0]] = start + from..<start + from + length
    }
  }

  func file(_ path: String) -> Data? {
    files[path].map { bytes.subdata(in: $0) }
  }
}

/// What a file is, by its ending: what the page needs to read it.
func kind(_ path: String) -> String {
  switch (path as NSString).pathExtension {
  case "html": return "text/html; charset=utf-8"
  case "js", "mjs": return "text/javascript; charset=utf-8"
  case "css": return "text/css; charset=utf-8"
  case "json": return "application/json"
  case "png": return "image/png"
  case "svg": return "image/svg+xml"
  case "wasm": return "application/wasm"
  case "wav": return "audio/wav"
  case "ogg": return "audio/ogg"
  case "mp3": return "audio/mpeg"
  case "woff2": return "font/woff2"
  case "glsl", "txt", "ts": return "text/plain; charset=utf-8"
  default: return "application/octet-stream"
  }
}

/// The game's window. A key the game has no use for ends here, where macOS would beep at each.
final class GameWindow: NSWindow {
  override func noResponder(for selector: Selector) {
    if selector != #selector(NSResponder.keyDown(with:)) { super.noResponder(for: selector) }
  }
}

/// The game's page, without the browser's menu (Reload…) under a right click.
final class GameView: WKWebView {
  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
    menu.removeAllItems()
  }
}

final class Player: NSObject, NSApplicationDelegate, WKURLSchemeHandler, WKNavigationDelegate {
  private let game: Game
  private var window: NSWindow?

  init(_ game: Game) {
    self.game = game
  }

  func applicationDidFinishLaunching(_: Notification) {
    let window = GameWindow(contentRect: firstRect(), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = game.name
    window.backgroundColor = .black
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.collectionBehavior = .fullScreenPrimary

    let settings = WKWebViewConfiguration()
    settings.setURLSchemeHandler(self, forURLScheme: scheme)
    settings.mediaTypesRequiringUserActionForPlayback = []
    // The game's own full screen button. The window's is macOS's: the green button, or the menu.
    settings.preferences.isElementFullscreenEnabled = true
    let view = GameView(frame: window.contentLayoutRect, configuration: settings)
    view.navigationDelegate = self
    view.allowsLinkPreview = false
    // A page is white until it is drawn: the window's black shows until then.
    view.alphaValue = 0
    window.contentView = view
    view.load(URLRequest(url: URL(string: "\(scheme)://game/index.html")!))

    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(view)
    NSApp.activate(ignoringOtherApps: true)
    self.window = window
  }

  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }

  func applicationSupportsSecureRestorableState(_: NSApplication) -> Bool { true }

  /// The window's place: the game at the largest whole number of pixels per game pixel that
  /// leaves room around it, in the middle of its screen.
  private func firstRect() -> NSRect {
    guard let screen = NSScreen.main else { return NSRect(x: 0, y: 0, width: game.width, height: game.height) }
    // Between the menu bar and the Dock, under a title bar.
    let free = NSWindow.contentRect(forFrameRect: screen.visibleFrame, styleMask: .titled)
    let wide = min(screen.frame.width * room, free.width), high = min(screen.frame.height * room, free.height)
    let pixels = screen.backingScaleFactor
    let scale = max(1, (min(wide / game.width, high / game.height) * pixels).rounded(.down)) / pixels
    let size = NSSize(width: game.width * scale, height: game.height * scale)
    // On whole points: between two, the window would be moved, or the game blurred.
    return NSRect(x: (free.midX - size.width / 2).rounded(), y: (free.midY - size.height / 2).rounded(), width: size.width.rounded(.up), height: size.height.rounded(.up))
  }

  // The page's files.

  func webView(_: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
    let path = String(url.path.drop { $0 == "/" })
    let data = game.file(path)
    let headers = ["Content-Type": kind(path), "Content-Length": "\(data?.count ?? 0)", "Cache-Control": "no-store"]
    task.didReceive(HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
    task.didReceive(data ?? Data())
    task.didFinish()
  }

  func webView(_: WKWebView, stop _: WKURLSchemeTask) {}

  func webView(_ view: WKWebView, didFinish _: WKNavigation!) {
    view.alphaValue = 1
  }

  /// macOS may stop a page to take back its memory: the game starts again, rather than stay black.
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
    view.reload()
  }
}

/// The menu bar, with what every Mac app has: without it, ⌘Q and ⌘W do nothing.
func menuBar(_ name: String) -> NSMenu {
  let bar = NSMenu()
  let add = { (title: String, items: [NSMenuItem]) -> NSMenu in
    let menu = NSMenu(title: title)
    menu.items = items
    let item = NSMenuItem()
    item.submenu = menu
    bar.addItem(item)
    return menu
  }
  let item = { (title: String, action: Selector, key: String, modifiers: NSEvent.ModifierFlags) -> NSMenuItem in
    let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
    item.keyEquivalentModifierMask = modifiers
    return item
  }
  _ = add(name, [
    item("About \(name)", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), "", []),
    .separator(),
    item("Hide \(name)", #selector(NSApplication.hide(_:)), "h", .command),
    item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
    item("Show All", #selector(NSApplication.unhideAllApplications(_:)), "", []),
    .separator(),
    item("Quit \(name)", #selector(NSApplication.terminate(_:)), "q", .command),
  ])
  NSApp.windowsMenu = add("Window", [
    item("Close", #selector(NSWindow.performClose(_:)), "w", .command),
    item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m", .command),
    item("Zoom", #selector(NSWindow.performZoom(_:)), "", []),
    item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
  ])
  return bar
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
// One window a game: no tabs, nor their menu items.
NSWindow.allowsAutomaticWindowTabbing = false
do {
  let game = try Game()
  let player = Player(game)
  app.mainMenu = menuBar(game.name)
  app.delegate = player
  // The delegate is not kept by the app.
  withExtendedLifetime(player) { app.run() }
} catch {
  let alert = NSAlert()
  alert.messageText = "Lucarne"
  alert.informativeText = (error as? Failure)?.text ?? "\(error)"
  app.activate(ignoringOtherApps: true)
  alert.runModal()
}
