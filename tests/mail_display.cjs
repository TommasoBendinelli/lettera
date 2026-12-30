// Formatted mail must fit the phone and follow dark mode. Needs CHROMIUM=<browser path>.
const assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os')
const {chromium}=require(process.env.PLAYWRIGHT_CORE||path.join(os.homedir(),'Library/Application Support/Tide Web/work/node_modules/playwright-core'))
const root=path.resolve(__dirname,'..')
const long='A sentence that is long enough to wrap on a narrow phone and must never be cut off at the right edge of the message.'
// Nested [tag, attrs, ...children] to the flat list the mail engine sends.
function flat(tree,parent=-1,out=[]){
  if(typeof tree==='string'){out.push({parent,text:tree});return out}
  const [tag,attrs,...children]=tree,at=out.push({parent,tag,attrs})-1
  for(const child of children)flat(child,at,out)
  return out
}
const table=(attrs,...cells)=>['table',attrs,['tbody',{},['tr',{},...cells]]]
const page=(...inside)=>flat(['body',{},table({width:'100%'},['td',{},...inside])])
const widths={
  'inline width':{nodes:page(table({style:'width:600px'},['td',{},long]))},
  'width attribute':{nodes:page(table({width:'600'},['td',{},long]))},
  'class on a table':{css:['.c{width:600px}'],nodes:page(table({class:'c'},['td',{},long]))},
  'class on a div':{css:['.c{width:600px}'],nodes:page(['div',{class:'c'},long])},
  'minimum width class':{css:['.c{min-width:600px!important}'],nodes:page(['div',{class:'c'},long])},
  'padded nested tables':{nodes:page(table({width:'640',cellpadding:'20'},['td',{},table({width:'600',cellpadding:'20'},['td',{},table({width:'320'},['td',{},long])])]))},
  'no wrapping':{nodes:page(['p',{style:'white-space:nowrap'},long])},
}
const notice={css:['.frame{width:600px;background:#ffffff}.head{background:#ebedf0}'],nodes:page(table({class:'frame'},['td',{},
  ['h1',{id:'title',class:'head',style:'color:#222222'},'Weekend trading: what you need to know'],
  ['p',{id:'text',style:'color:#333333'},long],
  ['p',{id:'gray',style:'color:#666666'},'Fine print'],
  ['p',{},['a',{id:'link',href:'https://example.org/'},'A link']],
  ['p',{},['a',{id:'brand',href:'https://example.org/',style:'background-color:#ffd500;color:#000000;padding:8px'},'Yellow button']],
  ['p',{},['a',{id:'navy',href:'https://example.org/',style:'background-color:#0b3d91;color:#ffffff;padding:8px'},'Blue button']],
  ['div',{id:'dark',style:'background:#111111;color:#eeeeee'},'Already dark'],
  ['table',{id:'grid',border:'1',width:'560',style:'border-collapse:collapse'},['tbody',{},
    ['tr',{},['th',{id:'cell',style:'background:#d3d3d3'},'Session'],['th',{style:'background:#d3d3d3'},'Hours (ET)']],
    ['tr',{},['td',{},'Regular'],['td',{},'Mon - Fri, 9:30 am - 4:00 pm']]]],
]))}
async function test(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM})
  try{
    const tab=await browser.newPage({viewport:{width:360,height:780},colorScheme:'dark',deviceScaleFactor:2})
    const errors=[];tab.on('pageerror',e=>errors.push(e.message))
    await tab.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin==='https://reader.test'&&/^\/[a-z.-]+$/.test(url.pathname))return route.fulfill({path:path.join(root,'ui',url.pathname)})
      errors.push(url.hostname);return route.abort()
    })
    await tab.addInitScript(()=>{
      const item={account:'gmail',folder:'INBOX',uid:1,validity:1,read:true,subject:'Notice',from:'Sender',date:1000}
      window.AndroidMail={request(id,raw){
        const p=JSON.parse(raw)
        queueMicrotask(()=>complete(id,{data:p.op==='body'?{text:'Text',parts:[],files:[],layout:window.layout}:
          {rows:p.account==='gmail'?[item]:[],connected:p.account==='gmail'}}))
      }}
    })
    await tab.goto('https://reader.test/index.html')
    const open=async layout=>{
      await tab.evaluate(l=>{goBack();localStorage.removeItem('recent');window.layout=l},layout)
      await tab.locator('.row').first().click();await tab.locator('.formattedMail').waitFor({timeout:4000})
    }
    const host=tab.locator('.formattedMail')
    const spare=()=>host.evaluate(el=>el.scrollWidth-el.clientWidth)
    for(const [name,layout] of Object.entries(widths)){await open(layout);assert.ok(await spare()<=1,name+' is cut off')}
    // Landscape first, then portrait.
    await tab.setViewportSize({width:740,height:360});await open(widths['width attribute'])
    await tab.setViewportSize({width:360,height:780});await tab.waitForTimeout(100)
    assert.ok(await spare()<=1,'cut off after rotating')

    await open(notice);assert.ok(await spare()<=1)
    const look=()=>host.evaluate(el=>{
      const rgb=s=>s.match(/[\d.]+/g).map(Number)
      const lum=c=>[.2126,.7152,.0722].reduce((n,k,i)=>{const v=c[i]/255;return n+k*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)},0)
      const result={}
      for(const item of el.shadowRoot.querySelectorAll('[id]')){
        let node=item,back;
        while(node){const c=rgb(getComputedStyle(node).backgroundColor);if(c[3]!==0){back=c;break}node=node.parentElement}
        const color=rgb(getComputedStyle(item).color),a=lum(color),b=lum(back)
        result[item.id]={back:back.slice(0,3).join(),color:color.slice(0,3).join(),light:b,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),line:rgb(getComputedStyle(item).borderTopColor)[0]}
      }
      return result
    })
    const dark=await look()
    for(const [id,v] of Object.entries(dark))assert.ok(v.contrast>=4.5,id+' is hard to read: '+JSON.stringify(v))
    for(const id of ['title','text','gray','link','cell'])assert.ok(dark[id].light<.06,id+' stays pale: '+dark[id].back)
    assert.notEqual(dark.title.back,dark.text.back)
    assert.deepEqual([dark.brand.back,dark.brand.color],['255,213,0','0,0,0'])
    assert.deepEqual([dark.navy.back,dark.navy.color],['11,61,145','255,255,255'])
    assert.deepEqual([dark.dark.back,dark.dark.color],['17,17,17','238,238,238'])
    assert.ok(dark.cell.line>=60,'table lines vanish')
    if(process.env.SHOTS)await tab.screenshot({path:path.join(process.env.SHOTS,'dark.png')})
    // The menu switches one message back to the colors it was sent with.
    const menu=async()=>{await tab.evaluate(()=>action('readerMenu'));return tab.locator('#menu [data-act=toggleColors]')}
    let item=await menu();assert.equal(await item.textContent(),'Show original colours');await item.click()
    const sent=await look()
    assert.equal(sent.text.back,'255,255,255');assert.equal(sent.text.color,'51,51,51');assert.ok(await spare()<=1)
    if(process.env.SHOTS)await tab.screenshot({path:path.join(process.env.SHOTS,'original.png')})
    item=await menu();assert.equal(await item.textContent(),'Show dark colours');await item.click()
    assert.deepEqual(await look(),dark)
    // A light app shows mail as sent and has nothing to switch. Changing theme updates the open message.
    await tab.emulateMedia({colorScheme:'light'});await tab.waitForTimeout(50)
    assert.equal((await look()).text.back,'255,255,255')
    assert.equal(await (await menu()).count(),0);await tab.evaluate(()=>goBack())
    await tab.emulateMedia({colorScheme:'dark'});await tab.waitForTimeout(50)
    assert.deepEqual(await look(),dark)
    assert.deepEqual(errors,[])
    console.log('Fixed widths, rotation, dark colors and original colors passed')
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
