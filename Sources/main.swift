// TSViewerCAD – schlanker CAD-Viewer für macOS (STEP/IGES/BREP/STL, 2D: DWG/DXF)
// Native Hülle: AppKit + WKWebView. Rendering/Parsing passiert im Web-Teil (three.js + OpenCascade WASM).

import Cocoa
import WebKit
import UniformTypeIdentifiers

let appScheme = "tsv"
let supportedExtensions: Set<String> = ["stp", "step", "igs", "iges", "brep", "brp", "stl", "dwg", "dxf"]

func isSupported(_ url: URL) -> Bool {
    supportedExtensions.contains(url.pathExtension.lowercased())
}

// MARK: - Datei-Registry (Token -> lokale Datei), damit das Web-Frontend Dateien per tsv://file/<token> laden kann

final class FileRegistry {
    static let shared = FileRegistry()
    private var files: [String: URL] = [:]
    private let lock = NSLock()

    func register(_ url: URL) -> String {
        let token = UUID().uuidString
        lock.lock(); files[token] = url; lock.unlock()
        return token
    }

    func url(for token: String) -> URL? {
        lock.lock(); defer { lock.unlock() }
        return files[token]
    }
}

// MARK: - Custom URL-Scheme: liefert App-Ressourcen und registrierte Dateien

final class SchemeHandler: NSObject, WKURLSchemeHandler {
    let webRoot: URL
    private var stopped = Set<ObjectIdentifier>()

    init(webRoot: URL) { self.webRoot = webRoot }

    static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "wasm": return "application/wasm"
        case "json": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        default: return "application/octet-stream"
        }
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL)); return
        }
        let host = url.host ?? ""
        var fileURL: URL?
        var mime = "application/octet-stream"

        if host == "file" {
            let token = url.lastPathComponent
            fileURL = FileRegistry.shared.url(for: token)
        } else {
            var path = url.path
            if path.isEmpty || path == "/" { path = "/index.html" }
            let candidate = webRoot.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
            // Kein Ausbrechen aus dem Web-Ordner
            if candidate.path.hasPrefix(webRoot.standardizedFileURL.path) {
                fileURL = candidate
                mime = SchemeHandler.mimeType(for: candidate.pathExtension)
            }
        }

        let taskID = ObjectIdentifier(urlSchemeTask)
        guard let target = fileURL else {
            respond(urlSchemeTask, url: url, status: 404, mime: "text/plain", data: Data("Not found".utf8))
            return
        }

        DispatchQueue.global(qos: .userInitiated).async {
            let data = try? Data(contentsOf: target, options: .mappedIfSafe)
            DispatchQueue.main.async {
                if self.stopped.remove(taskID) != nil { return }
                if let data = data {
                    self.respond(urlSchemeTask, url: url, status: 200, mime: mime, data: data)
                } else {
                    self.respond(urlSchemeTask, url: url, status: 404, mime: "text/plain", data: Data("Not found".utf8))
                }
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(urlSchemeTask))
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, status: Int, mime: String, data: Data) {
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache",
        ]
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
}

// Schwache Weiterleitung, um Retain-Cycles mit WKUserContentController zu vermeiden
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(c, didReceive: message)
    }
}

// MARK: - Fenster

final class ViewerWindowController: NSWindowController, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private(set) var webView: WKWebView!
    private var isReady = false
    private var pending: [URL] = []
    private(set) var hasModels = false
    var onClose: ((ViewerWindowController) -> Void)?

    init(webRoot: URL) {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1400, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "TSViewerCAD"
        window.appearance = NSAppearance(named: .darkAqua)
        window.minSize = NSSize(width: 800, height: 500)
        window.backgroundColor = NSColor(red: 0.11, green: 0.12, blue: 0.14, alpha: 1)
        window.tabbingMode = .preferred
        super.init(window: window)
        window.delegate = self

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(SchemeHandler(webRoot: webRoot), forURLScheme: appScheme)
        config.userContentController.add(WeakMessageHandler(self), name: "tsv")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) { webView.isInspectable = true }
        window.contentView!.addSubview(webView)
        webView.load(URLRequest(url: URL(string: "\(appScheme)://app/index.html")!))

        if !window.setFrameUsingName("TSViewerMain") { window.center() }
        window.setFrameAutosaveName("TSViewerMain")
    }

    required init?(coder: NSCoder) { fatalError() }

    // Dateien an das Web-Frontend übergeben (oder puffern, bis es bereit ist)
    func open(_ urls: [URL]) {
        let files = urls.filter(isSupported)
        guard !files.isEmpty else { return }
        hasModels = true
        for u in files { NSDocumentController.shared.noteNewRecentDocumentURL(u) }
        if isReady { send(files) } else { pending.append(contentsOf: files) }
    }

    private func send(_ urls: [URL]) {
        let list: [[String: String]] = urls.map { u in
            let token = FileRegistry.shared.register(u)
            return ["name": u.lastPathComponent, "url": "\(appScheme)://file/\(token)", "path": u.path]
        }
        guard let json = try? JSONSerialization.data(withJSONObject: list),
              let s = String(data: json, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.tsv && window.tsv.openFiles(\(s))")
    }

    func command(_ name: String) {
        webView.evaluateJavaScript("window.tsv && window.tsv.command('\(name)')")
    }

    func showOpenPanel() {
        guard let window = window else { return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = supportedExtensions.compactMap { UTType(filenameExtension: $0) }
        panel.message = "CAD-Datei(en) auswählen (STEP, IGES, BREP, STL, DWG, DXF)"
        panel.beginSheetModal(for: window) { [weak self] resp in
            if resp == .OK { self?.open(panel.urls) }
        }
    }

    // JS -> Swift
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            isReady = true
            if !pending.isEmpty { send(pending); pending.removeAll() }
        case "openDialog":
            showOpenPanel()
        case "title":
            let t = (body["text"] as? String) ?? ""
            window?.title = t.isEmpty ? "TSViewerCAD" : t
            hasModels = !t.isEmpty
        case "log":
            FileHandle.standardError.write(Data("[web] \(body["text"] as? String ?? "")\n".utf8))
        default:
            break
        }
    }

    // Per Drag & Drop auf die WebView fallengelassene Dateien nicht als Navigation öffnen
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url {
            if url.scheme == appScheme { decisionHandler(.allow); return }
            if url.isFileURL { open([url]) }
            else if url.scheme == "https" || url.scheme == "http" { NSWorkspace.shared.open(url) }
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { resp in completionHandler(resp == .OK ? panel.urls : nil) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isReady = false
        webView.reload()
    }

    func windowWillClose(_ notification: Notification) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "tsv")
        onClose?(self)
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate {
    var controllers: [ViewerWindowController] = []
    let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web")

    func applicationWillFinishLaunching(_ notification: Notification) {
        buildMenu()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Kommandozeilen-Argumente (z. B. beim Testen: TSViewerCAD datei.stp)
        let args = CommandLine.arguments.dropFirst().map { URL(fileURLWithPath: $0) }.filter(isSupported)
        if !args.isEmpty { application(NSApp, open: Array(args)) }

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            if self.controllers.isEmpty { self.newWindow() }
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    @discardableResult
    func newWindow() -> ViewerWindowController {
        let c = ViewerWindowController(webRoot: webRoot)
        c.onClose = { [weak self] wc in self?.controllers.removeAll { $0 === wc } }
        controllers.append(c)
        if let current = NSApp.keyWindow, controllers.count > 1 {
            c.window?.setFrameTopLeftPoint(NSPoint(x: current.frame.minX + 28, y: current.frame.maxY - 28))
        }
        c.showWindow(nil)
        return c
    }

    var activeController: ViewerWindowController? {
        if let key = NSApp.keyWindow ?? NSApp.mainWindow,
           let c = controllers.first(where: { $0.window === key }) { return c }
        return controllers.last
    }

    // Dateien aus dem Finder (Doppelklick / "Öffnen mit" / aufs Dock-Icon ziehen):
    // werden in das aktive Fenster geladen, damit man sie direkt vergleichen kann.
    func application(_ application: NSApplication, open urls: [URL]) {
        let files = urls.filter(isSupported)
        guard !files.isEmpty else { return }
        let c = activeController ?? newWindow()
        c.open(files)
        c.window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: Menü-Aktionen

    @objc func newWindowAction(_ sender: Any?) { newWindow() }
    @objc func openAction(_ sender: Any?) { (activeController ?? newWindow()).showOpenPanel() }
    @objc func openInNewWindowAction(_ sender: Any?) { newWindow().showOpenPanel() }
    @objc func clearAction(_ sender: Any?) { activeController?.command("clear") }
    @objc func fitAction(_ sender: Any?) { activeController?.command("fit") }
    @objc func reloadAction(_ sender: Any?) { activeController?.webView.reload() }
    @objc func helpAction(_ sender: Any?) { activeController?.command("help") }

    @objc func makeDefaultAction(_ sender: Any?) { makeDefault(for: ["stp", "step"], label: ".stp / .step") }
    @objc func makeDefaultOtherAction(_ sender: Any?) { makeDefault(for: ["stl", "dwg", "dxf"], label: ".stl / .dwg / .dxf") }

    private func makeDefault(for exts: [String], label: String) {
        let types = exts.compactMap { UTType(filenameExtension: $0) }
        let appURL = Bundle.main.bundleURL
        let group = DispatchGroup()
        var errors: [String] = []
        for t in types {
            group.enter()
            NSWorkspace.shared.setDefaultApplication(at: appURL, toOpen: t) { err in
                if let err = err { errors.append(err.localizedDescription) }
                group.leave()
            }
        }
        group.notify(queue: .main) {
            let alert = NSAlert()
            if errors.isEmpty {
                alert.messageText = "TSViewerCAD ist jetzt Standard für \(label)"
                alert.informativeText = "Ein Doppelklick auf eine solche Datei im Finder öffnet sie ab sofort hier."
            } else {
                alert.messageText = "Konnte Standard-App nicht setzen"
                alert.informativeText = errors.joined(separator: "\n")
            }
            alert.runModal()
        }
    }

    private func buildMenu() {
        let main = NSMenu()

        func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.target = target
            return i
        }

        // App
        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(item("Über TSViewerCAD", #selector(NSApplication.orderFrontStandardAboutPanel(_:))))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Als Standard-App für STEP-Dateien festlegen", #selector(makeDefaultAction(_:)), target: self))
        appMenu.addItem(item("Als Standard-App für STL-, DWG- und DXF-Dateien festlegen", #selector(makeDefaultOtherAction(_:)), target: self))
        appMenu.addItem(.separator())
        appMenu.addItem(item("TSViewerCAD ausblenden", #selector(NSApplication.hide(_:)), "h"))
        appMenu.addItem(item("Andere ausblenden", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]))
        appMenu.addItem(item("Alle einblenden", #selector(NSApplication.unhideAllApplications(_:))))
        appMenu.addItem(.separator())
        appMenu.addItem(item("TSViewerCAD beenden", #selector(NSApplication.terminate(_:)), "q"))
        appItem.submenu = appMenu

        // Ablage
        let fileItem = NSMenuItem(); main.addItem(fileItem)
        let fileMenu = NSMenu(title: "Ablage")
        fileMenu.addItem(item("Öffnen / Hinzufügen …", #selector(openAction(_:)), "o", target: self))
        fileMenu.addItem(item("In neuem Fenster öffnen …", #selector(openInNewWindowAction(_:)), "o", [.command, .shift], target: self))
        fileMenu.addItem(item("Neues Fenster", #selector(newWindowAction(_:)), "n", target: self))
        fileMenu.addItem(.separator())
        fileMenu.addItem(item("Alle Modelle entfernen", #selector(clearAction(_:)), "\u{8}", [.command, .shift], target: self))
        fileMenu.addItem(.separator())
        fileMenu.addItem(item("Fenster schließen", #selector(NSWindow.performClose(_:)), "w"))
        fileItem.submenu = fileMenu

        // Bearbeiten (für Copy/Paste in Eingabefeldern)
        let editItem = NSMenuItem(); main.addItem(editItem)
        let editMenu = NSMenu(title: "Bearbeiten")
        editMenu.addItem(item("Widerrufen", Selector(("undo:")), "z"))
        editMenu.addItem(item("Wiederholen", Selector(("redo:")), "z", [.command, .shift]))
        editMenu.addItem(.separator())
        editMenu.addItem(item("Ausschneiden", #selector(NSText.cut(_:)), "x"))
        editMenu.addItem(item("Kopieren", #selector(NSText.copy(_:)), "c"))
        editMenu.addItem(item("Einsetzen", #selector(NSText.paste(_:)), "v"))
        editMenu.addItem(item("Alles auswählen", #selector(NSText.selectAll(_:)), "a"))
        editItem.submenu = editMenu

        // Darstellung
        let viewItem = NSMenuItem(); main.addItem(viewItem)
        let viewMenu = NSMenu(title: "Darstellung")
        viewMenu.addItem(item("Alles einpassen", #selector(fitAction(_:)), "0", target: self))
        viewMenu.addItem(item("Neu laden", #selector(reloadAction(_:)), "r", [.command, .option], target: self))
        viewMenu.addItem(.separator())
        viewMenu.addItem(item("Vollbild", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]))
        viewItem.submenu = viewMenu

        // Fenster
        let winItem = NSMenuItem(); main.addItem(winItem)
        let winMenu = NSMenu(title: "Fenster")
        winMenu.addItem(item("Im Dock ablegen", #selector(NSWindow.performMiniaturize(_:)), "m"))
        winMenu.addItem(item("Zoomen", #selector(NSWindow.performZoom(_:))))
        winItem.submenu = winMenu
        NSApp.windowsMenu = winMenu

        // Hilfe
        let helpItem = NSMenuItem(); main.addItem(helpItem)
        let helpMenu = NSMenu(title: "Hilfe")
        helpMenu.addItem(item("Tastenkürzel & Bedienung", #selector(helpAction(_:)), "?", target: self))
        helpItem.submenu = helpMenu
        NSApp.helpMenu = helpMenu

        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
