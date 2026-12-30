package org.tbend.tidemail;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import android.webkit.*;
import org.json.*;
import java.util.*;

public final class Offline extends SQLiteOpenHelper {
    static final long MONTH=30L*86400000L;
    static long cutoff() { return System.currentTimeMillis()-MONTH; }
    private static Offline instance;
    private final Context app;
    static synchronized Offline get(Context context) {
        if(instance==null) instance=new Offline(context.getApplicationContext());
        return instance;
    }
    private Offline(Context context) {
        super(context,"offline-mail.db",null,1);
        app=context;
        setWriteAheadLoggingEnabled(true);
    }
    public static void attach(WebView page) {
        Offline cache=get(page.getContext());
        page.addJavascriptInterface(cache,"OfflineMail");
        InboxJob.schedule(cache.app);
    }
    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE mail (id TEXT PRIMARY KEY, account TEXT, stamp INTEGER, header TEXT, body TEXT, batch INTEGER)");
        db.execSQL("CREATE INDEX recent ON mail(account,stamp)");
    }
    @Override public void onUpgrade(SQLiteDatabase db,int a,int b) { throw new IllegalStateException(); }
    static String key(JSONObject m) throws JSONException {
        String account=m.getString("account");
        if(!"inbox".equalsIgnoreCase(m.getString("folder"))) throw new JSONException("Folder");
        if (account.equals("gmail")||account.equals("aruba"))
            return account+":"+m.getLong("validity")+":"+m.getLong("uid");
        throw new JSONException("Account");
    }
    private boolean connected(String id) {
        return app.getSharedPreferences("direct",0).contains(id);
    }
    @JavascriptInterface public String count(String id) {
        try(Cursor c=getReadableDatabase().rawQuery("SELECT count(body),count(*) FROM mail WHERE account=? AND stamp>=?",
                new String[]{id,Long.toString(cutoff())})){
            if(connected(id)&&c.moveToFirst()&&c.getInt(1)>0)return c.getInt(0)+" of "+c.getInt(1);
        }catch(Exception ignored){}
        return "";
    }
    @JavascriptInterface public String body(String ref) {
        try { JSONObject m=new JSONObject(ref);
            if (!connected(m.getString("account"))) return "";
            try (Cursor c=getReadableDatabase().rawQuery("SELECT body FROM mail WHERE id=? AND stamp>=?",
                    new String[]{key(m),Long.toString(cutoff())})) {
                if(c.moveToFirst()&&!c.isNull(0)) return c.getString(0);
            }
        }catch(Exception ignored){}
        return "";
    }
    @JavascriptInterface public String headers(String account,int limit) {
        JSONArray result=new JSONArray();
        String sql="SELECT account,header FROM mail WHERE stamp>=? AND (?='' OR account=?) ORDER BY stamp DESC LIMIT ?";
        try(Cursor c=getReadableDatabase().rawQuery(sql,new String[]{Long.toString(cutoff()),account,account,
                Integer.toString(Math.max(1,Math.min(5001,limit)))})){
            while(c.moveToNext()) if(connected(c.getString(0))) result.put(new JSONObject(c.getString(1)));
        }catch(Exception ignored){}
        return result.toString();
    }
    @JavascriptInterface public void forget(String ref) {
        try { getWritableDatabase().delete("mail","id=?",new String[]{key(new JSONObject(ref))}); }catch(Exception ignored){}
    }
    @JavascriptInterface public synchronized void clear(String id) {
        try { getWritableDatabase().delete("mail","account=?",new String[]{id}); }catch(Exception ignored){}
    }
    @JavascriptInterface public void save(String ref,String value) {
        try {
            JSONObject m=new JSONObject(ref);
            if(value.length()>350000 || m.optLong("date")<cutoff())return;
            JSONObject body=new JSONObject(value);
            if (body.optBoolean("previewOnly") || body.optString("text").isEmpty()) return;
            synchronized(this) {
                if(!connected(m.getString("account")))return;
                SQLiteDatabase db=getWritableDatabase();
                putHeader(db,m,System.currentTimeMillis());
                saveBody(key(m),body);
            }
        }catch(Exception ignored){}
    }
    @JavascriptInterface public void sync() { InboxJob.kick(app); }
    void prune() { getWritableDatabase().delete("mail","stamp<?",new String[]{Long.toString(cutoff())}); }
    private void putHeader(SQLiteDatabase db, JSONObject m,long batch) throws Exception {
        String id=key(m);
        db.execSQL("INSERT INTO mail (id,account,stamp,header,batch) VALUES (?,?,?,?,?) "+
            "ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,header=excluded.header,batch=excluded.batch",
            new Object[]{id,m.getString("account"),m.getLong("date"),m.toString(),batch});
    }
    synchronized boolean saveBody(String id,JSONObject body) {
        String s=body.toString();
        if(s.length()>450000)return false;
        ContentValues values=new ContentValues();
        values.put("body",s);
        return getWritableDatabase().update("mail",values,"id=?",new String[]{id})>0;
    }
    synchronized Set<String> reconcile(String account,List<JSONObject> inbox,long batch) throws Exception {
        Set<String> saved=new HashSet<>();
        if(!connected(account))return saved;
        SQLiteDatabase db=getWritableDatabase();
        db.beginTransactionNonExclusive();
        try {
            for(JSONObject m:inbox) if(account.equals(m.getString("account")) && m.optLong("date")>=cutoff())
                putHeader(db,m,batch);
            if(account.equals("gmail")||account.equals("aruba")) {
                db.delete("mail","account=? AND batch<?",new String[]{account,Long.toString(batch)});
            }
            try (Cursor c=db.rawQuery("SELECT id FROM mail WHERE account=? AND body IS NOT NULL",new String[]{account})) {
                while(c.moveToNext())saved.add(c.getString(0));
            }
            db.setTransactionSuccessful();
        }finally { db.endTransaction(); }
        return saved;
    }
}
