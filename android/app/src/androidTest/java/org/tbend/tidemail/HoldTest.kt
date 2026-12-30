package org.tbend.tidemail

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.view.ViewGroup
import android.webkit.WebView
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

/** Hold sample messages in the real WebView. Nothing is sent: the page's api is replaced first. */
class HoldTest: Instrumentation() {
    private lateinit var web:WebView
    override fun onCreate(arguments: Bundle?) {super.onCreate(arguments);start()}
    private fun js(code:String):String {
        val result=ArrayBlockingQueue<String>(1)
        runOnMainSync{web.evaluateJavascript(code){result.offer(it)}}
        return result.poll(3,TimeUnit.SECONDS)?:"timeout"
    }
    private fun press(row:Int,ms:Long,move:Float=0f){
        val (x,y)=js("(r=>[(r.left+150)*devicePixelRatio,(r.top+40)*devicePixelRatio].join())(document.querySelectorAll('.row')[$row].getBoundingClientRect())")
            .trim('"').split(',').map{it.toFloat()}
        val at=IntArray(2);runOnMainSync{web.getLocationOnScreen(at)}
        val start=SystemClock.uptimeMillis()
        fun send(type:Int,dy:Float=0f)=sendPointerSync(MotionEvent.obtain(start,SystemClock.uptimeMillis(),type,x+at[0],y+at[1]+dy,0))
        send(MotionEvent.ACTION_DOWN)
        if(move!=0f)for(i in 1..8){Thread.sleep(16);send(MotionEvent.ACTION_MOVE,move*i/8)}
        Thread.sleep(ms)
        send(MotionEvent.ACTION_UP,move)
        Thread.sleep(400)
    }
    private fun state()=js("[document.querySelector('.bar strong').firstChild.textContent,document.querySelectorAll('.row.selected').length,document.body.className.trim()].join('/')").trim('"')
    override fun onStart() {
        val activity=startActivitySync(Intent(targetContext,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        runOnMainSync{web=activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as WebView}
        for(i in 1..40){if(js("typeof rows!=='undefined'")=="true")break;Thread.sleep(250)}
        js("""window.sent=[];api=async p=>{sent.push(p.op);return p.op==='body'?{text:'Hi',files:[]}:true};++sequence;loading=false;
            stamp=Date.now()+1e9;rows=Array.from({length:14},(_,i)=>({account:i===3?'outlook':'gmail',outlook:i===3||undefined,from:'Person '+i,subject:'Sample '+i,date:Date.now()-i*1e6,read:!!(i%2),star:false,uid:i+1,validity:1,folder:'INBOX'}));list();1""")
        Thread.sleep(400)
        val report=Bundle();var ok=true
        fun check(name:String,expected:String){val s=state();report.putString(name,s);ok=ok&&s==expected}
        press(1,700);check("hold_selects","1/1/selecting")
        press(2,50);check("tap_adds","2/2/selecting")
        press(3,50);check("outlook_stays_out","2/2/selecting")
        press(2,700);check("hold_again_removes","1/1/selecting")
        runOnMainSync{@Suppress("DEPRECATION") activity.onBackPressed()};Thread.sleep(300)
        check("back_leaves","All inboxes/0/")
        press(4,700,-300f);check("scroll_selects_nothing","All inboxes/0/")
        js("document.querySelector('#messages').scrollTop=0;1");Thread.sleep(200)
        press(0,50);val opened=js("document.body.classList.contains('reader')")
        report.putString("tap_opens",opened);ok=ok&&opened=="true"
        val sent=js("sent.join()");report.putString("sent",sent);ok=ok&&sent=="\"body,read\""
        finish(if(ok)Activity.RESULT_OK else Activity.RESULT_CANCELED,report)
    }
}
