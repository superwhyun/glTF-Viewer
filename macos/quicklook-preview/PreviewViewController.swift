import Cocoa
import OSLog
import QuickLookUI
import WebKit

private let qlLogger = Logger(subsystem: "com.gltfviewer.app.quicklook-preview", category: "preview")

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler) {
        self.delegate = delegate
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}

private final class PreviewSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "qlpreview"

    private let webRootURL: URL
    private let lock = NSLock()
    private var activeModelURL: URL?
    private var activeModelData: Data?
    private var activeModelName: String = ""
    private var securityScopedURL: URL?

    init(webRootURL: URL) {
        self.webRootURL = webRootURL.standardizedFileURL
        super.init()
    }

    deinit {
        releaseActiveModel()
    }

    func setActiveModel(url: URL) throws -> (fileName: String, fileSize: Int64) {
        releaseActiveModel()

        let hasAccess = url.startAccessingSecurityScopedResource()
        let data: Data
        do {
            data = try Data(contentsOf: url, options: .mappedIfSafe)
        } catch {
            if hasAccess {
                url.stopAccessingSecurityScopedResource()
            }
            throw error
        }

        let fileName = url.lastPathComponent
        let fileSize = Int64(data.count)

        lock.lock()
        activeModelURL = url.standardizedFileURL
        activeModelData = data
        activeModelName = fileName
        securityScopedURL = hasAccess ? url : nil
        lock.unlock()

        return (fileName, fileSize)
    }

    func releaseActiveModel() {
        lock.lock()
        let scoped = securityScopedURL
        securityScopedURL = nil
        activeModelURL = nil
        activeModelData = nil
        activeModelName = ""
        lock.unlock()

        scoped?.stopAccessingSecurityScopedResource()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url else {
            sendResponse(task: urlSchemeTask, url: URL(string: "qlpreview://app/")!, statusCode: 400, mimeType: "text/plain", data: Data("Bad request".utf8))
            return
        }

        let path = requestURL.path
        if path.hasPrefix("/model/") {
            serveModelResource(relativePath: String(path.dropFirst("/model/".count)), requestURL: requestURL, task: urlSchemeTask)
        } else {
            serveBundledAsset(path: path, requestURL: requestURL, task: urlSchemeTask)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Responses are served synchronously from memory/bundle; nothing async to cancel.
    }

    private func serveModelResource(relativePath: String, requestURL: URL, task: WKURLSchemeTask) {
        let decodedPath = relativePath.removingPercentEncoding ?? relativePath

        lock.lock()
        let modelURL = activeModelURL
        let modelData = activeModelData
        let modelName = activeModelName
        lock.unlock()

        guard let modelURL, let modelData else {
            sendResponse(task: task, url: requestURL, statusCode: 404, mimeType: "text/plain", data: Data("No active model".utf8))
            return
        }

        if decodedPath == modelName {
            let mime = mimeType(forExtension: modelURL.pathExtension)
            sendResponse(task: task, url: requestURL, statusCode: 200, mimeType: mime, data: modelData)
            return
        }

        // For .gltf external resources (.bin / textures), attempt sibling lookup within the same folder.
        // Inside macOS Quick Look sandbox, sibling access is typically denied and returns 403 cleanly.
        let parentDir = modelURL.deletingLastPathComponent().standardizedFileURL
        let candidate = parentDir.appendingPathComponent(decodedPath).standardizedFileURL
        guard candidate.path.hasPrefix(parentDir.path + "/"),
              let siblingData = try? Data(contentsOf: candidate) else {
            sendResponse(task: task, url: requestURL, statusCode: 403, mimeType: "text/plain", data: Data("External resource blocked by Quick Look sandbox".utf8))
            return
        }

        let mime = mimeType(forExtension: candidate.pathExtension)
        sendResponse(task: task, url: requestURL, statusCode: 200, mimeType: mime, data: siblingData)
    }

    private func serveBundledAsset(path: String, requestURL: URL, task: WKURLSchemeTask) {
        let trimmed = path.hasPrefix("/") ? String(path.dropFirst()) : path
        let relative = trimmed.isEmpty ? "index.html" : trimmed
        let fileURL = webRootURL.appendingPathComponent(relative).standardizedFileURL

        guard fileURL.path.hasPrefix(webRootURL.path),
              let data = try? Data(contentsOf: fileURL) else {
            sendResponse(task: task, url: requestURL, statusCode: 404, mimeType: "text/plain", data: Data("Asset not found".utf8))
            return
        }

        let mime = mimeType(forExtension: fileURL.pathExtension)
        sendResponse(task: task, url: requestURL, statusCode: 200, mimeType: mime, data: data)
    }

    private func sendResponse(
        task: WKURLSchemeTask,
        url: URL,
        statusCode: Int,
        mimeType: String,
        data: Data
    ) {
        let headers: [String: String] = [
            "Content-Type": mimeType,
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
        ]
        if let response = HTTPURLResponse(
            url: url,
            statusCode: statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        } else {
            task.didFailWithError(NSError(domain: "GLTFQuickLookPreview", code: statusCode))
        }
    }

    private func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "wasm": return "application/wasm"
        case "json": return "application/json; charset=utf-8"
        case "gltf": return "model/gltf+json"
        case "glb", "vrm", "vrma": return "model/gltf-binary"
        case "hdr": return "image/vnd.radiance"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ktx2": return "image/ktx2"
        case "svg": return "image/svg+xml"
        default: return "application/octet-stream"
        }
    }
}

@objc(GLTFQuickLookPreviewViewController)
public final class PreviewViewController: NSViewController, QLPreviewingController, WKScriptMessageHandler {
    private var webView: WKWebView?
    private var schemeHandler: PreviewSchemeHandler?
    private var pendingCompletion: ((Error?) -> Void)?
    private var completionTimeoutWorkItem: DispatchWorkItem?
    private var isPageLoaded = false

    public override func loadView() {
        let container = NSView(frame: NSRect(x: 0, y: 0, width: 960, height: 700))
        container.wantsLayer = true
        container.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        self.view = container
        self.preferredContentSize = NSSize(width: 960, height: 700)

        setupWebView(in: container)
    }

    deinit {
        completionTimeoutWorkItem?.cancel()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "quicklook")
        schemeHandler?.releaseActiveModel()
    }

    private func setupWebView(in container: NSView) {
        let webRootURL = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true)
            ?? Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/web", isDirectory: true)
        let handler = PreviewSchemeHandler(webRootURL: webRootURL)
        self.schemeHandler = handler

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(handler, forURLScheme: PreviewSchemeHandler.scheme)
        config.userContentController.add(WeakScriptMessageHandler(delegate: self), name: "quicklook")
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        let wv = WKWebView(frame: container.bounds, configuration: config)
        wv.autoresizingMask = [.width, .height]
        container.addSubview(wv)
        self.webView = wv
    }

    public func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self else {
                handler(nil)
                return
            }

            // Ensure view & WKWebView are initialized
            _ = self.view

            guard let webView = self.webView, let schemeHandler = self.schemeHandler else {
                handler(NSError(domain: "GLTFQuickLookPreview", code: 1, userInfo: [NSLocalizedDescriptionKey: "Preview WebView unavailable"]))
                return
            }

            do {
                let (fileName, fileSize) = try schemeHandler.setActiveModel(url: url)
                let ext = url.pathExtension.lowercased()
                let encodedFileName = fileName.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? fileName
                let modelURLString = "\(PreviewSchemeHandler.scheme)://app/model/\(encodedFileName)"

                self.finishPendingCompletion(error: nil)
                self.pendingCompletion = handler

                // Safety timeout so Finder Quick Look never stalls waiting for WebGL
                let timeout = DispatchWorkItem { [weak self] in
                    self?.finishPendingCompletion(error: nil)
                }
                self.completionTimeoutWorkItem = timeout
                DispatchQueue.main.asyncAfter(deadline: .now() + 4.0, execute: timeout)

                if self.isPageLoaded {
                    let payload: [String: Any] = [
                        "url": modelURLString,
                        "name": fileName,
                        "ext": ext,
                        "size": fileSize,
                    ]
                    if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
                       let jsonString = String(data: jsonData, encoding: .utf8) {
                        webView.evaluateJavaScript("window.__GLTF_QUICKLOOK__ && window.__GLTF_QUICKLOOK__.loadModel(\(jsonString));", completionHandler: nil)
                        return
                    }
                }

                var components = URLComponents()
                components.scheme = PreviewSchemeHandler.scheme
                components.host = "app"
                components.path = "/index.html"
                components.queryItems = [
                    URLQueryItem(name: "model", value: modelURLString),
                    URLQueryItem(name: "name", value: fileName),
                    URLQueryItem(name: "ext", value: ext),
                    URLQueryItem(name: "size", value: "\(fileSize)"),
                ]

                if let pageURL = components.url {
                    self.isPageLoaded = true
                    webView.load(URLRequest(url: pageURL))
                } else {
                    self.finishPendingCompletion(error: NSError(domain: "GLTFQuickLookPreview", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to construct preview URL"]))
                }
            } catch {
                handler(error)
            }
        }
    }

    public func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "quicklook" else { return }
        if let body = message.body as? [String: Any], let type = body["type"] as? String {
            let detail = body["message"] as? String ?? ""
            qlLogger.info("QuickLook JS status: \(type, privacy: .public) \(detail, privacy: .public)")
        }
        DispatchQueue.main.async { [weak self] in
            // Complete with nil for both ready and gracefully rendered in-page error cards
            self?.finishPendingCompletion(error: nil)
        }
    }

    private func finishPendingCompletion(error: Error?) {
        completionTimeoutWorkItem?.cancel()
        completionTimeoutWorkItem = nil
        if let completion = pendingCompletion {
            pendingCompletion = nil
            completion(error)
        }
    }
}
