package org.tbend.tidemail;
import java.util.*;
import java.io.*;
import javax.mail.*;
import javax.mail.internet.*;
import org.junit.*;
import org.json.*;
import static org.junit.Assert.*;
public class BodyTest {
    @Test public void attachmentNotRead()throws Exception{
        MimeMessage m=new MimeMessage(Session.getInstance(new Properties()));
        MimeMultipart mix=new MimeMultipart();
        MimeBodyPart text=new MimeBodyPart();
        text.setText("Visible text");
        mix.addBodyPart(text);
        MimeBodyPart attachment=new MimeBodyPart(){
            @Override public InputStream getInputStream(){throw new AssertionError("attachment read");}
        };
        attachment.setText("private attachment");
        attachment.setFileName("file.txt");
        attachment.setDisposition(Part.ATTACHMENT);
        mix.addBodyPart(attachment);
        m.setContent(mix);m.saveChanges();
        JSONObject body=new BodyText().extract(m);
        assertEquals("Visible text",body.getString("text"));
        assertEquals("file.txt",body.getJSONArray("fileNames").getString(0));
        assertTrue(body.getBoolean("originalAvailable"));
    }
    @Test public void htmlConvertedToText()throws Exception{
        MimeMessage msg=new MimeMessage(Session.getInstance(new Properties()));
        msg.setContent("<script>secret()</script><p>Hello <a href='https://example.com/'>link</a></p><img src='https://tracker.test/abc'>","text/html; charset=utf-8");
        msg.saveChanges();
        String body=new BodyText().extract(msg).getString("text");
        assertTrue(body.contains("Hello link <https://example.com/>"));
        assertFalse(body.contains("secret")||body.contains("tracker"));
    }
    @Test public void peekEnabled(){assertEquals("true",MailReader.config().getProperty("mail.imaps.peek"));}
}
