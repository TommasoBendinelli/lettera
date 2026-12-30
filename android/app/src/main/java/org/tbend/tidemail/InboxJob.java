package org.tbend.tidemail;

import android.app.job.*;
import android.content.*;
import android.util.Log;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.tasks.Tasks;
import com.sun.mail.imap.*;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.mail.*;
import javax.mail.search.*;

public final class InboxJob extends JobService {
    private static final int PERIODIC=3018, NOW=3019;
    private static final AtomicBoolean running=new AtomicBoolean();
    private static JobInfo.Builder job(Context c,int id) {
        return new JobInfo.Builder(id,new ComponentName(c,InboxJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setRequiresStorageNotLow(true);
    }
    static void schedule(Context c){
        try {
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if(scheduler.getPendingJob(PERIODIC)==null)
                scheduler.schedule(job(c,PERIODIC).setPeriodic(15*60000L).setPersisted(true).build());
            kick(c);
        }catch(RuntimeException ignored){}
    }
    static void kick(Context c) {
        try{
            if (running.get() || System.currentTimeMillis()-c.getSharedPreferences("offline",0).getLong("last",0)<120000L)return;
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if (scheduler.getPendingJob(NOW)==null) scheduler.schedule(job(c,NOW).build());
        } catch(RuntimeException ignored){}
    }
    private volatile JobParameters active;
    @Override public boolean onStartJob(JobParameters params){
        if (!running.compareAndSet(false,true)) return false;
        active=params;
        new Thread(()->{
            boolean more=false;
            try{
                Offline cache=Offline.get(this);
                cache.prune();
                for(String id:new String[]{"gmail","aruba"}){
                    if(active!=params)break;
                    try {
                        more |= direct(cache,id,params);
                    }catch(Exception|LinkageError e){
                        // Never log message content, addresses, credentials or provider errors.
                        Log.w("EmailOffline",id+" sync deferred ("+e.getClass().getSimpleName()+")");
                    }
                }
                if(active==params)getSharedPreferences("offline",0).edit().putLong("last",System.currentTimeMillis()).apply();
            }catch(Exception|LinkageError e){Log.w("EmailOffline","Sync deferred ("+e.getClass().getSimpleName()+")");}
            finally {
                running.set(false);
                if(active==params) {
                    jobFinished(params,false);
                    if(more) {
                        try {
                            getSystemService(JobScheduler.class).schedule(job(this,NOW).setMinimumLatency(30000).build());
                        }catch(RuntimeException ignored){}
                    }
                }
            }
        },"Inbox sync").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){
        if(active==params)active=null;
        return true;
    }
    private boolean direct(Offline cache,String id,JobParameters params) throws Exception{
        Context app=getApplicationContext();
        SharedPreferences prefs=getSharedPreferences("direct",0);
        String generation=prefs.getString(id,null);
        if(generation==null){cache.clear(id);return false;}
        Direct direct=new Direct(app);
        byte[] vault=direct.offlineVault(id);
        JSONObject credential;
        try{credential=new JSONObject(new String(vault,java.nio.charset.StandardCharsets.UTF_8));}
        finally{Arrays.fill(vault,(byte)0);}
        String user=credential.getString("User"), password=credential.optString("Password");
        Properties props=MailReader.config();
        if (id.equals("gmail") && credential.optBoolean("Platform")){
            password=Tasks.await(Identity.getAuthorizationClient(app).authorize(direct.offlineGoogle()),20,TimeUnit.SECONDS).getAccessToken();
            props.setProperty("mail.imaps.auth.mechanisms","XOAUTH2");
        }
        if(password==null||password.isEmpty())return false;
        String host=id.equals("gmail")?"imap.gmail.com":"imaps.aruba.it";
        long batch=System.currentTimeMillis();
        try(Store store=Session.getInstance(props).getStore("imaps")){
            store.connect(host,993,user,password);
            IMAPFolder box=(IMAPFolder)store.getFolder("INBOX");
            box.open(Folder.READ_ONLY);
            try{
                Map<String,Message> messages=new LinkedHashMap<>();
                List<JSONObject> inbox=MailReader.list(id,box,Offline.cutoff(),messages);
                if(active!=params || !generation.equals(prefs.getString(id,null)))return false;
                Set<String> saved=cache.reconcile(id,inbox,batch);
                int added=0,failed=0;
                for(JSONObject m:inbox){
                    String key=Offline.key(m);
                    if(saved.contains(key)) continue;
                    if(active!=params||!generation.equals(prefs.getString(id,null)))return false;
                    if(added>=150 || System.currentTimeMillis()-batch>90000L){
                        Log.i("EmailOffline",id+" inbox="+inbox.size()+" cached="+saved.size()+" batch saved="+added+" skipped="+failed);
                        return added>0;
                    }
                    try{
                        JSONObject data=new BodyText().extract(messages.get(key),direct);
                        if(!generation.equals(prefs.getString(id,null)))return false;
                        if(cache.saveBody(key,data))added++;else failed++;
                    }catch(Exception e){
                        if(!box.isOpen())throw e;
                        if(failed++==0)Log.w("EmailOffline",id+" skipped part ("+e.getClass().getSimpleName()+")");
                    }
                }
                Log.i("EmailOffline",id+" inbox="+inbox.size()+" saved="+added+" cached="+saved.size()+" skipped="+failed);
            }finally{if(box.isOpen())box.close(false);}
        }
        return false;
    }
}
