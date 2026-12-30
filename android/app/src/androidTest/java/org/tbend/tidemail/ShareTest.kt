package org.tbend.tidemail

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.WebView
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

/** Share a sample message from the real menu. `act` is share or shareTide; look at the screen afterwards. */
class ShareTest: Instrumentation() {
    private lateinit var web:WebView
    private var act=""
    override fun onCreate(arguments: Bundle?) {super.onCreate(arguments);act=arguments?.getString("act")?:"shareTide";start()}
    private fun js(code:String):String {
        val result=ArrayBlockingQueue<String>(1)
        runOnMainSync{web.evaluateJavascript(code){result.offer(it)}}
        return result.poll(3,TimeUnit.SECONDS)?:"timeout"
    }
    override fun onStart() {
        val activity=startActivitySync(Intent(targetContext,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        runOnMainSync{web=activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as WebView}
        for(i in 1..40){if(js("typeof rows!=='undefined'")=="true")break;Thread.sleep(250)}
        js("""api=async()=>true;++sequence;loading=false;stamp=Date.now()+1e9;
            rows=[{account:'gmail',from:'Piano <piano@example.org>',subject:'100 Easy Piano Songs',date:Date.now(),read:true,uid:1,validity:1,folder:'INBOX'}];
            list();current=rows[0];detail={text:'Hi there\n\n\n\nIf learning piano is on your list, start here.',files:[]};
            document.body.classList.add('reader');document.querySelector('#messages').hidden=true;document.querySelector('article').hidden=false;letter();action('readerMenu');1""")
        val report=Bundle()
        report.putString("menu",js("document.querySelector('#menu').innerText"))
        Thread.sleep(3000)
        js("document.querySelector('#menu [data-act=$act]').click();1")
        Thread.sleep(6000)
        report.putString("toast",js("document.querySelector('#toast').hidden?'':document.querySelector('#toast').textContent"))
        finish(Activity.RESULT_OK,report)
    }
}
