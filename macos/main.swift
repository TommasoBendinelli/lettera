import AppKit
import WebKit
typealias Object = [String:Any]
final class Mail: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    let window=NSWindow(contentRect:NSRect(x:0,y:0,width:1190,height:795),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
    var web: WKWebView!
    private var inboxTimer: Timer?
    let direct=Direct()
    let index=Bundle.main.resourceURL!.appendingPathComponent("ui/index.html")
    func applicationDidFinishLaunching(_ note: Notification) {
        let config=WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"mail")
        web=WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate=self
        web.uiDelegate=self
        window.title="Lettera"
        window.isReleasedWhenClosed=false
        window.minSize=NSSize(width:780,height:525)
        window.contentView=web
        window.center()
        window.setFrameAutosaveName("TideMail")
        menus()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        web.loadFileURL(index,allowingReadAccessTo:index.deletingLastPathComponent())
        startInboxChecks()
    }
    func startInboxChecks(){
        // WebKit can pause page timers while the mail window is covered or hidden.
        let timer=Timer(timeInterval:30,repeats:true){[weak self] _ in self?.checkOutlook()}
        timer.tolerance=2
        RunLoop.main.add(timer,forMode:.common)
        inboxTimer=timer
        for event in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(woke(_:)),name:event,object:nil)
        }
    }
    private func checkOutlook(_ force:Bool=false) {
        guard let web, !web.isLoading else{return}
        web.evaluateJavaScript("void window.checkOutlook?.(\(force))")
    }
    @objc private func woke(_ note:Notification){checkOutlook(true)}
    func applicationDidBecomeActive(_ notification: Notification){checkOutlook(true)}
    func menus(){
        let bar=NSMenu()
        func menu(_ label:String,_ items:[(String,String,String)]) {
            let m=NSMenu(title:label)
            bar.addItem(withTitle:label,action:nil,keyEquivalent:"").submenu=m
            for (title,selector,key) in items{
                if title.isEmpty {m.addItem(.separator());continue}
                let item=m.addItem(withTitle:title,action:NSSelectorFromString(selector),keyEquivalent:key)
                if selector=="command:"{item.target=self;item.representedObject=key}
            }
        }
        menu("Lettera",[("About Lettera","orderFrontStandardAboutPanel:",""),("","",""),("Hide Lettera","hide:","h"),("Quit Lettera","terminate:","q")])
        menu("File",[("New Message","command:","n"),("Refresh","command:","r"),("Close","performClose:","w")])
        menu("Edit",[("Undo","undo:","z"),("Redo","redo:","Z"),("","",""),("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a"),("Search","command:","f")])
        menu("Window",[("Minimize","performMiniaturize:","m"),("Zoom","performZoom:","")])
        NSApp.mainMenu=bar
    }
    @objc func command(_ sender:NSMenuItem){
        window.makeKeyAndOrderFront(nil)
        let script=["n":"if($('#editor').hidden)edit('compose')","r":"if(!current)refresh()","f":"$('#query').focus()"]
        if let s=script[sender.keyEquivalent]{web.evaluateJavaScript(s)}
    }
    /// lettera://gmail/1a25f0ffd827b450: an email opened from a link in Tide, by Gmail's own number.
    private var linked: String?
    private var loaded=false
    func application(_ application:NSApplication,open urls:[URL]){
        guard let url=urls.last,url.scheme=="lettera",url.host=="gmail",url.lastPathComponent.range(of:"^[0-9a-f]{15,16}$",options:.regularExpression) != nil else{return}
        linked=url.lastPathComponent
        window.makeKeyAndOrderFront(nil)
        openLinked()
    }
    private func openLinked(){
        guard loaded,let id=linked else{return}
        linked=nil
        web.evaluateJavaScript("void window.openLinkedMail('\(id)')")
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){loaded=true;openLinked()}
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{window.makeKeyAndOrderFront(nil);checkOutlook(true);return true}
    func applicationWillTerminate(_ notification:Notification){inboxTimer?.invalidate()}
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        if let url=action.request.url {
            if url.standardizedFileURL.path==index.path && url.isFileURL {decisionHandler(.allow);return}
            if action.navigationType == .linkActivated,["http","https"].contains(url.scheme ?? ""){NSWorkspace.shared.open(url)}
        }
        decisionHandler(.cancel)
    }
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void){
        let panel=NSOpenPanel()
        panel.allowsMultipleSelection=false
        panel.beginSheetModal(for:window){completionHandler($0 == .OK ? panel.urls:nil)}
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView){loaded=false;webView.reload()}
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,replyHandler:@escaping(Any?,String?)->Void){
        guard message.frameInfo.isMainFrame, message.webView==web, let payload=message.body as? Object,let op=payload["op"] as? String,let account=payload["account"] as? String else{replyHandler(nil,"Lettera could not start its local connection.");return}
        if op=="openInGmail" {
            guard let text=payload["url"] as? String,let url=URL(string:text),url.scheme=="https",url.host=="mail.google.com" else{replyHandler(nil,"Could not open Gmail.");return}
            replyHandler(["data":NSWorkspace.shared.open(url)],nil)
            return
        }
        direct.request(account,payload,op,window,replyHandler)
    }
}
let application=NSApplication.shared
let delegate=Mail()
application.delegate=delegate
application.setActivationPolicy(.regular)
application.run()
