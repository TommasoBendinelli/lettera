'use strict';
// Forget legacy message snapshots while preserving the local draft.
if(!localStorage.getItem('direct-v1')){
  for(const k of Object.keys(localStorage))if(k.startsWith('headers.')||k==='recent')localStorage.removeItem(k);
  try{
    const d=JSON.parse(localStorage.getItem('draft'));
    if(d){d.from=({account3:'gmail',account5:'aruba'})[d.from]||d.from;d.reply=null;localStorage.setItem('draft',JSON.stringify(d))}
  }catch{}
  localStorage.setItem('direct-v1','1');
}
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const symbols={
  share:'<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
  tide:'<path d="M2 7c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2M2 12c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2M2 17c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2"/>',
  colors:'<circle cx="12" cy="12" r="9"/><path fill="currentColor" stroke="none" d="M12 3a9 9 0 0 1 0 18z"/>',
  smile:'<circle cx="12" cy="12" r="9.5"/><path d="M8 14c1.4 3 6.6 3 8 0"/><circle cx="8.5" cy="10" r=".5"/><circle cx="15.5" cy="10" r=".5"/>',
  importance:'<path stroke="none" fill="currentColor" d="M2 3h13l7 9-7 9H2l7-9z"/>',
  'mail-archive':'<path d="M3 7h18v13H3zM3 7l2-4h14l2 4M12 10v7m-3-3 3 3 3-3"/>',
  'mail-reply':'<path stroke-linecap="square" d="M9 5 3.5 10.5 9 16M4 10.5h10q6 0 6 6v2"/>',
  'mail-forward':'<path stroke-linecap="square" d="M15 5l5.5 5.5L15 16m5-5.5H10q-6 0-6 6v2"/>',
  'mail-trash':'<path d="M4 6h16M9 3h6M6.5 6v14h11V6M10 10v6m4-6v6"/>',
  'mail-star':'<path stroke-linejoin="miter" d="M12 3l2.6 6.2 6.6.5-5.1 4.5 1.6 6.4L12 17l-5.7 3.6 1.6-6.4-5.1-4.5 6.6-.5z"/>',
  'mail-arrow':'<path stroke-linecap="square" d="M20 12H4m7-7-7 7 7 7"/>'
};
const icon=n=>symbols[n]?'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">'+symbols[n]+'</svg>':icons[n]+'</svg>';
const btn=(act,i,label,extra='')=>'<button data-act="'+act+'" aria-label="'+esc(label)+'" title="'+esc(label)+'" '+extra+'>'+icon(i)+'</button>';
for(const el of $$('[data-icon]'))el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon));
const appName='Lettera';
const phoneLayout=matchMedia('(max-width:760px), (max-height:520px) and (pointer:coarse)');
const isMobile=()=>phoneLayout.matches;
const folders={inbox:['inbox','Inbox'],unread:['mail','Unread'],starred:['star','Starred'],sent:['send','Sent'],drafts:['file-text','Drafts'],archives:['archive','Archive'],spam:['mail-warning','Spam'],trash:['trash-2','Trash'],search:['search','Search results']};
// Set your two addresses here, in direct/accounts.go and in Direct.kt.
const accounts=[
  {id:'gmail',email:'your.name@gmail.com',unread:0},
  {id:'aruba',email:'you@example.org',unread:0}
];
let rows=[],account='',view='inbox',q='',limit=80,more=false,mode='',error='',stamp=0;

let current=null,opening=null,bodyReady=null,detail=null,reply=null,sequence=0,loading=false,working=false,toastTimer,dirty=false;
const selection=new Set(),waiting=new Map();
let serial=0,workBusy=false,cancelArchive=null;
const liveWork=new WeakSet();
function workItem(m){
  return m?.outlook&&m.folder==='inbox'&&
    (m.source==='reader')&&
    /^[a-f0-9]{32}$/.test(m.uid)&&/^[a-f0-9]{64}$/.test(m.revision);
}
const canWork=m=>workItem(m)&&liveWork.has(m);
const oneAtATime='Select Outlook messages one at a time.';
window.complete=(id,answer)=>{waiting.get(id)?.(answer);waiting.delete(id)};
async function api(p){
  p=JSON.parse(JSON.stringify(p));
  if(p.ref||p.refs)p.account=(p.ref||p.refs[0]).account;
  const mailbox=accounts.find(a=>a.id===p.account);
  if(!mailbox)throw Error('Choose a mail account.');
  if(!mailbox.outlook)return sendRequest(p);
  // Each Outlook account has one reading pane, so Back must fetch the list after a pending read.
  const result=(mailbox.pending||Promise.resolve()).then(()=>sendRequest(p));
  mailbox.pending=result.then(()=>{},()=>{});
  return result;
}
async function sendRequest(p){
  const res=window.AndroidMail?await new Promise(resolve=>{
    const id=++serial;waiting.set(id,resolve);AndroidMail.request(id,JSON.stringify(p));
  }):await window.webkit.messageHandlers.mail.postMessage(p);
  if(res.error)throw Error(res.error);
  return res.data;
}
const read=k=>{try{return JSON.parse(localStorage.getItem(k))}catch{return null}};
function store(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}}
const appearance=$('#appearance');
appearance.value=window.AndroidMail?.preferredTheme?.()||read('appearance')||'system';
const darkMode=matchMedia('(prefers-color-scheme:dark)');
window.applyAppearance=()=>{
  const dark=window.AndroidMail?.prefersDarkTheme?.()??(appearance.value==='dark'||(appearance.value==='system'&&darkMode.matches));
  const next=dark?'dark':'light',changed=document.documentElement.dataset.appearance!==next;
  document.documentElement.dataset.appearance=next;
  if(changed&&current&&detail?.layout)letter();
};
appearance.onchange=()=>{
  if(window.AndroidMail?.setThemePreference)AndroidMail.setThemePreference(appearance.value);
  else store('appearance',appearance.value);
  window.applyAppearance();
};
darkMode.addEventListener?.('change',window.applyAppearance);
window.applyAppearance();
function toast(message,label,run){
  if(!label)flushMove();
  const el=$('#toast');
  el.textContent=message;el.hidden=false;clearTimeout(toastTimer);
  if(label){
    const b=document.createElement('button');
    b.textContent=label;b.onclick=run;el.append(b);
  }
  toastTimer=setTimeout(()=>el.hidden=true,label?undoTime:3900);
}
function ask(title,message,label){
  const dialog=$('#alert');
  $('#alert h2').textContent=title;$('#explain').textContent=message;
  $('#cancel').hidden=!label;$('#accept').textContent=label||'OK';dialog.showModal();
  return new Promise(resolve=>{
    const finish=v=>{dialog.close();resolve(v)};
    $('#accept').onclick=()=>finish(true);$('#cancel').onclick=()=>finish(false);
    dialog.oncancel=e=>{e.preventDefault();finish(false)};
  });
}
const email=id=>accounts.find(a=>a.id===id)?.email||'';
function display(addr){
  return (addr||'').replace(/<[^>]+>/g,'').replace(/["\\]/g,'').trim()||(addr||'').replace(/[<>]/g,'').split('@')[0]||'Unknown';
}
const address=s=>(s||'').match(/<([^>]+)>/)?.[1]||s||'';
function name(a){
  const host=a.email.split('@')[1]||a.email;
  return ({'gmail.com':'Gmail'})[host]||host;
}
const onMac=id=>accounts.some(a=>a.id===id&&a.outlook);
function color(id){return 'c'+Math.max(0,accounts.findIndex(a=>a.id===id))%8}
function dot(id,letter=false){
  const a=accounts.find(a=>a.id===id);
  return '<span class="dot '+color(id)+'" title="'+esc(email(id))+'">'+(a&&letter?esc(name(a)[0]):'')+'</span>';
}
function avatar(sender,id,index=-1,selected=false){
  const tap=index<0?'':'" data-act="select" data-index="'+index;
  if(selected)return '<span class="avatar picked'+tap+'">'+icon('check')+'</span>';
  const n=Array.from(sender).reduce((n,c)=>(31*n+c.codePointAt(0))%997,0);
  return '<span class="avatar c'+n%8+tap+'">'+esc(Array.from(sender)[0])+dot(id)+'</span>';
}
const clock24=window.AndroidMail?.clock24?.();
const hourCycle=clock24===undefined?undefined:clock24?'h23':'h12';
function date(d){
  const t=new Date(d),now=new Date();
  return t.toDateString()===now.toDateString()?t.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hourCycle}):t.toLocaleDateString([],{month:'short',day:'numeric',...(t.getFullYear()!==now.getFullYear()?{year:'2-digit'}:{})});
}
const key=m=>[m.account,m.folder,m.validity||'',m.uid||m.id,m.date].join('|');
const count=n=>n>99?'99+':n;
const unreadCount=()=>accounts.filter(a=>!account||a.id===account).reduce((n,a)=>n+a.unread,0);
function side(){
  const n=unreadCount();
  const tabs=Object.keys(folders).filter(v=>v!=='search');
  $('#nav').innerHTML=tabs.map(v=>'<button title="'+folders[v][1]+'" class="'+(view===v?'active':'')+'" data-view="'+v+'">'+icon(folders[v][0])+folders[v][1]+(v==='inbox'&&n?'<b>'+n.toLocaleString()+'</b>':'')+'</button>').join('');
  for(const panel of [$('#switch'),$('#accounts')]){
    const full=panel.id==='switch';
    panel.innerHTML=(full?'<div class="caption">'+appName+'</div>':'')+[{id:'',email:'All inboxes'},...accounts].map(a=>
      '<button class="'+(a.id===account?'active':'')+'" data-account="'+esc(a.id)+'" title="'+esc(a.email)+'">'+(a.id?dot(a.id,true):icon('mails'))+'<span class="clip">'+esc(full||!a.id?a.email:name(a))+'</span>'+(a.id&&!a.connected?'<span class="connectTag">Connect</span>':full&&account===a.id?icon('check'):'')+'</button>').join('');
  }
  $('#switch').insertAdjacentHTML('beforeend','<button data-act="syncInfo">'+icon('settings-2')+'Manage accounts</button>');
  const selectedEmail=account && email(account);
  for(const el of $$('.profile')){
    if(selectedEmail)el.textContent=selectedEmail[0];
    else el.innerHTML=icon('mails');
    el.className='profile '+(el.closest('.search')?'phone ':'')+(selectedEmail?color(account):'');
    el.title=selectedEmail||'All inboxes';
    el.setAttribute('aria-label','Switch account, '+el.title);
  }
}
function toolbar(){
  const item=current||selection.size,picked=[...selection];
  let html='',below='';
  document.body.classList.toggle('selecting',!current&&selection.size>0);
  if(item){
    const phoneReader=current&&isMobile();
    const archiveIcon=phoneReader?'mail-archive':'archive',trashIcon=phoneReader?'mail-trash':'trash-2';
    html=btn('back',phoneReader?'mail-arrow':'arrow-left','Back')+(current?'':'<strong>'+selection.size+'<span class="desktop"> selected</span></strong>')+
      (phoneReader?'<span class="appMark"><img src="logo.svg" alt=""><span>'+appName+'</span></span>':'')+'<span class="spacer"></span>';
    const target=current||picked[0];
    if(target?.outlook){
      if(canWork(target)&&!workBusy&&(current||picked.length===1)){
        html+=btn('archive',archiveIcon,'Archive')+btn('trash',trashIcon,'Move to trash')+
          btn('read',target.read?'mail':'mail-open',target.read?'Mark unread':'Mark read');
      }
    }else if(current||!onMac(account)){
      const view=shownIn();
      if(!['trash','archives','spam'].includes(view))html+=btn('archive',archiveIcon,'Archive');
      if(['trash','archives','spam'].includes(view))html+=btn('restore','inbox',view==='spam'?'Not spam':'Move to inbox');
      if(view!=='trash')html+=btn('trash',trashIcon,'Move to trash');
      const unread=(current?[current]:picked).some(m=>!m.read);
      html+=btn('read',unread?'mail-open':'mail',unread?'Mark read':'Mark unread',unread?'':'class="unreadDot"');
      if(!current){
        html+=btn('menu','more-vertical','More options');
        const all=rows.filter(m=>!m.outlook).every(m=>selection.has(m));
        below='<button class="phone allRow" data-act="selectAll" aria-pressed="'+all+'">'+icon(all?'square-check':'square')+'Select all</button>';
      }
    }
    if(phoneReader){
      html+=btn('readerMenu','more-vertical','More options');
    }else if(current)html+=btn('prev','chevron-left','Newer',rows.indexOf(current)<=0?'disabled':'')+btn('next','chevron-right','Older',rows.indexOf(current)===rows.length-1?'disabled':'');
  }else{
    const unread=unreadCount();
    const title=view==='inbox'?(account?(accounts.find(a=>a.id===account)?name(accounts.find(a=>a.id===account)):'Inbox'):'All inboxes'):folders[view][1];
    html=(!onMac(account)&&rows.some(m=>!m.outlook)?btn('selectAll','square','Select visible mail','class="desktop"'):'')+btn('refresh','refresh-cw','Refresh','class="desktop"')+'<strong class="clip">'+esc(title)+'</strong>'+
      (view==='inbox'&&unread?'<b class="phone unreadCount" aria-label="'+unread+' unread">'+count(unread)+'</b>':'')+'<span class="spacer"></span>'+
      (rows.length?'<span class="small desktop">1–'+rows.length+(more?' of many':'')+'</span>':'')+
      (more?btn('more','chevron-right','Load more','class="desktop"'):'')+btn('refresh','refresh-cw','Refresh','class="phone"');
  }
  $('#toolbar').innerHTML='<div class="bar">'+html+'</div>'+below;
  $('#clear').hidden=!$('#query').value;
  const missing=accounts.filter(a=>!a.connected && (!account||a.id===account));
  $('#notice').textContent=error||(onMac(account)?'Outlook · '+name(accounts.find(a=>a.id===account))+' inbox':missing.length?'Connect '+missing.map(name).join(' · '):'');
  $('#notice').hidden=!!current||!$('#notice').textContent;
  $('#notice').dataset.act='syncInfo';
  editorButtons();
}
function editorButtons(){
  const work=onMac($('#from').value);
  $('#editor').classList.toggle('handoff',work);
  for(const b of $$('[data-act=send]')){
    b.title=work?'Continue in Outlook':'Send';
    b.setAttribute('aria-label',b.title);
    if(b.classList.contains('desktop'))b.textContent=b.title;
  }
  $('[data-act=draft]').lastChild.textContent=!work?'Save draft':'Save locally';
}
function mark(row,index){
  if(row.outlook)return '<span class="desktop checkSpace"></span>';
  return btn('star',isMobile()?'mail-star':'star',row.star?'Remove star':'Star', 'class="mark '+(row.star?'on':'')+'" data-index="'+index+'"');
}
function list(){
  mergeInboxUpdates();
  const el=$('#messages'),top=el.scrollTop;
  side();toolbar();
  el.innerHTML=rows.map((m,i)=>{
    const sender=['sent','drafts'].includes(view)?'To '+display(m.to?.[0]):display(m.from);
    const selected=selection.has(m);
    const preview=m.preview?.trim()||email(m.account);
    return '<div role="button" tabindex="0" class="row '+(m.read?'read ':'')+(selected?'selected':'')+'" aria-pressed="'+selected+'" data-index="'+i+'" data-act="open">'+
      (!m.outlook||canWork(m)?btn('select',selected?'square-check':'square','Select','class="select" data-index="'+i+'"'):'<span class="desktop checkSpace"></span>')+
      mark(m,i)+avatar(sender,m.account,i,selected)+'<span class="sender" title="'+esc(m.from)+'">'+esc(sender)+'</span>'+dot(m.account)+
      '<span class="middle"><span class="title">'+esc(m.subject||'(no subject)')+'</span><span class="preview">'+esc(preview)+'</span></span><time>'+esc(m.date?date(m.date):m.dateLabel||'')+'</time></div>';
  }).join('')+(more?'<div class="bottom"><button data-act="more">Load more</button></div>':'');
  if(!rows.length)el.innerHTML='<div class="empty">'+icon(loading?'mails':error?'cloud-off':folders[view][0])+'<h2>'+(loading?'Opening your mail…':error?'Mail unavailable':view==='search'?'No matching messages':'No messages here')+'</h2>'+(error?'<button class="primary" data-act="refresh">Try again</button>':'')+'</div>';
  el.scrollTop=top;
}
function cacheKey(){return 'headers.'+account+'.'+view}
function cache(){
  if(view==='search'||!rows.length&&error)return;
  const record={rows:rows.slice(0,80),more:more||rows.length>80,stamp,mode};
  if(!store(cacheKey(),record)){
    for(const k of Object.keys(localStorage))if(k.startsWith('headers.')&&k!=='headers..inbox')localStorage.removeItem(k);
    store(cacheKey(),record);
  }
}
function savedRows(k){
  return (read(k)?.rows||[]).filter(m=>accounts.some(a=>a.id===m.account&&!!a.outlook===!!m.outlook)&&visible(m,0));
}
function savedInbox(id,count){
  try{return JSON.parse(window.OfflineMail?.headers(id,count)||'[]').filter(m=>visible(m,0))}
  catch{return []}
}
function savedBody(m){
  try{return JSON.parse(window.OfflineMail?.body(JSON.stringify(m))||'null')}
  catch{return null}
}
function restore(){
  const c=view==='search'?null:read(cacheKey());
  if(c){rows=savedRows(cacheKey());more=c.more;stamp=c.stamp;mode='offline'}
  else{rows=[];more=false;stamp=0;mode=''}
  if(view==='inbox'){
    const offline=savedInbox(account,limit+1);
    if(offline.length){
      const all=new Map(offline.map(m=>[key(m),m]));
      for(const m of rows)all.set(key(m),m);
      rows=[...all.values()].sort((a,b)=>b.date-a.date).slice(0,limit);
      more=more||all.size>limit;
      mode='offline';
    }
  }
}
// The Mac checks Outlook independently of the full refresh. Never invalidate the
// reader's request or move a row under a pending selection to show an update.
const inboxReads=new Map(), inboxUpdates=new Map();
const workAccounts=accounts.filter(a=>a.outlook);
function validateList(a,data){
  if(!Array.isArray(data?.rows)||(data.account&&data.account!==a.id)||
     data.rows.some(m=>m.account!==a.id||!!m.outlook!==!!a.outlook||
       (a.outlook&&data.source&&m.source!==data.source)))
    throw Error('Unexpected mailbox. Refresh and try again.');
  return data;
}
function inboxError(filter){
  const failed=filter.filter(a=>a.problem);
  return failed.length?(account?failed[0].problem:failed.map(name).join(', ')+' offline · Manage accounts'):'';
}
function acceptList(a,data){
  if(a.outlook){
    a.via='reader';
    for(const m of data.rows)if(workItem(m)&&m.source===data.source)liveWork.add(m);
  }
  a.problem='';a.unread=data.unread||0;a.loaded=Date.now();
}
function outlookInbox(a){
  if(inboxReads.has(a.id))return inboxReads.get(a.id);
  const request=api({op:'list',account:a.id,view:'inbox',q:'',limit})
    .then(data=>validateList(a,data))
    .then(data=>{
      if(inboxReads.get(a.id)===request){
        a.checked=Date.now();
        store('checked.'+a.id,a.checked);
        const status=$('#lastCheck[data-source="'+a.id+'"]');
        if(status)status.textContent=lastCheck(a);
      }
      return data;
    }).finally(()=>{if(inboxReads.get(a.id)===request)inboxReads.delete(a.id)});
  inboxReads.set(a.id,request);
  return request;
}
function lastCheck(a){
  const at=a.checked||read('checked.'+a.id);
  return at?'Last successful inbox check · '+new Date(at).toLocaleString([],{
    month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle
  }):'Waiting for the first successful inbox check.';
}
function mergeInboxUpdates(){
  if(!inboxUpdates.size||current||loading||selection.size||workBusy||view!=='inbox')return;
  for(const [id,{a,data,problem}] of inboxUpdates){
    if(account&&account!==id)continue;
    inboxUpdates.delete(id);
    for(const m of rows)if(m.account===id)liveWork.delete(m);
    if(problem){a.problem=problem;continue}
    acceptList(a,data);
    const merged=rows.filter(m=>m.account!==id).concat(data.rows).sort((x,y)=>y.date-x.date);
    more=more||merged.length>limit;
    rows=merged.slice(0,limit);
    mode='live';
  }
  error=inboxError(accounts.filter(a=>!account||a.id===account));
  cache();
}
window.checkOutlook=async function(force=false){
  if(window.AndroidMail||workBusy)return;
  await Promise.all(workAccounts.map(async a=>{
    if(inboxReads.has(a.id)||Date.now()-(a.checked||0)<(force?2500:15000))return;
    const generation=a.generation;
    let update;
    try{update={a,data:await outlookInbox(a)}}
    catch(e){update={a,problem:e.message||'Connection unavailable.'}}
    if(generation!==a.generation||workBusy)return;
    inboxUpdates.set(a.id,update);
    if(view!=='inbox'||(account&&account!==a.id))return;
    if(!loading&&!current&&!selection.size)list();
  }));
};
async function refresh(reset=false){
  const seq=++sequence,started=Date.now();
  loading=true;error='';selection.clear();
  rows.forEach(m=>liveWork.delete(m));
  if(reset){restore();$('#messages').scrollTop=0}
  $('#progress').hidden=false;list();
  const filter=accounts.filter(a=>!account||a.id===account);
  const initial=rows.slice();
  const parts=new Map();
  const render=()=>{
    if(seq!==sequence)return;
    const merged=filter.flatMap(a=>parts.get(a.id)?.rows||initial.filter(m=>m.account===a.id));
    rows=merged.filter(m=>visible(m,started)).sort((a,b)=>b.date-a.date).slice(0,limit);
    // The rows are new objects. Keep what was picked while the mail was still loading.
    const picked=new Set([...selection].map(key));selection.clear();
    for(const m of rows)if(picked.has(key(m)))selection.add(m);
    more=limit<5000&&(merged.length>limit||[...parts.values()].some(v=>v.more));
    error=inboxError(filter);
    if(!current)list();
  };
  await Promise.all(filter.map(async a=>{
    try{
      if(!a.outlook){
        const status=await api({op:'status',account:a.id});
        if(seq!==sequence)return;
        a.connected=status.connected;
        if(!a.connected){
          a.problem='';a.unread=0;parts.set(a.id,{rows:[]});render();return;
        }
      }
      if(a.outlook&&!['inbox','search','unread','starred'].includes(view)){
        parts.set(a.id,{rows:[]});a.problem=account?name(a)+' folders are available in Outlook.':'';render();return;
      }
      const workInbox=a.outlook&&view==='inbox';
      if(workInbox)inboxUpdates.delete(a.id);
      const data=workInbox?await outlookInbox(a):validateList(a,await api({op:'list',account:a.id,view,q,limit}));
      if(seq!==sequence)return;
      acceptList(a,data);
      parts.set(a.id,data);mode='live';stamp=Date.now();
    }catch(e){
      if(seq!==sequence)return;
      a.problem=e.message||'Connection unavailable.';
      if(view==='inbox'){
        const saved=savedInbox(a.id,limit+1);
        const unique=new Map(saved.map(m=>[key(m),m]));
        for(const m of initial)if(m.account===a.id)unique.set(key(m),m);
        if(unique.size)parts.set(a.id,{rows:[...unique.values()],more:unique.size>limit});
      }else if(!initial.some(m=>m.account===a.id)&&['unread','starred','search'].includes(view)){
        const cached=savedInbox(a.id,5000);
        if(!cached.length)cached.push(...savedRows('headers..inbox'));
        parts.set(a.id,{rows:cached.filter(m=>m.account===a.id && (view!=='unread'||!m.read)&&(view!=='starred'||m.star)&&[m.from,m.subject,...(m.to||[])].join(' ').toLowerCase().includes(q.toLowerCase()))});
      }
    }
    render();
  }));
  if(seq!==sequence)return;
  loading=false;$('#progress').hidden=true;render();cache();
  if(view==='inbox')window.OfflineMail?.sync();
}
function dismiss(){
  document.body.classList.remove('drawer');$('#switch').hidden=$('#menu').hidden=true;$('#shade').hidden=true;$('#shade').classList.remove('clear');
}
// Opening a message marks it read, even when you leave before its body arrives.
// Returns true when the inbox refreshes by itself once Outlook has answered.
function markLeft(left){
  const m=left?.m;
  if(!m||m.read||moved.has(key(m)))return false;
  if(!m.outlook){change('read',[m],true).catch(()=>toast('Could not update read status.'));return false}
  showRead(m,true);
  if(left.sent)return false;
  markLeftWork(m,left.live);
  return true;
}
function showRead(m,value){
  if(m.read===value)return;
  m.read=value;tally(m,value?-1:1);cache();
  if(!current)list();
}
async function markLeftWork(m,live){
  try{
    const now=live?m:await inboxMatch(m);
    if(!now)throw Error();
    if(live||!now.read)await commitWork(m,'read');
  }catch{
    showRead(m,false);
    toast('Could not confirm read status in Outlook.');
  }
  if(!current&&!selection.size&&(!account||account===m.account))refresh();
}
function leave(){
  const left=opening;
  opening=null;
  cancelArchive?.();
  $('#readerActions').hidden=true;
  $('#readerActions').replaceChildren();
  current=null;detail=null;selection.clear();$('article').hidden=true;$('#messages').hidden=false;document.body.classList.remove('reader');list();
  return markLeft(left);
}
function navigate(v,a=account,query=''){
  dismiss();if(pendingMove){$('#toast').hidden=true;flushMove()}leave();view=v;account=a;q=query;limit=80;$('#query').value=q;$('#query').blur();refresh(true);
}
function textLinks(text){
  return String(text).split(/(https?:\/\/[^\s<>"']+)/gi).map((s,i)=>i%2?'<a href="'+esc(s)+'">'+esc(s)+'</a>':esc(s)).join('');
}
function picturePart(p,index){
  if(!/^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+=*$/.test(p.image||''))return '';
  const size=Number.isInteger(p.width)&&p.width>1?' width="'+Math.min(1600,p.width)+'"':'';
  // A picture used as a button opens its link, as in the original email.
  if(/^https?:\/\//i.test(p.href||''))return '<a class="mailPicture" rel="noreferrer" href="'+esc(p.href)+'" aria-label="'+esc(p.alt||'Open link')+'"><img'+size+' alt="'+esc(p.alt)+'" src="'+p.image+'"></a>';
  return '<button class="mailPicture" data-act="picture" data-index="'+index+'" aria-label="'+esc(p.alt||'Open image')+'"><img'+size+' alt="'+esc(p.alt)+'" src="'+p.image+'"></button>';
}
function messageContent(body,pending=false){
  if(!body)return 'Opening email…';
  const parts=body.parts||[];
  const banner=body.blockedImages?'<div class="imageNotice"><span>External images may tell the sender you opened this email.</span><button data-act="loadImages">Show images</button></div>':'';
  if(body.layout&&!simpleView&&window.renderMailLayout){
    const photos=parts.map((p,i)=>p.attachment?picturePart(p,i):'').join('');
    const names=(body.fileNames||[]).map(name=>esc(name)).join(', ');
    const files=names?'<div class="imageNotice">'+names+'<button data-act="original">View original and attachments</button></div>':'';
    return banner+'<div class="formattedMail" role="document" aria-label="Formatted email"></div>'+photos+files;
  }
  if(body.offlineText){
    const names=(body.fileNames||[]).map(name=>esc(name)).join(', ');
    const label=names?'View original and attachments':'View original';
    const original=body.originalAvailable?'<div class="imageNotice">'+(pending&&!body.layout?'Loading formatted email…':'<button data-act="original">'+label+'</button>')+'</div>':'';
    const raw=String(body.text||'');
    const text=body.originalAvailable?raw.replace(/[\s\u200b-\u200f\u2060\ufeff]{10,}/gu,'\n\n').trim():raw;
    // Keep long link destinations out of the reading flow. Only escaped HTTP(S) links are active.
    const content=text.split(/ <(https?:\/\/[^<>\s]+)>/gi).map((s,i)=>i%2?
      ' <a href="'+esc(s)+'" rel="noreferrer" aria-label="Open link">↗</a>':textLinks(s)).join('');
    return original+'<div class="mailText">'+(content||'(empty message)')+'</div>'+
      (names?'<div class="imageNotice">'+names+'</div>':'');
  }
  const output=parts.map((p,i)=>{
    if(p.image)return picturePart(p,i);
    if(p.alt)return '<span class="imageAlt">'+esc(p.alt)+'</span>';
    if(!p.text)return '';
    const start=p.gap?'\n\n':p.line?'\n':p.space?' ':'';
    let content=/^https?:\/\//i.test(p.href||'')?'<a rel="noreferrer" href="'+esc(p.href)+'">'+esc(p.text)+'</a>':textLinks(p.text);
    if(p.bold)content='<strong>'+content+'</strong>';
    if(p.italic)content='<em>'+content+'</em>';
    if(p.underline)content='<u>'+content+'</u>';
    if(p.strike)content='<s>'+content+'</s>';
    if(['xs','sm','lg'].includes(p.size))content='<span class="mail-'+p.size+'">'+content+'</span>';
    return start+content;
  }).join('').trim();
  const text=parts.some(p=>p.text)?'':textLinks(body.text||'');
  const first=parts.find(p=>p.text);
  const size=first&&['xs','sm','lg'].includes(first.size)&&parts.every(p=>!p.text||p.size===first.size)?' mail-'+first.size:'';
  return banner+'<div class="mailText'+size+'">'+(text+output||'(empty message)')+'</div>';
}
async function loadImages(){
  const m=current,button=$('[data-act=loadImages]'),request=sequence;
  if(!m||!detail?.blockedImages||!button||button.disabled)return;
  button.disabled=true;button.textContent='Loading…';
  try{
    const data=await api({op:'body',ref:m,loadImages:true});
    if(m!==current||request!==sequence)return;
    if(data.previewOnly||!data.parts?.some(p=>p.image))throw Error();
    detail=data;letter();
    if(data.blockedImages)toast('Some images could not be loaded.');
  }catch{
    if(m===current&&request===sequence)toast('Could not load images. Try again.');
  }finally{button.disabled=false;button.textContent='Show images'}
}
$('#picture').addEventListener('close',()=>{
  $('#picture img').removeAttribute('src');
  $('#picture').classList.remove('zoom');
});
function viewPicture(image){
  if(!image)return;
  $('#picture img').src=image.src;
  $('#picture img').alt=image.alt;
  $('#picture').showModal();
}
let simpleView=false,originalColors=false;
const darkApp=()=>document.documentElement.dataset.appearance==='dark';
function letter(pending=false){
  const m=current,body=detail;
  const preview=pending?'Loading full message…':'Outlook preview <button data-act="retryBody">Load full message</button>';
  toolbar();
  const mobile=isMobile(),disabled=body?'':'disabled';
  const labels=(body?.important?'<span class="importance" aria-label="Important">'+icon('importance')+'</span>':'')+
    ((body?.inInbox??(m.folder?.toLowerCase()==='inbox'))?'<span class="mailLabel">Inbox</span>':'');
  const to=m.to?.length?m.to:[email(m.account)];
  const shortTo=to.map(s=>address(s).toLowerCase()===email(m.account).toLowerCase()?'me':display(s)).join(', '); 
  const time='<time>'+esc(m.date?date(m.date):m.dateLabel||'')+'</time>';
  const details='<details><summary class="clip">to '+esc(mobile?shortTo:to.join(', '))+(mobile?icon('chevron-down'):'')+'</summary>'+
    '<div class="addresses">From '+esc(m.from)+'<br>To '+esc(to.join(', '))+(body?.cc?.length?'<br>Cc '+esc(body.cc.join(', ')):'')+'<br>'+esc(m.outlook?m.dateLabel:new Date(m.date).toLocaleString([],{hourCycle}))+'<br>'+esc(email(m.account))+'</div></details>';
  const smile=btn('emojiReply','smile','Reply with an emoji',disabled);
  const replies='<button data-act="reply">'+icon(mobile?'mail-reply':'reply')+'Reply</button><button data-act="forward">'+icon(mobile?'mail-forward':'forward')+'Forward</button>';
  const controls=mobile?'<div class="senderActions">'+smile+btn('reply','mail-reply','Reply',disabled)+btn('messageMenu','more-vertical','Message options')+'</div>':'';
  $('article').innerHTML='<div class="subjectLine"><h1>'+esc(m.subject||'(no subject)')+(mobile&&labels?' <span class="labels">'+labels+'</span>':'')+'</h1>'+mark(m,rows.indexOf(m))+'</div>'+
    '<div class="messageCard"><div class="who">'+avatar(display(m.from),m.account)+
    '<div class="senderInfo"><div class="senderLine"><b class="clip">'+esc(display(m.from))+'</b>'+(mobile?time:'')+'</div>'+details+'</div>'+(mobile?controls:time)+'</div>'+
    (body?.previewOnly?'<div class="previewNotice" role="status">'+preview+'</div>':'')+'<div class="letter">'+messageContent(body,pending)+'</div>'+
    '<div class="files">'+(body?.files||[]).map((f,i)=>'<button data-act="file" data-index="'+i+'">'+icon('download')+'<span class="clip">'+esc(f.name)+'</span></button>').join('')+'</div>'+
    (body&&!mobile?'<div class="reply">'+replies+'</div>':'')+'</div>';
  const host=$('.formattedMail');
  if(host){
    let rendered=false;
    try{rendered=window.renderMailLayout(host,body.layout,body.parts,viewPicture,darkApp()&&!originalColors)}catch{}
    if(!rendered){
      $('.letter').innerHTML=messageContent({...body,layout:null});
    }
  }
  const actions=$('#readerActions');
  actions.hidden=!mobile||!body;
  actions.innerHTML=mobile&&body?replies+smile:'';
}
phoneLayout.addEventListener?.('change',()=>{if(current)letter();else list()});
function remember(m,d){
  const old=read('recent')||[];
  const parts=d.parts?.filter(p=>p.text);
  const data={...d,parts:parts&&JSON.stringify(parts).length<=65000?parts:undefined,text:d.text.slice(0,45000)};
  // Keep the layout, never picture bytes. Re-fetch embedded pictures on the next open.
  if(d.parts?.some(p=>p.image))data.needsPictures=true;
  if(d.layout&&JSON.stringify(data).length>330000)delete data.layout;
  try{window.OfflineMail?.save(JSON.stringify(m),JSON.stringify(data))}catch{}
  const recent=[{key:key(m),data},...old.filter(r=>r.key!==key(m))].slice(0,16);
  while(recent.length&&!store('recent',recent))recent.pop();
}
async function openMail(m,original=false){
  if(!m)return;
  const request=++sequence;loading=false;$('#progress').hidden=true;
  bodyReady=null;
  const live=canWork(m);
  liveWork.delete(m);
  const left=opening;
  opening=null;current=m;simpleView=originalColors=false;
  if(left?.m!==m)markLeft(left);
  const cached=savedBody(m);
  detail=cached||read('recent')?.find(r=>r.key===key(m))?.data||(m.outlook?{text:m.preview,previewOnly:true}:null);
  document.body.classList.add('reader');$('#messages').hidden=true;$('article').hidden=false;letter(true);$('article').scrollTop=0;
  try{
    // Older Android caches contain only flattened text. Display that immediately
    // while upgrading the opened message; don't re-download plain mail or saved layouts.
    const complete=cached?.layout?!cached.needsPictures&&!cached.fileNames?.length:cached?.offlineText&&!cached.originalAvailable;
    if(!original&&complete&&!m.outlook){
      if(!m.read&&!document.hidden)await change('read',[m],true).catch(()=>toast('Could not update read status.'));
      return;
    }
    if(!m.outlook||workItem(m))opening={m,live};
    const data=await(bodyReady=api({op:'body',ref:m}));
    if(current!==m||sequence!==request)return;
    opening=null;
    if(data.previewOnly&&detail&&!detail.previewOnly){
      toast('Showing saved full message');
      return;
    }
    detail=data;
    if(!data.previewOnly)remember(m,data);
    letter();
    if(workItem(m)){
      await syncOpenedWork(m,data,request,live);
      return;
    }
    if(!m.read&&!m.outlook)await change('read',[m],true).catch(()=>toast('Could not update read status.'));
  }catch(e){
    if(current!==m||sequence!==request)return;
    opening=null;
    if(detail?.previewOnly)letter();
    else if(detail){letter();toast('Showing saved copy')}
    else $('.letter').textContent=e.message;
  }
}
// An email opened from a link in another app (Tide), by Gmail's own number. It may be in any folder.
let linked=null;
const shownIn=()=>current&&current===linked?.m?linked.view:view;
window.openLinkedMail=async id=>{
  dismiss();
  for(const dialog of $$('dialog[open]'))if(dialog.id!=='alert')dialog.close();
  if(!$('#editor').hidden)closeEditor();
  const request=linked={};
  toast('Opening the email…');
  try{
    const {row,view}=await api({op:'find',account:'gmail',link:id});
    if(linked!==request)return;
    accounts.find(a=>a.id==='gmail').connected=true;
    $('#toast').hidden=true;
    linked={m:rows.find(m=>key(m)===key(row))||row,view};
    await openMail(linked.m);
  }catch(e){
    if(linked!==request)return;
    $('#toast').hidden=true;
    if(await ask('Could not open this email',e.message,'Open in Gmail')){
      const url='https://mail.google.com/mail/u/?authuser='+encodeURIComponent(email('gmail'))+'#all/'+id;
      if(window.AndroidMail)AndroidMail.openInGmail(url);
      else await window.webkit.messageHandlers.mail.postMessage({op:'openInGmail',account:'gmail',url});
    }
  }
};
const inInbox=()=>['inbox','unread'].includes(view);
function tally(m,by){
  const a=accounts.find(a=>a.id===m.account);
  if(a&&inInbox())a.unread=Math.max(0,a.unread+by);
}
// Messages of one folder change in a single request.
function batches(list){
  const parts=new Map();
  for(const m of list){
    const k=[m.account,m.folder,m.validity].join('|');
    if(!parts.has(k))parts.set(k,[]);
    parts.get(k).push(m);
  }
  return [...parts.values()];
}
const refs=part=>part.map(({account,folder,uid,validity})=>({account,folder,uid,validity}));
async function change(op,targets,value){
  if(targets.some(m=>m.outlook)){toast('Use Outlook to change flags on this mailbox.');return}
  const changed=targets.filter(m=>!!m[op]!==value),busy=loading;
  const set=(part,v)=>{
    for(const m of part){m[op]=v;if(op==='read')tally(m,v?-1:1)}
    cache();
    if(!current)list();else if(part.includes(current))letter();
  };
  set(changed,value);
  let failed;
  await Promise.all(batches(changed).map(part=>api({op,refs:refs(part),value}).catch(e=>{failed=e;set(part,!value)})));
  if(failed)throw failed;
  // A list requested before the change finished may still carry the old flags.
  if((busy||loading)&&!current&&!selection.size)refresh();
}
// Moves wait for the Undo bar to close, so Undo never has to look for a message on the server.
const undoTime=5000,moves={archive:'archived',trash:'moved to trash',restore:'moved to inbox',spam:'reported as spam'};
const moved=new Map();
let pendingMove=null;
const visible=(m,since)=>!moved.has(key(m))||moved.get(key(m))<since;
function moveMail(op,targets){
  flushMove();
  const job=pendingMove={op,targets,view,account};
  for(const m of targets){moved.set(key(m),Infinity);if(!m.read)tally(m,-1)}
  rows=rows.filter(m=>visible(m,0));
  cache();leave();
  toast(targets.length+' '+moves[op],'Undo',()=>undoMove(job));
  job.timer=setTimeout(()=>{if(pendingMove===job)flushMove()},undoTime);
}
function undoMove(job){
  if(pendingMove!==job)return;
  clearTimeout(job.timer);pendingMove=null;$('#toast').hidden=true;
  for(const m of job.targets){moved.delete(key(m));if(!m.read)tally(m,1)}
  const known=new Set(rows.map(key));
  rows=rows.concat(job.targets.filter(m=>!known.has(key(m)))).sort((a,b)=>b.date-a.date);
  cache();if(!current)list();
}
async function flushMove(){
  const job=pendingMove;
  if(!job)return;
  clearTimeout(job.timer);pendingMove=null;
  let failed;
  await Promise.all(batches(job.targets).map(async part=>{
    try{await api({op:job.op,refs:refs(part)});for(const m of part){moved.set(key(m),Date.now());window.OfflineMail?.forget(JSON.stringify(m))}}
    catch(e){failed=e;for(const m of part)moved.delete(key(m))}
  }));
  if(failed){toast(failed.message);if(!current&&!selection.size)refresh()}
}
const inputs=['from','to','cc','subject','body'];
const draft=()=>Object.fromEntries(inputs.map(n=>[n,$('#'+n).value]));
function saveLocal(){
  if(!dirty)return true;
  return store('draft',{...draft(),reply});
}
function closeEditor(){
  if(working)return;
  if(!saveLocal()){toast('Could not save the draft on this device.');return}
  $('#editor').hidden=true;
  if(dirty)toast($('#file').files.length?'Text saved locally. Reattach your file before sending.':'Draft saved on this device.');
}
const replySubject=m=>'Re: '+(m.subject||'').replace(/^re:\s*/i,'');
async function edit(action){
  dismiss();
  if(!accounts.length)return toast('Connect to your Mac to load accounts first.');
  const local=read('draft');
  if(local&&action!=='compose'){
    if(!await ask('Resume draft?','Finish or discard your saved draft before starting a reply.','Resume'))return;
    action='compose';
  }
  // Outlook's list has no addresses, and a preview is not the whole message to quote.
  const m=current;
  if(m&&bodyReady&&(!detail||detail.previewOnly||(m.outlook&&!detail.replyTo))){
    toast('Loading the full message…');
    let timer;
    await Promise.race([bodyReady.catch(()=>{}),new Promise(done=>{timer=setTimeout(done,20000)})]);
    clearTimeout(timer);
    if(current!==m||!$('#editor').hidden)return;
    $('#toast').hidden=true;
  }
  reply=null;dirty=false;
  const form={from:current?.account||account||accounts.find(a=>a.connected&&!a.outlook)?.id||'gmail'};
  if(action==='compose'&&local){
    Object.assign(form,local);
    // Complete a reply that was started before the sender's address was known.
    if(!form.to&&m?.outlook&&form.from===m.account&&detail?.replyTo&&form.subject===replySubject(m)){form.to=detail.replyTo;dirty=true}
  }
  if(action!=='compose'){
    const isReply=action==='reply';
    if(isReply&&!current.outlook)reply=current;
    form.to=isReply?address(detail.replyTo||current.from):'';
    if(current.outlook&&!form.to.includes('@')){form.to='';if(isReply)toast('Outlook did not show the sender’s address. Enter it yourself.');}
    form.subject=isReply?replySubject(current):'Fwd: '+(current.subject||'').replace(/^fwd:\s*/i,'');
    form.body='\n\nOn '+new Date(current.date).toLocaleString()+', '+current.from+' wrote:\n'+detail.text.split('\n').map(s=>'> '+s).join('\n');
  }
  reply=form.reply||reply;
  $('#from').innerHTML=accounts.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.email)+'</option>').join('');
  for(const name of inputs)$('#'+name).value=form[name]||'';
  $('#from').disabled=!!reply;editorButtons();
  $('#file').value='';$('#fileName').hidden=true;
  $('#editor').hidden=false;
  const field=$(form.to?'#body':'#to');field.focus();if(field===$('#body'))field.setSelectionRange(0,0);
}
async function send(op){
  if(working)return;
  const d=draft(),file=$('#file').files[0];
  if(onMac(d.from)){
    dirty=true;if(!saveLocal())return toast('Could not save the draft.');
    if(op==='draft'){closeEditor();return}
    if(file)return toast('Remove the file and attach it in Outlook.');
    if(!await ask('Continue in Outlook on Mac?',appName+' will open this draft in Outlook on your Mac. Select '+email(d.from)+' as the sender and check the recipients before sending.','Continue'))return;
    await api({op:'outlookDraft',account:d.from,to:d.to,cc:d.cc,subject:d.subject,body:d.body});
    return toast('Draft opened in Outlook on your Mac.');
  }
  if(!accounts.find(a=>a.id===d.from)?.connected){
    dirty=true;saveLocal();showSettings(d.from);return;
  }
  if(!email(d.from))return toast('Choose an account.');
  if(op==='send'&&(!d.to||!$('#to').validity.valid||!$('#cc').validity.valid))return toast('Enter valid email addresses separated by commas.');
  if(file?.size>12*1024*1024)return toast('Attachments can be up to 12 MB.');
  if(op==='send'&&!await ask('Send this email?',email(d.from)+' → '+d.to+(d.cc?'\nCc '+d.cc:'')+'\n\n'+(d.subject||'(no subject)')+(file?'\n'+file.name:''),'Send'))return;
  working=true;
  $('#editor').inert=true;
  try{
    let attachment;
    if(file){
      const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(Error('Cannot read this file.'));r.readAsDataURL(file)});
      attachment={name:file.name,type:file.type,data};
    }
    const receipt=await api({op,...d,account:d.from,email:email(d.from),reply,attachment});
    dirty=false;localStorage.removeItem('draft');$('#editor').hidden=true;
    toast(receipt?.warning||(op==='send'?'Message sent':'Draft saved'));
  }catch(e){
    dirty=true;saveLocal();await ask(op==='send'?'Send unconfirmed':'Draft kept on this device',e.message+(op==='send'?' Check Sent before retrying.':''));
  }finally{working=false;$('#editor').inert=false}
}
function back(){
  if($('#quick').open){$('#quick').close();return true}
  if($('#picture').open){$('#picture').close();return true}
  if($('#settings').open&&!$('#alert').open){$('#settings').close();return true}
  if($('#alert').open){$('#cancel').click();return true}
  if(!$('#editor').hidden){closeEditor();return true}
  if(!$('#shade').hidden){dismiss();return true}
  if(current&&current===linked?.m){
    // On the phone, Back returns to the app whose link opened this email.
    leave();refresh();return !window.AndroidMail;
  }
  if(current||selection.size){const work=current?.outlook,marking=leave();if(work&&!marking)refresh();return true}
  if(view!=='inbox'||account){navigate('inbox','');return true}
  return false;
}
window.goBack=back;
// Delay the Outlook command itself so Undo cannot restore the wrong message.
function archiveDelay(){
  return new Promise(resolve=>{
    const bar=$('#workUndo');
    bar.hidden=false;
    const finish=ok=>{
      clearTimeout(timer);bar.hidden=true;cancelArchive=null;resolve(ok);
    };
    const timer=setTimeout(()=>finish(!document.hidden),undoTime);
    cancelArchive=bar.querySelector('button').onclick=()=>finish(false);
  });
}
function updateWorkRows(m,operation){
  const update=items=>items.filter(r=>{
    if(r.account!==m.account||r.source!==m.source||r.uid!==m.uid||r.revision!==m.revision)return true;
    if(operation==='archive'||operation==='trash')return false;
    r.read=operation==='read';
    return true;
  });
  rows=update(rows);
  for(const k of Object.keys(localStorage)){
    if(!k.startsWith('headers.'))continue;
    const record=read(k);
    if(!Array.isArray(record?.rows))continue;
    record.rows=update(record.rows).filter(r=>!k.endsWith('.unread')||!r.read);
    store(k,record);
  }
}
async function commitWork(m,operation){
  const ref={account:m.account,source:m.source,folder:m.folder,uid:m.uid,revision:m.revision};
  const mailbox=accounts.find(a=>a.id===m.account);
  mailbox.generation=(mailbox.generation||0)+1;
  inboxReads.delete(m.account);
  inboxUpdates.delete(m.account);
  liveWork.delete(m);
  const result=await api({op:'outlookAction',operation,ref,confirmed:operation==='trash'});
  if(result?.verified!==true||result.operation!==operation||
      ['account','source','uid','revision'].some(k=>result[k]!==ref[k]))throw Error();
  if(operation==='read'&&!m.read)tally(m,-1);
  if(operation==='unread'&&m.read)tally(m,1);
  if(operation==='trash'||operation==='archive')window.OfflineMail?.forget(JSON.stringify(m));
  updateWorkRows(m,operation);
}
// The one inbox row that is still exactly this message.
async function inboxMatch(m){
  const inbox=await api({op:'list',account:m.account,view:'inbox'});
  const matches=inbox.rows.filter(r=>workItem(r)&&r.account===m.account&&r.source===m.source&&r.uid===m.uid&&r.revision===m.revision);
  return inbox.source===m.source&&matches.length===1?matches[0]:null;
}
async function syncOpenedWork(m,data,request,live){
  const active=()=>current===m&&sequence===request;
  const full=data.account===m.account&&data.source===m.source&&!data.previewOnly&&
    (data.text?.trim()||data.parts?.some(p=>p.image||p.text?.trim()));
  // A cached row needs a fresh, identical single-message reference before it can be changed.
  if(!live||!full||m.read){
    if(full)opening={m,live:false};
    const now=await inboxMatch(m);
    if(!active())return;
    opening=null;
    if(!now)return;
    m.read=now.read;
  }
  if(full&&m.read===false&&!document.hidden){
    const sent=opening={m,sent:true};
    try{
      await commitWork(m,'read');
      if(!current&&!loading)list();
      else side();
    }catch{
      showRead(m,false);
      if(active()||!current)toast('Could not confirm read status in Outlook.');
    }finally{if(opening===sent)opening=null}
  }
  if(active()){liveWork.add(m);toolbar()}
}
async function changeWork(m,act){
  if(workBusy||!canWork(m))return;
  const operation=act==='read'&&m.read?'unread':act;
  const stillSelected=()=>current===m||(!current&&selection.size===1&&selection.has(m));
  workBusy=true;toolbar();
  let attempted=false;
  try{
    if(operation==='trash'&&!await ask('Move to Deleted Items?',
        email(m.account)+' · '+display(m.from)+' — '+(m.subject||'(no subject)'),'Move to trash'))return;
    if(operation==='archive'&&!await archiveDelay())return;
    if(!stillSelected()||!canWork(m))return;
    attempted=true;
    toast('Updating Outlook…');
    await commitWork(m,operation);
    toast(({archive:'Archived',trash:'Moved to Deleted Items',read:'Marked read',unread:'Marked unread'})[operation]);
  }catch{
    toast('Change unconfirmed. Check Outlook before trying again.');
  }finally{
    workBusy=false;
    if(attempted&&stillSelected()){leave();refresh()}
    else toolbar();
  }
}
// Plain text for other apps: who wrote what and when, never the pictures.
function shareText(m,body){
  const text=String(body.text||'').replace(/\r/g,'').replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f]/g,'')
    .replace(/[^\S\n]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  return ['Subject: '+(m.subject||'(no subject)'),'From: '+m.from,'Date: '+(m.date?new Date(m.date).toLocaleString([],{hourCycle}):m.dateLabel||'')].join('\n')+'\n\n'+text;
}
function share(tide){
  if(!current||!detail||detail.previewOnly)return;
  if(!AndroidMail.share(current.subject||'',shareText(current,detail),tide))toast(tide?'Install or update Tide to share there.':'Could not open sharing.');
}
function readerMenu(messageOnly){
  const index=rows.indexOf(current);
  const choice=(act,symbol,label,disabled=false)=>'<button role="menuitem" data-act="'+act+'" '+(disabled?'disabled':'')+'>'+icon(symbol)+label+'</button>';
  $('#menu').innerHTML=(messageOnly?
    choice('reply','reply','Reply',!detail)+choice('forward','forward','Forward',!detail)+
    choice('details','mail-open','Show details'):
    choice('prev','chevron-left','Newer',index<=0)+choice('next','chevron-right','Older',index<0||index===rows.length-1)+
     choice('retryBody','refresh-cw','Reload message'))+
    (detail?.layout?choice('toggleLayout','file-text',simpleView?'Show formatted email':'Show simple view'):'')+
     (detail?.layout&&!simpleView&&darkApp()?choice('toggleColors','colors',originalColors?'Show dark colours':'Show original colours'):'')+
    (window.AndroidMail?.share?choice('share','share','Share',!detail||detail.previewOnly)+choice('shareTide','tide','Share in Tide',!detail||detail.previewOnly):'')+
    (!current.outlook&&!['trash','spam'].includes(shownIn())?choice('spam','mail-warning','Report spam'):'');
  $('#menu').hidden=$('#shade').hidden=false;
  $('#shade').classList.add('clear');
}
function emojiPanel(){
  if(!current||!detail)return;
  const box=$('#quickContent');
  box.replaceChildren();
  for(const glyph of ['👍','❤️','😊','🎉','🙏','👏']){
    const button=document.createElement('button');
    button.textContent=glyph;
    button.onclick=async()=>{
      $('#quick').close();
      if(read('draft')){toast('Finish your saved draft before replying.');return}
      await edit('reply');
      if(!$('#editor').hidden){
        $('#body').setRangeText(glyph,0,0,'end');
        $('#body').dispatchEvent(new Event('input',{bubbles:true}));
      }
    };
    box.append(button);
  }
  $('#quick').showModal();
}
async function action(act,i){
  if(!$('#menu').hidden)dismiss();
  if(['read','starAll','archive','trash','restore','spam','menu','selectAll'].includes(act)){
    const targets=current?[current]:[...selection];
    if(targets.some(m=>m.outlook)){
      if(targets.length===1&&['read','trash','archive'].includes(act))return changeWork(targets[0],act);
      return toast(oneAtATime);
    }
    if(!targets.length&&act!=='selectAll')return;
  }
  switch(act){
    case 'readerMenu':case 'messageMenu':return readerMenu(act==='messageMenu');
    case 'emojiReply':return emojiPanel();
    case 'closeQuick':$('#quick').close();break;
    case 'details':{
      const meta=$('.who details');
      meta.open=true;meta.scrollIntoView({block:'nearest'});break;
    }
    case 'drawer':
      if(!isMobile()){document.body.classList.toggle('collapsed');return}
      document.body.classList.add('drawer');$('#shade').hidden=false;break;
    case 'profile':$('#shade').hidden=false;$('#switch').hidden=false;break;
    case 'dismiss':dismiss();break;
    case 'syncInfo':dismiss();showSettings(account);break;
    case 'closeSettings':$('#settings').close();break;
    case 'refresh':refresh();break;
    case 'more':limit+=80;refresh();break;
    case 'clear':navigate('inbox');break;
    case 'search':if($('#query').value.trim())navigate('search',account,$('#query').value.trim());else $('#query').focus();break;
    case 'open':if(selection.size)return action('select',i);return openMail(rows[i]);
    case 'original':return openMail(current,true);
    case 'loadImages':return loadImages();
    case 'picture':return viewPicture($('.mailPicture[data-index="'+i+'"] img'));
    case 'toggleLayout':simpleView=!simpleView;letter();break;
    case 'toggleColors':originalColors=!originalColors;letter();break;
    case 'share':case 'shareTide':share(act==='shareTide');break;
    case 'zoom':$('#picture').classList.toggle('zoom');break;
    case 'closePicture':$('#picture').close();break;
    case 'retryBody':return openMail(current,true);
    case 'next':return openMail(rows[rows.indexOf(current)+1]);
    case 'prev':return openMail(rows[rows.indexOf(current)-1]);
    case 'back':back();break;
    case 'selectAll':{
      const mine=rows.filter(m=>!m.outlook),all=mine.every(m=>selection.has(m));
      for(const m of mine)if(all)selection.delete(m);else selection.add(m);
      list();
      if(!all&&mine.length<rows.length)toast('Outlook messages were skipped. Select them individually.');
      break;
    }
    case 'select':{
      const m=rows[i];
      if(!m||workBusy)return;
      if(selection.has(m))selection.delete(m);
      else{
        if(m.outlook&&!canWork(m))return toast('Refresh or use Outlook for this message or conversation.');
        if(selection.size&&(m.outlook||[...selection].some(r=>r.outlook)))return toast(oneAtATime);
        selection.add(m);
      }
      list();break;
    }
    case 'star':{
      const m=rows[i]||current;await change('star',[m],!m.star);
      if(view==='starred'&&!current&&!m.star)refresh();break;
    }
    case 'menu':{
      const star=[...selection].some(m=>!m.star);
      $('#menu').innerHTML='<button role="menuitem" data-act="starAll">'+icon('star')+(star?'Add star':'Remove star')+'</button>'+
        (['spam','trash'].includes(view)?'':'<button role="menuitem" data-act="spam">'+icon('mail-warning')+'Report spam</button>');
      $('#menu').hidden=$('#shade').hidden=false;$('#shade').classList.add('clear');break;
    }
    case 'read':case 'starAll':{
      const op=act==='read'?'read':'star',targets=current?[current]:[...selection];
      const value=targets.some(m=>!m[op]);
      dismiss();leave();
      try{await change(op,targets,value)}finally{if(['unread','starred'].includes(view)&&!selection.size&&!current)refresh()}
      break;
    }
    case 'trash':case 'archive':case 'restore':case 'spam':dismiss();moveMail(act,current?[current]:[...selection]);break;
    case 'file':await api({op:'file',ref:current,part:detail.files[i].partName});toast('Attachment saved to Downloads.');break;
    case 'compose':case 'reply':case 'forward':return edit(act);
    case 'closeEditor':closeEditor();break;
    case 'discard':if(await ask('Discard this draft?','The local draft will be removed.','Discard')){dirty=false;localStorage.removeItem('draft');closeEditor()}break;
    case 'attach':$('#file').click();break;
    case 'removeFile':$('#file').value='';$('#fileName').hidden=true;break;
    case 'send':case 'draft':return send(act);
  }
}
// Hold a message to select it, as in Gmail.
let hold=null,held=false;
const endHold=()=>{clearTimeout(hold?.timer);hold=null};
document.addEventListener('pointerdown',()=>{held=false;endHold()},true);
$('#messages').addEventListener('pointerdown',e=>{
  const row=e.target.closest('.row');
  if(!row||e.pointerType==='mouse'||!e.isPrimary)return;
  const id=key(rows[row.dataset.index]);
  const fire=()=>{
    endHold();held=true;
    const i=rows.findIndex(m=>key(m)===id);
    if(i<0)return;
    window.AndroidMail?.buzz?.();
    action('select',i);
  };
  hold={x:e.clientX,y:e.clientY,fire,timer:setTimeout(fire,430)};
});
document.addEventListener('pointermove',e=>{if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>10)endHold()});
for(const type of ['pointerup','pointercancel'])document.addEventListener(type,()=>{endHold();if(held)setTimeout(()=>held=false,80)});
// Android may report its own long press first.
$('#messages').addEventListener('contextmenu',e=>{
  if(!hold&&!held||!e.target.closest('.row'))return;
  e.preventDefault();hold?.fire();
});
// Lifting the finger after a hold must not also open the message.
document.addEventListener('click',e=>{if(held){held=false;e.stopPropagation();e.preventDefault()}},true);
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act],[data-view],[data-account]');
  if(!el)return;
  if(el.dataset.view)return navigate(el.dataset.view);
  if(el.dataset.account!=null){
    const a=accounts.find(a=>a.id===el.dataset.account);
    if(a&&!a.connected){dismiss();showSettings(a.id);return}
    return navigate('inbox',el.dataset.account);
  }
  action(el.dataset.act,Number(el.dataset.index)).catch(e=>toast(e.message));
});
$('#file').onchange=()=>{
  const f=$('#file').files[0];$('#fileName').hidden=!f;$('#fileName').textContent=f?f.name+'  ×':'';
};
$('#from').onchange=editorButtons;
$('#editor').oninput=()=>{dirty=true;saveLocal()};
$('#query').oninput=()=>{$('#clear').hidden=!$('#query').value};
document.addEventListener('keydown',e=>{
  if($('#alert').open||$('#settings').open)return;
  if(e.key==='Escape'){back();return}
  if(e.target===$('#query')&&e.key==='Enter')action('search');
  if(e.target.matches('input,textarea,select'))return;
  if(e.key==='Enter'&&e.target.matches('.row'))e.target.click();
  if(e.key==='/'||e.key==='f'&&e.metaKey){e.preventDefault();$('#query').focus()}
  if(e.key==='c'&&!e.metaKey&&!e.ctrlKey&&$('#editor').hidden)edit('compose');
});
let startY=0;
$('#messages').addEventListener('touchstart',e=>{startY=$('#messages').scrollTop===0?e.touches[0].clientY:-1},{passive:true});
$('#messages').addEventListener('touchend',e=>{if(startY>=0&&e.changedTouches[0].clientY-startY>85&&!loading&&!selection.size)refresh()},{passive:true});
function auto(){if(!document.hidden&&!$('#settings').open&&!current&&!loading&&!selection.size&&$('#editor').hidden&&Date.now()-stamp>55000)refresh()}
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelArchive?.();if(pendingMove)$('#toast').hidden=true;flushMove()}auto()});
setInterval(auto,60000);
refresh(true);

let authSession=0;
function showSettings(id){
  const dlg=$('#settings');
  if(!dlg.open)dlg.showModal();
  $('#sources').innerHTML=accounts.map(a=>'<button class="source" data-source="'+a.id+'">'+dot(a.id,true)+'<span class="sourceDesc"><b>'+esc(name(a))+'</b><small>'+esc(a.email)+'</small></span><span class="state">'+(a.problem?'Check':a.outlook?(a.via||'Outlook'):a.connected?'Direct':'Connect')+'</span>'+icon('chevron-right')+'</button>').join('');
  $('#signStatus').textContent='';
  $('#signin').innerHTML='';
  if(id)chooseSource(id);
}
function chooseSource(id){
  const a=accounts.find(a=>a.id===id);
  const session=++authSession;
  $('#signStatus').textContent=a.problem||'';
  const root=$('#signin');
  for(const b of $$('.source'))b.classList.toggle('chosen',b.dataset.source===id);
  if(a.outlook){
    const route='Keep the Outlook inbox open.';
    root.innerHTML='<p id="lastCheck" data-source="'+a.id+'">'+esc(lastCheck(a))+'</p><p>'+route+' Opening a message may mark it read. Finish drafts in Outlook on your Mac.</p><div class="choices">'+'<button class="primary" id="syncWork">Refresh</button></div>';
    $('#syncWork').onclick=()=>{$('#settings').close();navigate('inbox',id)};return;
  }
  const saved=window.OfflineMail?.count?.(a.id);
  const offline=saved?'<p>'+esc(saved)+' recent inbox emails saved for offline reading · Last 30 days</p>':'';
  const googleNote='Choose '+esc(a.email)+' and review the Gmail permission. '+appName+' connects directly on this '+(window.AndroidMail?'phone.':'Mac.');
  const info=id==='gmail'?'<p>'+googleNote+'</p><button id="google" class="primary">Sign in with Google</button><p>Or create a separate <a href="https://myaccount.google.com/apppasswords">Google app password</a> for this device.</p>':'<p>Use your Aruba mailbox password. '+appName+' connects directly to imaps.aruba.it and smtps.aruba.it.</p>';
  root.innerHTML=offline+info+'<div class="choices">'+(a.connected?'<button id="forget">Disconnect</button>':'')+'<button id="connect" class="primary">'+(id==='gmail'?'Use app password':a.connected?'Reconnect':'Connect')+'</button></div>';
  if(id==='gmail')$('#google').onclick=async()=>{
    $('#google').disabled=$('#connect').disabled=true;
    $('#signStatus').textContent='Waiting for Google…';
    try{
      if(window.AndroidMail)await api({op:'androidGoogle',account:id});
      else{
        await api({op:'google',account:id});
        $('#signStatus').textContent='Continue in your browser, then return to '+appName+'.';
        for(;;){
          await new Promise(r=>setTimeout(r,1500));
          if(session!==authSession)return;
          const v=await api({op:'googlePoll',account:id});
          if(v.connected)break;
        }
      }
      a.connected=true;a.problem='';window.OfflineMail?.sync();$('#settings').close();toast('Gmail connected');refresh(true);
    }catch(e){if(session===authSession){chooseSource(id);$('#signStatus').textContent=e.message||'Sign-in cancelled.'}}
  };
  if(a.connected)$('#forget').onclick=async()=>{
    if(!await ask('Disconnect '+name(a)+'?', 'This removes credentials and cached mail from this device. Your server mail is unchanged.', 'Disconnect'))return;
    try{
      await api({op:'disconnect',account:id});
      window.OfflineMail?.clear(id);
      for(const k of Object.keys(localStorage))if(k.startsWith('headers.')||k==='recent')localStorage.removeItem(k);
      a.connected=false;a.problem='';a.unread=0;
      rows=rows.filter(m=>m.account!==id);leave();showSettings();refresh(true);
    }catch(e){$('#signStatus').textContent=e.message}
  };
  $('#connect').onclick=async()=>{
    const button=$('#connect');button.disabled=true;
    $('#signStatus').textContent='Checking connection…';
    try{
      await api({op:'connect',account:id});
      a.connected=true;a.problem='';window.OfflineMail?.sync();$('#settings').close();
      toast(name(a)+' connected');refresh(true);
    }catch(e){if(session===authSession){chooseSource(id);$('#signStatus').textContent=e.message||'Sign-in could not be completed.'}}
    finally{button.disabled=false}
  };
}
$('#sources').onclick=e=>{const button=e.target.closest('[data-source]');if(button)chooseSource(button.dataset.source)};
$('#settings').onclose=()=>{authSession++};

window.openRequestedMail=()=>{const id=window.AndroidMail?.takeMail?.();if(id)window.openLinkedMail(id)};
window.openRequestedMail();
