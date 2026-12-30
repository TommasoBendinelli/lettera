const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {chromium}=require(process.env.PLAYWRIGHT_CORE||path.join(os.homedir(),'Library/Application Support/Tide Web/work/node_modules/playwright-core'));
const root=path.resolve(__dirname,'..');
async function test(){
  const file=path.join(root,'.build/newsletter.json');
  execFileSync('go',['test','-count=1','-run','^TestNewsletter$'],{
    cwd:path.join(root,'direct'),env:{...process.env,TIDE_TEST_NEWSLETTER:file}
  });
  const newsletter=JSON.parse(fs.readFileSync(file,'utf8'));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try{
    const page=await browser.newPage({viewport:{width:360,height:780},colorScheme:'dark'});
    const unexpected=[];
    page.on('pageerror',err=>unexpected.push(err.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin==='https://reader.test'&&/^\/[a-z.-]+$/.test(url.pathname))
        return route.fulfill({path:path.join(root,'ui',url.pathname)});
      unexpected.push(url.hostname);return route.abort();
    });
    await page.addInitScript(data=>{
      window.saved={offlineText:true,text:'Cached newsletter',originalAvailable:true};
      window.OfflineMail={body:()=>JSON.stringify(saved),save:(_,body)=>window.saved=JSON.parse(body),sync(){}};
      const item={account:'gmail',folder:'INBOX',uid:42,validity:1,read:true,subject:'Your annual recap',from:'Sample sender',date:Date.now()};
      window.fetches=0;
      window.AndroidMail={request(id,raw){
        const p=JSON.parse(raw);
        let response={data:{rows:p.account==='gmail'?[item]:[],connected:p.account==='gmail'}};
        if(p.op==='body'){
          window.fetches++;
          response=window.offline?{error:'Offline'}:{data};
        }
        queueMicrotask(()=>window.complete(id,response));
      }};
    },newsletter);
    await page.goto('https://reader.test/index.html');
    await page.locator('.row').first().click();
    const host=page.locator('.formattedMail');
    await host.waitFor({timeout:4000});
    const button=host.locator('a[href]');
    assert.equal(await button.textContent(),'Start playing');
    assert.equal(await button.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 213, 0)');
    assert.equal(await host.locator('h1').evaluate(el=>getComputedStyle(el).fontSize),'30px');
    assert.equal(await host.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    assert.equal(await host.locator('img').count(),1);
    assert.equal(await host.locator('[onclick],[onload],script,iframe,[data-act]').count(),0);
    assert.equal(await page.locator('.who').isVisible(),true);
    assert.equal(await page.evaluate(()=>JSON.stringify(saved).includes('base64,')),false);
    await page.screenshot({path:path.join(root,'.build/newsletter.png')});
    await host.locator('img').click();
    assert(await page.locator('#picture').isVisible());
    await page.evaluate(()=>goBack());
    await page.evaluate(()=>action('toggleLayout'));
    assert(await page.locator('.mailText').isVisible());
    await page.evaluate(()=>action('toggleLayout'));
    await page.evaluate(()=>{goBack();window.offline=true});
    await page.locator('.row').first().click();
    await host.waitFor({timeout:3000});
    assert.equal(await button.textContent(),'Start playing');
    const fetches=await page.evaluate(()=>{
      goBack();
      window.saved={...saved,offlineText:true,originalAvailable:true,needsPictures:false,fileNames:[]};
      return window.fetches;
    });
    await page.locator('.row').first().click();
    await host.waitFor({timeout:3000});
    assert.equal(await button.textContent(),'Start playing');
    assert.equal(await page.evaluate(()=>window.fetches),fetches);
    assert(await page.locator('[data-act=loadImages]').isVisible());
    await page.evaluate(()=>{goBack();window.saved={offlineText:true,text:'Cached newsletter',originalAvailable:true}});
    await page.locator('.row').first().click();
    await page.locator('[data-act=original]').waitFor({timeout:3000});
    assert.equal(await page.locator('.mailText').textContent(),'Cached newsletter');
    assert.deepEqual(unexpected,[]);
    console.log('Newsletter layout, isolated CSS, pictures, simple view and offline fallback passed');
  }finally{await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1});
