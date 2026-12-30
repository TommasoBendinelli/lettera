package org.tbend.tidemail

import android.accounts.Account
import android.app.Activity
import android.content.Intent
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import java.util.concurrent.TimeUnit
import android.app.AlertDialog
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.text.InputType
import android.util.Base64
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.CheckBox
import android.widget.TextView
import android.text.Editable
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.view.inputmethod.EditorInfo
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class Direct(private val context:Context) {
    // Prompts need the foreground activity. The background inbox check only reads saved access.
    private val owner get()=context as Activity
    companion object {
        init { System.loadLibrary("direct") }
        private const val alias="org.tbend.tidemail.direct.v1"
        private val locks=listOf("gmail","aruba").associateWith { Any() }
    }
    private external fun runNative(request:ByteArray, vault:ByteArray, password:ByteArray):ByteArray
    external fun offlineLayout(html:ByteArray):ByteArray?
    private val prefs=context.getSharedPreferences("direct",Context.MODE_PRIVATE)
    private val secret by lazy {
        val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        store.getKey(alias,null) as? SecretKey ?: KeyGenerator.getInstance("AES","AndroidKeyStore").apply{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun read(account:String):ByteArray{
        val data=prefs.getString(account,null)?:return byteArrayOf()
        val blob=Base64.decode(data,Base64.NO_WRAP)
        val c=Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE,secret,GCMParameterSpec(128,blob,0,12))
        c.updateAAD(account.toByteArray())
        return c.doFinal(blob,12,blob.size-12)
    }
    private fun store(account:String,vault:String){
        val c=Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE,secret)
        c.updateAAD(account.toByteArray())
        val blob=c.iv+c.doFinal(vault.toByteArray())
        check(prefs.edit().putString(account,Base64.encodeToString(blob,Base64.NO_WRAP)).commit())
    }
    private var pending:((String?)->Unit)?=null
    private fun google()=if(context is Activity)Identity.getAuthorizationClient(context as Activity) else Identity.getAuthorizationClient(context)
    private fun googleRequest()=AuthorizationRequest.builder()
        .setAccount(Account("your.name@gmail.com","com.google"))
        .setRequestedScopes(listOf(Scope("https://mail.google.com/")))
        .build()
    fun offlineVault(account:String)=read(account)
    fun offlineGoogle()=googleRequest()
    fun signIn(callback:(String?)->Unit){
        if(pending!=null){callback(null);return}
        pending=callback
        google().authorize(googleRequest())
            .addOnSuccessListener{result->
                val resolution=result.pendingIntent
                if(result.hasResolution() && resolution!=null){
                    try{owner.startIntentSenderForResult(resolution.intentSender,53,null,0,0,0)}
                    catch(e:Exception){finish(null)}
                }else finish(result.accessToken)
            }.addOnFailureListener{finish(null)}
    }
    private fun finish(result:String?){val cb=pending;pending=null;cb?.invoke(result)}
    fun receive(data:Intent?){
        finish(runCatching{google().getAuthorizationResultFromIntent(data).accessToken}.getOrNull())
    }
    fun prompt(account:String,callback:(String?)->Unit){
        val input=EditText(owner).apply{
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSingleLine=true
            setPadding(48,32,48,32)
            hint=if(account=="gmail")"Google app password" else "Mailbox password"
        }
        val gmail=account=="gmail"
        val count=TextView(owner).apply{setPadding(48,12,48,4)}
        val show=CheckBox(owner).apply{
            text="Show app password"
            setOnCheckedChangeListener { _,visible ->
                val i=input.selectionStart
                input.transformationMethod=if(visible)null else PasswordTransformationMethod.getInstance()
                input.setSelection(i.coerceIn(0,input.length()))
            }
        }
        val form=LinearLayout(owner).apply{
            orientation=LinearLayout.VERTICAL
            addView(input)
            if(gmail){
                addView(count)
                addView(show,LinearLayout.LayoutParams(-1,-2).also{it.marginStart=35})
            }
        }
        val dialog=AlertDialog.Builder(owner)
            .setTitle(if(account=="gmail")"Connect Gmail" else "Connect your domain")
            .setMessage(if(account=="gmail")"Use the 16 characters from Google for your.name@gmail.com. Spaces are ignored." else "Enter your Aruba mailbox password for this phone.")
            .setView(form)
            .setPositiveButton("Connect"){_,_->callback(input.text.toString());input.text.clear()}
            .setNegativeButton("Cancel"){_,_->callback(null)}
            .setOnCancelListener{callback(null)}.create()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.show()
        if(gmail){
            val submit=dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            input.imeOptions=EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            input.setOnEditorActionListener{_,action,_->
                if(action==EditorInfo.IME_ACTION_DONE){if(submit.isEnabled)submit.performClick();true}else false
            }
            submit.isEnabled=false
            count.text="0 / 16"
            input.addTextChangedListener(object:TextWatcher {
                override fun beforeTextChanged(s:CharSequence?,start:Int,n:Int,after:Int){}
                override fun onTextChanged(s:CharSequence?,start:Int,before:Int,n:Int){}
                override fun afterTextChanged(s:Editable?){
                    var size=0
                    var valid=true
                    s?.forEach {c->
                        if(!c.isWhitespace() && c.category!=CharCategory.FORMAT){
                            size++
                            if(c !in 'a'..'z' && c !in 'A'..'Z' && c !in '0'..'9')valid=false
                        }
                    }
                    count.text=if(valid)"$size / 16" else "Check for extra symbols"
                    submit.isEnabled=valid && size==16
                }
            })
        }
        input.requestFocus()
    }
    fun request(account:String,op:String,payload:String,password:String):JSONObject{
        return synchronized(locks.getValue(account)){
            if(op=="disconnect"){
                check(prefs.edit().remove(account).commit())
                return@synchronized JSONObject().put("data",true)
            }
            val vault=read(account)
            val pass=if(account=="gmail"&&vault.isNotEmpty()&&op in listOf("list","find","body","file","read","star","archive","restore","trash","spam","send","draft")&&JSONObject(String(vault)).optBoolean("Platform")){
                val token=runCatching{Tasks.await(google().authorize(googleRequest()),20,TimeUnit.SECONDS).accessToken}.getOrNull()
                if(token==null){vault.fill(0);return@synchronized JSONObject().put("error","Sign in with Google again.")}
                token.toByteArray()
            }else password.toByteArray()
            val bytes=try{runNative(payload.toByteArray(),vault,pass)}finally{vault.fill(0);pass.fill(0)}
            val response=JSONObject(String(bytes))
            bytes.fill(0)
            val next=response.remove("vault") as? String
            if(next!=null)store(account,next)
            response
        }
    }
}
