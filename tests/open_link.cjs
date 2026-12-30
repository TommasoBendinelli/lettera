// An email opened from a link in another app: found by Gmail's number, in any folder, and Back returns to that app on the phone.
const fs=require('node:fs'),assert=require('node:assert/strict')
const {JSDOM}=require('../.build/node_modules/jsdom')
const tick=()=>new Promise(r=>setTimeout(r,15))
async function test(phone){
  const dom=new JSDOM(fs.readFileSync('ui/index.html','utf8'),{url:'https://fixture.invalid/',runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window,$=s=>w.document.querySelector(s),calls=[]
  w.matchMedia=()=>({matches:phone})
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))}
  const row=(uid,folder,extra)=>({account:'gmail',folder,validity:7,uid,id:uid,from:'Sender '+uid,to:['me@site.test'],subject:'Mail '+uid,date:1000-uid,read:false,star:false,...extra})
  const inbox=[row(1,'INBOX'),row(2,'INBOX')]
  const links={'1a25f0ffd827b450':{row:row(2,'INBOX'),view:'inbox'},'1a25f0ffd827b451':{row:row(90,'[Gmail]/All Mail',{read:true}),view:'archives'}}
  let browsed=''
  let wanted=phone?'1a25f0ffd827b450':null
  async function receive(p){
    if(p.op==='openInGmail'){browsed=p.url;return {data:true}}
    if(p.op==='status')return {data:{connected:p.account==='gmail'}}
    if(p.account!=='gmail')return {data:{rows:[],unread:0}}
    calls.push(p)
    if(p.op==='list')return {data:{rows:inbox.map(m=>({...m})),unread:2}}
    if(p.op==='find')return links[p.link]?{data:links[p.link]}:{error:'This email is no longer in Gmail.'}
    if(p.op==='body')return {data:{text:'Body',parts:[],files:[]}}
    return {data:true}
  }
  if(phone)w.AndroidMail={request:async(id,p)=>w.complete(id,await receive(JSON.parse(p))),openInGmail:url=>{browsed=url},takeMail:()=>{const id=wanted;wanted=null;return id}}
  else w.webkit={messageHandlers:{mail:{postMessage:receive}}}
  w.eval(fs.readFileSync('ui/icons.js','utf8')+'\n'+fs.readFileSync('ui/mail.js','utf8')+'\nwindow.test={action}')
  try{
    if(!phone){await tick();w.openLinkedMail('1a25f0ffd827b450')}  // the phone app starts with the link
    await tick();await tick()
    assert.equal($('article h1').firstChild.textContent.trim(),'Mail 2')
    assert.deepEqual(calls.filter(p=>p.op==='read').map(p=>p.refs[0].uid),[2],'opening marks it read')
    assert.equal($('#toolbar .appMark')?.textContent.trim(),phone?'Lettera':undefined)
    assert.ok($('#toolbar [data-act=archive]'),'an inbox email can be archived')
    assert.equal(w.goBack(),!phone,'on the phone, Back leaves for the app with the link')
    await tick()
    assert.ok($('article').hidden);assert.equal(w.document.querySelectorAll('.row').length,2)
    // An archived email: no second Archive, and its star works although it is not in the list.
    w.openLinkedMail('1a25f0ffd827b451');await tick()
    assert.equal($('article h1').firstChild.textContent.trim(),'Mail 90')
    assert.ok(!$('#toolbar [data-act=archive]')&&$('#toolbar [data-act=restore]'))
    await w.test.action('star',-1);await tick()
    assert.equal(calls.at(-1).op,'star');assert.equal(calls.at(-1).refs[0].uid,90)
    w.goBack();await tick()
    await w.test.action('open',0);await tick()
    assert.equal(w.goBack(),true,'an email opened from the list goes back to the list')
    await tick()
    // Not found: offer Gmail.
    w.openLinkedMail('1a25f0ffd827b459');await tick()
    assert.ok($('#alert').open);assert.equal($('#accept').textContent,'Open in Gmail')
    assert.match($('#explain').textContent,/no longer in Gmail/)
    $('#accept').click();await tick()
    assert.match(browsed,/^https:\/\/mail\.google\.com\/mail\/u\/\?authuser=your\.name%40gmail\.com#all\/1a25f0ffd827b459$/)
    console.log((phone?'Phone':'Mac')+' open from link passed')
  }finally{w.close()}
}
test(false).then(()=>test(true)).catch(e=>{console.error(e);process.exit(1)})
