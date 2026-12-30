package org.tbend.tidemail;

import com.sun.mail.imap.*;
import org.json.*;
import java.util.*;
import javax.mail.*;
import javax.mail.search.*;

final class MailReader {
    static Properties config(){
        Properties p=new Properties();
        p.setProperty("mail.imaps.ssl.checkserveridentity","true");
        p.setProperty("mail.imaps.peek","true");
        p.setProperty("mail.imaps.ignorebodystructuresize","true");
        p.setProperty("mail.imaps.fetchsize","65536");
        p.setProperty("mail.imaps.connectiontimeout","12000");
        p.setProperty("mail.imaps.timeout","18000");
        p.setProperty("mail.imaps.writetimeout","18000");
        p.setProperty("mail.imaps.throwsearchexception","true");
        return p;
    }
    static List<JSONObject> list(String id,IMAPFolder box,long cutoff,Map<String,Message> messages)throws Exception{
        if(box.getMode()!=Folder.READ_ONLY)throw new IllegalStateException("Read-only mailbox required");
        long validity=box.getUIDValidity();
        Message[] found=box.search(new AndTerm(new ReceivedDateTerm(ComparisonTerm.GE,new Date(cutoff-86400000)),
            new FlagTerm(new Flags(Flags.Flag.DELETED),false)));
        FetchProfile fp=new FetchProfile();
        fp.add(UIDFolder.FetchProfileItem.UID);
        fp.add(FetchProfile.Item.ENVELOPE);
        fp.add(FetchProfile.Item.FLAGS);
        List<JSONObject> result=new ArrayList<>();
        for(int i=0;i<found.length;i+=250){
            Message[] batch=Arrays.copyOfRange(found,i,Math.min(i+250,found.length));
            box.fetch(batch,fp);
            for(Message m:batch){
                if(m.isExpunged())continue;
                Date date=m.getSentDate();
                if(date==null)date=m.getReceivedDate();
                if(date==null || date.getTime()<cutoff)continue;
                long uid=box.getUID(m);
                if(uid<=0||validity<=0)continue;
                ((IMAPMessage)m).setPeek(true);
                JSONArray to=new JSONArray();
                Address[] targets=m.getRecipients(Message.RecipientType.TO);
                if(targets!=null)for(Address a:targets)to.put(BodyText.addresses(new Address[]{a}));
                JSONObject row=new JSONObject().put("id",uid).put("uid",uid).put("folder","INBOX")
                    .put("validity",validity).put("account",id).put("date",date.getTime()).put("to",to)
                    .put("from",BodyText.addresses(m.getFrom())).put("subject",m.getSubject())
                    .put("messageID",((IMAPMessage)m).getMessageID())
                    .put("read",m.isSet(Flags.Flag.SEEN)).put("star",m.isSet(Flags.Flag.FLAGGED));
                result.add(row);
                messages.put(Offline.key(row),m);
            }
        }
        result.sort((a,b)->Long.compare(b.optLong("date"),a.optLong("date")));
        return result;
    }
}
