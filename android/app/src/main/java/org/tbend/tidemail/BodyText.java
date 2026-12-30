package org.tbend.tidemail;

import org.json.*;
import org.jsoup.Jsoup;
import org.jsoup.nodes.*;
import java.io.*;
import java.util.*;
import javax.mail.*;
import javax.mail.internet.*;

final class BodyText {
    private static final int MAX = 1024 * 1024;
    private int parts, remaining = MAX;
    private final List<Part> texts = new ArrayList<>();
    private final Map<Part,Part> fallback=new IdentityHashMap<>();
    private final JSONArray files = new JSONArray();
    private boolean rich;
    private String html;
    private void inspect(Part p, int depth) throws Exception {
        if (++parts > 256 || depth > 15) throw new IOException("Too many parts");
        String name = p.getFileName();
        if (Part.ATTACHMENT.equalsIgnoreCase(p.getDisposition()) || (name != null && !name.isEmpty())) {
            files.put(name == null ? "Attachment" : MimeUtility.decodeText(name));
            return;
        }
        if (p.isMimeType("multipart/*")) {
            Multipart children = (Multipart)p.getContent();
            int first = texts.size();
            for (int i=0; i<children.getCount(); i++) inspect(children.getBodyPart(i),depth+1);
            if (p.isMimeType("multipart/alternative") && texts.size()>first+1) {
                List<Part> alternatives = texts.subList(first,texts.size());
                Part best = alternatives.get(alternatives.size()-1);
                for (Part part : alternatives) if (part.isMimeType("text/html")) best = part;
                for (Part part:alternatives) if(part!=best && part.isMimeType("text/plain"))fallback.put(best,part);
                alternatives.clear();
                texts.add(best);
            }
        } else if (p.isMimeType("text/plain") || p.isMimeType("text/html")) {
            texts.add(p);
        } else rich = true;
    }

    // Work only with decoded text. Never load remote resources or send HTML into the WebView.
    private static void flatten(Node node, StringBuilder out, int depth) throws IOException {
        if (depth>150 || out.length()>MAX) throw new IOException("Oversized HTML");
        if (node instanceof TextNode) { out.append(((TextNode)node).getWholeText()); return; }
        if (!(node instanceof Element)) return;
        Element el = (Element)node;
        String tag = el.normalName();
        if (el.isBlock() || tag.equals("br")) out.append('\n');
        if (tag.equals("img") && el.hasAttr("alt")) out.append(el.attr("alt"));
        int start=out.length();
        for (Node child:el.childNodes()) flatten(child,out,depth+1);
        if (tag.equals("a")) {
            String href=el.attr("href").trim();
            if ((href.startsWith("https://")||href.startsWith("http://")) && !out.substring(start).trim().equals(href))
                out.append(" <").append(href).append(">");
        }
        if (el.isBlock()) out.append('\n');
        else if (tag.equals("td")||tag.equals("th")) out.append(' ');
    }
    private String decode(Part p) throws Exception {
        if (p.getSize()>MAX*2) throw new IOException("Oversized text");
        ByteArrayOutputStream data=new ByteArrayOutputStream();
        try(InputStream in=p.getInputStream()) {
            byte[] buf=new byte[8192];
            int n;
            while ((n=in.read(buf))!=-1) {
                remaining-=n;
                if(remaining<0) throw new IOException("Oversized text");
                data.write(buf,0,n);
            }
        }
        String charset=new ContentType(p.getContentType()).getParameter("charset");
        String text=data.toString(charset==null?"UTF-8":MimeUtility.javaCharset(charset));
        if (!p.isMimeType("text/html")) return text;
        rich=true;
        if(texts.size()==1 && text.length()<=400000)html=text;
        Document doc=Jsoup.parse(text);
        doc.select("script,style,noscript,template,[hidden]").remove();
        StringBuilder out=new StringBuilder();
        flatten(doc.body(),out,0);
        return out.toString().replaceAll("[\\t \\x0B\\f\\r]+"," ").replaceAll(" *\\n( *\\n)+","\n\n").trim();
    }
    static String addresses(Address[] a) {
        if (a==null) return "";
        List<String> list=new ArrayList<>();
        for (Address v:a) if(v!=null) list.add(v instanceof InternetAddress ? ((InternetAddress)v).toUnicodeString() : v.toString());
        return String.join(", ",list);
    }
    JSONObject extract(Message m) throws Exception {
        return extract(m,null);
    }
    JSONObject extract(Message m,Direct direct) throws Exception {
        inspect(m,0);
        StringBuilder text=new StringBuilder();
        for (Part p:texts) {
            String value;
            try { value=decode(p); }
            catch(IOException ex) {
                html=null;
                if(!fallback.containsKey(p))throw ex;
                value=decode(fallback.get(p));
                rich=true;
            }
            text.append(value).append('\n');
        }
        if (text.length()>MAX) throw new IOException("Oversized message");
        JSONArray cc=new JSONArray();
        String copies=addresses(m.getRecipients(Message.RecipientType.CC));
        if(!copies.isEmpty())cc.put(copies);
        JSONObject body=new JSONObject().put("text",text.toString().trim()).put("offlineText",true)
            .put("cc",cc)
            .put("replyTo",addresses(m.getReplyTo())).put("originalAvailable",rich||files.length()>0||text.toString().trim().isEmpty())
            .put("fileNames",files);
        if(direct!=null && html!=null) {
            byte[] data=direct.offlineLayout(html.replace('\0','\uFFFD').getBytes(java.nio.charset.StandardCharsets.UTF_8));
            if(data!=null) {
                JSONObject formatted=new JSONObject(new String(data,java.nio.charset.StandardCharsets.UTF_8));
                body.put("layout",formatted.getJSONObject("layout"))
                    .put("blockedImages",formatted.optBoolean("blockedImages"))
                    .put("needsPictures",formatted.optBoolean("needsPictures"));
                if(body.toString().length()>450000) {
                    body.remove("layout");
                    body.remove("blockedImages");
                    body.remove("needsPictures");
                }
            }
        }
        return body;
    }
}
