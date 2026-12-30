import AppKit
import Security

final class Direct {
    private let queues=Dictionary(uniqueKeysWithValues:["gmail","aruba"].map{($0,DispatchQueue(label:"org.tbend.TideMail.direct."+$0,qos:.userInitiated))})
    private func query(_ account:String)->Object {
        [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"org.tbend.TideMail.direct",kSecAttrAccount as String:account]
    }
    private func readVault(_ account:String)throws->String{
        var q=query(account)
        q[kSecReturnData as String]=true
        var value:CFTypeRef?
        let status=SecItemCopyMatching(q as CFDictionary,&value)
        if status==errSecItemNotFound{return ""}
        guard status==errSecSuccess,let data=value as? Data, let text=String(data:data,encoding:.utf8) else{throw CocoaError(.fileReadNoPermission)}
        return text
    }
    private func save(_ account:String,_ text:String)throws{
        var q=query(account)
        let value=[kSecValueData as String:Data(text.utf8)]
        var status=SecItemUpdate(q as CFDictionary,value as CFDictionary)
        if status==errSecItemNotFound{
            q[kSecAttrAccessible as String]=kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            q[kSecValueData as String]=Data(text.utf8)
            status=SecItemAdd(q as CFDictionary,nil)
        }
        if status != errSecSuccess{throw CocoaError(.fileWriteNoPermission)}
    }
    func request(_ account:String,_ payload:Object,_ op:String,_ window:NSWindow,_ reply:@escaping(Any?,String?)->Void){
        guard let queue=queues[account] else{reply(nil,"Unknown account.");return}
        let run:(String)->Void={password in
            queue.async{
                do{
                    let response=try self.process(account,payload,op,password)
                    DispatchQueue.main.async{
                        if let data=response["data"] as? Object,let s=data["url"] as? String,let url=URL(string:s),url.scheme=="https", op=="google",url.host=="accounts.google.com"{
                            if NSWorkspace.shared.open(url){reply(["data":true],nil)}else{reply(nil,"Open your default browser and retry.")}
                        }else{reply(response,nil)}
                    }
                }catch{DispatchQueue.main.async{reply(nil,"Could not access local secure storage or save the file.")}}
            }
        }
        if op=="google" && account=="gmail"{
            let local=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/tide-mail/google-desktop.json")
            if let config=try? String(contentsOf:local,encoding:.utf8),config.utf8.count<32768 {
                run(config)
                return
            }
            let panel=NSOpenPanel()
            panel.title="Select the Google Desktop app OAuth JSON for Lettera"
            panel.allowsMultipleSelection=false
            panel.beginSheetModal(for:window){response in
                guard response == .OK,let file=panel.url, file.pathExtension=="json",let config=try? String(contentsOf:file,encoding:.utf8),config.utf8.count<32768 else{reply(nil,"Choose a Google Desktop OAuth JSON file.");return}
                run(config)
            }
        }else if op=="connect" {
            let alert=NSAlert(),field=NSSecureTextField(frame:NSRect(x:0,y:0,width:340,height:30))
            alert.messageText=account=="gmail" ? "Connect Gmail":"Connect your domain"
            alert.informativeText=account=="gmail" ? "Paste the 16-character Google app password for your.name@gmail.com. Spaces are ignored. It will be saved in Keychain after verification.":"Enter your Aruba mailbox password for this Mac. It will be saved in Keychain after verification."
            alert.accessoryView=field;alert.window.initialFirstResponder=field
            alert.addButton(withTitle:"Connect");alert.addButton(withTitle:"Cancel")
            alert.beginSheetModal(for:window){result in
                if result == .alertFirstButtonReturn{run(field.stringValue)}else{reply(nil,"Sign-in cancelled.")}
                field.stringValue=""
            }
        }else{run("")}
    }
    private func process(_ account:String,_ payload:Object,_ op:String,_ password:String)throws->Object{
        if op=="disconnect"{
            let status=SecItemDelete(query(account) as CFDictionary)
            if status != errSecSuccess && status != errSecItemNotFound {throw CocoaError(.fileWriteNoPermission)}
            return ["data":true]
        }
        let data=try JSONSerialization.data(withJSONObject:payload)
        let old=try readVault(account)
        let result=String(decoding:data,as:UTF8.self).withCString{req in old.withCString{vault in password.withCString{secret in
            TideRequest(UnsafeMutablePointer(mutating:req),UnsafeMutablePointer(mutating:vault),UnsafeMutablePointer(mutating:secret))
        }}}
        guard let result else{throw CocoaError(.fileReadCorruptFile)}
        defer {free(result)}
        var response=try JSONSerialization.jsonObject(with:Data(bytes:result,count:strlen(result))) as! Object
        if let secret=response.removeValue(forKey:"vault") as? String {try save(account,secret)}
        if op=="file",let file=response["data"] as? Object,let name=file["name"] as? String,let encoded=file["data"] as? String,let content=Data(base64Encoded:encoded){
            let downloads=FileManager.default.urls(for:.downloadsDirectory,in:.userDomainMask)[0]
            let url=downloads.appendingPathComponent((name as NSString).lastPathComponent)
            try content.write(to:url,options:.withoutOverwriting);response["data"]=true
        }
        return response
    }
}
