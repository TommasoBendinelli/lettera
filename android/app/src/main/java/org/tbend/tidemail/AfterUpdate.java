package org.tbend.tidemail;
import android.content.*;
public final class AfterUpdate extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if(Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) InboxJob.schedule(context);
    }
}
