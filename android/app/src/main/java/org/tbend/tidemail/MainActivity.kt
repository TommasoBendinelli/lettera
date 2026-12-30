package org.tbend.tidemail

import android.app.Activity
import android.os.Bundle
import android.content.*
import android.content.res.Configuration
import android.view.View
import android.net.Uri
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.webkit.*
import android.provider.MediaStore
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var page: WebView
    private val pool=Executors.newFixedThreadPool(6)
    private val direct by lazy {Direct(this)}
    private var upload: ValueCallback<Array<Uri>>?=null
    private fun save(file:JSONObject) {
        val name=file.getString("name").substringAfterLast('/').substringAfterLast('\\').take(165).ifBlank{"Attachment"}
        val values=ContentValues().apply{
            put(MediaStore.Downloads.DISPLAY_NAME,name)
            put(MediaStore.Downloads.MIME_TYPE,"application/octet-stream")
            put(MediaStore.Downloads.IS_PENDING,1)
        }
        val uri=contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values)?:error("Save failed")
        try{
            contentResolver.openOutputStream(uri)!!.use{it.write(Base64.decode(file.getString("data"),Base64.DEFAULT))}
            values.clear();values.put(MediaStore.Downloads.IS_PENDING,0)
            contentResolver.update(uri,values,null,null)
        }catch(e:Exception){contentResolver.delete(uri,null,null);throw e}
    }
    private fun night() =
        resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private val displayPrefs by lazy { getSharedPreferences("appearance", MODE_PRIVATE) }
    private fun appearance() = displayPrefs.getString("theme","system") ?: "system"
    private fun prefersDark() = when (appearance()) {
        "dark" -> true
        "light" -> false
        else -> night()
    }

    @Suppress("DEPRECATION")
    private fun chrome(dark: Boolean) {
        val background=if(dark) 0xff1d1f2b.toInt() else 0xfff7f8ff.toInt()
        page.setBackgroundColor(background)
        window.statusBarColor=background
        window.navigationBarColor=background
        val light=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        val flags=window.decorView.systemUiVisibility
        window.decorView.systemUiVisibility=if(dark) flags and light.inv() else flags or light
    }
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        chrome(prefersDark())
        page.evaluateJavascript("window.applyAppearance?.()",null)
    }
    @Volatile private var mailRequested:String?=null
    /** lettera://gmail/1a25f0ffd827b450: an email opened from a link in Tide, by Gmail's own number. */
    private fun linkedMail(intent:Intent)=intent.data?.takeIf{it.scheme=="lettera" && it.host=="gmail"}?.lastPathSegment
        ?.takeIf{Regex("[0-9a-f]{15,16}").matches(it)}
    inner class Bridge {
        /** The email a link asked for, once. */
        @JavascriptInterface fun takeMail()=mailRequested.also{mailRequested=null}
        @JavascriptInterface fun preferredTheme()=appearance()
        @JavascriptInterface fun prefersDarkTheme()=prefersDark()
        @JavascriptInterface fun clock24()=android.text.format.DateFormat.is24HourFormat(this@MainActivity)
        @JavascriptInterface fun setThemePreference(value:String) {
            if(value !in setOf("system","dark","light"))return
            displayPrefs.edit().putString("theme",value).apply()
            runOnUiThread { if(!isDestroyed) chrome(prefersDark()) }
        }
        @JavascriptInterface fun buzz()=runOnUiThread{page.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)}
        /** Android's share sheet, or straight to Tide, where you choose a chat and nothing is sent until you tap Send. */
        @JavascriptInterface fun share(subject:String,text:String,tide:Boolean):Boolean {
            // Intents travel through a small shared buffer.
            val send=Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT,subject.take(500)).putExtra(Intent.EXTRA_TEXT,text.take(100_000))
            return runCatching{startActivity(if(tide)send.setPackage("org.tbend.wagate") else Intent.createChooser(send,null))}.isSuccess
        }
        /** For an email this app cannot find. The page itself may only open links that were tapped. */
        @JavascriptInterface fun openInGmail(url:String){
            val uri=Uri.parse(url)
            if(uri.scheme=="https" && uri.host=="mail.google.com")runCatching{startActivity(Intent(Intent.ACTION_VIEW,uri))}
        }
        @JavascriptInterface fun request(id:Int,payload:String){
            val params=JSONObject(payload)
            val account=params.optString("account")
            val op=params.optString("op")
            fun start(password:String?){
            pool.execute{
                val result=try{
                    val response=when{
                        password==null -> JSONObject().put("error",if(op=="androidGoogle")"Google sign-in cancelled or unavailable. Check the Android OAuth registration or use a Google app password." else "Sign-in cancelled.")
                        else -> direct.request(account,op,payload,password)
                    }
                    if(JSONObject(payload).getString("op")=="file"&&response.has("data")){
                        save(response.getJSONObject("data"))
                        response.put("data",true)
                    }
                    response
                }catch(e:Exception){
                    JSONObject().put("error","Could not access this device’s secure storage or save the file.")
                }
                runOnUiThread{if(!isDestroyed)page.evaluateJavascript("window.complete("+id+",JSON.parse("+JSONObject.quote(result.toString())+"))",null)}
            }
            }
            if(op=="connect" && account in listOf("aruba","gmail")) runOnUiThread{direct.prompt(account,::start)}
            else if(op=="androidGoogle"&&account=="gmail")runOnUiThread{direct.signIn(::start)}
            else start("")
        }
    }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        page=WebView(this)
        chrome(prefersDark())
        setContentView(page)
        with(page.settings){
            javaScriptEnabled=true
            domStorageEnabled=true
            allowContentAccess=false
            allowFileAccess=false
            setSupportMultipleWindows(false)
            if(android.os.Build.VERSION.SDK_INT>=33)isAlgorithmicDarkeningAllowed=false
        }
        CookieManager.getInstance().setAcceptCookie(false)
        page.addJavascriptInterface(Bridge(),"AndroidMail")
        Offline.attach(page)
        page.importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if(state==null)mailRequested=linkedMail(intent)
        page.webViewClient=object:WebViewClient(){
            override fun shouldInterceptRequest(view:WebView,r:WebResourceRequest):WebResourceResponse? {
                if(r.url.toString().startsWith("file:///android_asset/"))return null
                if(r.url.scheme=="data" && listOf("png","jpeg","gif").any { r.url.toString().startsWith("data:image/$it;base64,") })return null
                return WebResourceResponse("text/plain","utf-8",ByteArrayInputStream(byteArrayOf()))
            }
            override fun shouldOverrideUrlLoading(view:WebView,r:WebResourceRequest):Boolean{
                if(r.isForMainFrame&&r.hasGesture()&&r.url.scheme in listOf("https","http")){
                    runCatching{startActivity(Intent(Intent.ACTION_VIEW,r.url))}
                }
                return true
            }
        }
        page.webChromeClient=object:WebChromeClient(){
            override fun onShowFileChooser(v:WebView,cb:ValueCallback<Array<Uri>>,params:FileChooserParams):Boolean{
                upload?.onReceiveValue(null);upload=cb
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),51)
                return true
            }
        }
        page.loadUrl("file:///android_asset/index.html")
    }
    override fun onNewIntent(intent:Intent){
        super.onNewIntent(intent)
        linkedMail(intent)?.let{
            mailRequested=it
            page.evaluateJavascript("window.openRequestedMail?.()",null)
        }
    }
    override fun onActivityResult(code:Int,result:Int,data:Intent?){
        super.onActivityResult(code,result,data)
        if(code==53)direct.receive(if(result==RESULT_OK)data else null)
        if(code==51){
            upload?.onReceiveValue(if(result==RESULT_OK)data?.data?.takeIf{it.scheme=="content"}?.let{arrayOf(it)}else null)
            upload=null
        }
    }
    @Deprecated("WebView navigation") override fun onBackPressed(){
        page.evaluateJavascript("window.goBack && window.goBack()"){if(it!="true")moveTaskToBack(true)}
    }
    override fun onDestroy(){
        upload?.onReceiveValue(null);pool.shutdown();page.destroy();super.onDestroy()
    }
}
