// File: ios/HomeTennis/App.swift
// Home Tennis for iPhone/iPad: a full-screen WKWebView on the live game site.
// The site is HTTPS, so the camera (getUserMedia) and the phone↔TV pairing work exactly as in Safari.
import UIKit
import WebKit

let gameURL = URL(string: "https://rafiamar-bit.github.io/home-tennis-game/")!

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication,
                      didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = GameViewController()
        window?.makeKeyAndVisible()
        UIApplication.shared.isIdleTimerDisabled = true // the screen must not sleep mid-rally
        return true
    }
}

final class GameViewController: UIViewController, WKUIDelegate, WKNavigationDelegate {
    private var web: WKWebView!

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true          // camera preview plays inside the page
        config.mediaTypesRequiringUserActionForPlayback = [] // hit and bounce sounds play right away
        config.websiteDataStore = .default()             // keeps calibration between launches
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0.024, green: 0.137, blue: 0.208, alpha: 1)
        view = web
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        web.load(URLRequest(url: gameURL, cachePolicy: .reloadRevalidatingCacheData))
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    // The app already asked iOS for the camera (NSCameraUsageDescription); do not ask again per page.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == gameURL.host ? .grant : .prompt)
    }

    // No network: show a short Hebrew note and retry on tap.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let html = """
        <html dir="rtl"><body style="background:#062335;color:#dbff66;font:22px -apple-system;display:grid;place-items:center;height:100vh;margin:0" onclick="location.href='\(gameURL.absoluteString)'">
        <div>אין חיבור לאינטרנט. לחץ כדי לנסות שוב.</div></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }
}
