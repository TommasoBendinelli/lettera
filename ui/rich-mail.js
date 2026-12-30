'use strict';
// The mail WebView has native account access. Never insert an email as HTML.
// Build only inert elements, inside an isolated, paint-contained shadow tree.
window.renderMailLayout=(()=>{
  const words=s=>new Set(s.trim().split(/\s+/));
  const tags=words(`body div p span a img br hr wbr center font table thead tbody tfoot tr td th caption col colgroup
    section header footer article main figure figcaption address h1 h2 h3 h4 h5 h6 blockquote pre code sub sup
    b strong em i u s strike del small ul ol li dl dt dd`);
  const attrs=words(`class id dir lang align valign bgcolor color width height cellspacing cellpadding border
    colspan rowspan face size alt title`);
  // CSSOM expands shorthands, so e.g. background keeps its color without its URL.
  const properties=words(`color background-color display visibility opacity box-sizing
    font-family font-weight font-style font-size line-height letter-spacing word-spacing
    text-align text-transform text-decoration-line text-decoration-color text-decoration-style
    vertical-align white-space overflow-wrap word-break direction
    width max-width min-width height max-height min-height overflow-x overflow-y
    table-layout border-spacing border-collapse caption-side list-style-type
    margin-left margin-right margin-top margin-bottom padding-left padding-right padding-top padding-bottom
    border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius
    flex-direction flex-wrap flex-grow flex-shrink flex-basis justify-content align-items column-gap row-gap`);
  for(const side of ['left','right','top','bottom']){
    for(const kind of ['width','style','color'])properties.add('border-'+side+'-'+kind);
  }
  function copyStyle(from,to){
    for(let i=0;i<from.length;i++){
      const prop=from[i];
      if(!properties.has(prop))continue;
      const value=from.getPropertyValue(prop);
      if(value.length>512||/url\(|var\(|attr\(|image-set\(|[\\{}]/i.test(value))continue;
      to.setProperty(prop,value,from.getPropertyPriority(prop));
    }
  }
  function stylesheet(css){
    const sheet=new CSSStyleSheet();
    sheet.replaceSync(`
      body{margin:0;display:flow-root;color:#202124;font:16px/1.45 Arial,sans-serif;
        overflow-wrap:anywhere;white-space:normal;color-scheme:light}
      :where(body:not([bgcolor])){background:white}
      img{max-width:100%!important;height:auto!important;cursor:pointer}
      table,div,body,section,center,pre{max-width:100%;box-sizing:border-box}
      pre{white-space:pre-wrap} a{color:#185abc}
    `);
    // Parse in a detached sheet. Never adopt the original sheet, imports, fonts,
    // pseudo-elements or selectors capable of matching the surrounding app.
    const parsed=new CSSStyleSheet();
    let remaining=1200;
    function copyRules(rules,target){
      for(const rule of rules){
        if(--remaining<0)return;
        try{
          if(rule.type===CSSRule.MEDIA_RULE&&target===sheet){
            const query=rule.conditionText;
            if(query.length>240||!/^[a-z0-9\s.():,%_-]+$/i.test(query))continue;
            const i=sheet.insertRule('@media '+query+'{}',sheet.cssRules.length);
            copyRules(rule.cssRules,sheet.cssRules[i]);
          }else if(rule.type===CSSRule.STYLE_RULE){
            const s=rule.selectorText;
            if(s.length>320||!/^[\w\s.#*,>+~-]+$/.test(s))continue;
            const i=target.insertRule(s+'{}',target.cssRules.length);
            copyStyle(rule.style,target.cssRules[i].style);
          }
        }catch{/* Ignore unsupported rules in older WebViews. */}
      }
    }
    for(const text of css||[]){
      if(remaining<=0)break;
      parsed.replaceSync(text);
      copyRules(parsed.cssRules,sheet);
    }
    return sheet;
  }
  // Templates fix their width with attributes, classes or inline styles, so measure the result.
  // Tables that genuinely need more room keep scrolling sideways.
  function fit(host,shadow){
    for(let pass=0;pass<5;pass++){
      const available=host.clientWidth;
      if(!available||host.scrollWidth<=available+1)return;
      const left=host.getBoundingClientRect().left-host.scrollLeft;
      const wide=[];
      for(const el of shadow.querySelectorAll('*')){
        if(el.localName==='img')continue;
        const box=el.getBoundingClientRect(),over=box.width>available+1;
        // Only touch narrower boxes once the oversized ones around them have shrunk.
        if(over||(pass>1&&box.right-left>available+1))wide.push({el,over,nowrap:getComputedStyle(el).whiteSpace==='nowrap'});
      }
      if(!wide.length)return;
      for(const {el,over,nowrap} of wide){
        const cell=el.localName==='td'||el.localName==='th';
        el.style.setProperty('min-width','0','important');
        el.style.setProperty('max-width','100%','important');
        el.style.setProperty('width',over&&!cell?'100%':'auto','important');
        if(nowrap)el.style.setProperty('white-space','normal','important');
      }
    }
  }
  const parse=s=>{
    const n=s.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/);
    return n&&[+n[1],+n[2],+n[3],n[4]===undefined?1:+n[4]];
  };
  const css=c=>'rgba('+c.slice(0,3).map(Math.round).join(',')+','+c[3]+')';
  const over=(top,under)=>[0,1,2].map(i=>top[i]*top[3]+under[i]*(1-top[3])).concat(1);
  const luminance=c=>[.2126,.7152,.0722].reduce((sum,k,i)=>{
    const v=c[i]/255;return sum+k*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  },0);
  const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const lightness=c=>(Math.max(c[0],c[1],c[2])+Math.min(c[0],c[1],c[2]))/510;
  const chroma=c=>(Math.max(c[0],c[1],c[2])-Math.min(c[0],c[1],c[2]))/255;
  // Same hue at another lightness. The cap stops pale tints turning into vivid dark colors.
  function relight(c,l,cap=1){
    const high=Math.max(c[0],c[1],c[2]),low=Math.min(c[0],c[1],c[2]),mid=(high+low)/2,range=high-low;
    const room=1-Math.abs(2*lightness(c)-1);
    const saturation=range&&room>0?Math.min(cap,range/255/room):0;
    const next=saturation*(1-Math.abs(2*l-1))*255;
    return [0,1,2].map(i=>Math.min(255,Math.max(0,l*255+(range?(c[i]-mid)/range*next:0)))).concat(c[3]);
  }
  // Pale surfaces become dark. Brand colors and surfaces that are already dark stay.
  const darkSurface=c=>lightness(c)>.55&&chroma(c)<.35?relight(c,.07+(1-lightness(c))*.9,.35):c;
  function readable(c,surface){
    if(contrast(over(c,surface),surface)>=4.5)return c;
    let l=lightness(c);
    if(chroma(c)<.2)l=Math.max(l,.93-l*.5);
    for(;l<=1;l+=.03){
      const next=relight(c,l);
      if(contrast(over(next,surface),surface)>=4.5)return next;
    }
    return luminance(surface)>.18?[0,0,0,1]:[255,255,255,1];
  }
  const sides=['top','right','bottom','left'];
  function darken(shadow){
    const page=[255,255,255,1],seen=new Map(),writes=[];
    // Read every original color before changing any, because children inherit them.
    for(const el of shadow.querySelectorAll('*')){
      const style=getComputedStyle(el),up=seen.get(el.parentElement)||{was:page,now:darkSurface(page),changed:false};
      const paint=parse(style.backgroundColor)||[0,0,0,0],color=parse(style.color);
      const next=paint[3]?darkSurface(paint):paint;
      const was=over(paint,up.was),now=over(next,up.now);
      const text=color&&css(was)!==css(now)?readable(color,now):color;
      const changed=!!color&&text!==color;
      seen.set(el,{was,now,changed});
      const set={};
      if(next!==paint)set['background-color']=css(next);
      if(text&&(changed||up.changed))set.color=css(text);
      for(const side of sides){
        if(!parseFloat(style.getPropertyValue('border-'+side+'-width')))continue;
        const line=parse(style.getPropertyValue('border-'+side+'-color'));
        if(!line||!line[3])continue;
        const seenLine=over(line,up.was);
        let edge=line;
        if(contrast(seenLine,was)<1.05)edge=now;
        else if(contrast(seenLine,up.was)<1.05)edge=up.now;
        else if(chroma(line)<.35)edge=relight(line,.2+(1-lightness(line))*.25,.35);
        set['border-'+side+'-color']=css(edge);
      }
      writes.push([el,set]);
    }
    for(const [el,set] of writes)for(const prop in set)el.style.setProperty(prop,set[prop],'important');
  }
  return function render(host,layout,parts,viewPicture,dark=false){
    if(!host||!layout?.nodes?.length||layout.nodes.length>16000||!window.CSSStyleSheet?.prototype.replaceSync)return false;
    const shadow=host.attachShadow({mode:'open'});
    const scratch=document.createElement('span').style;
    const nodes=[];
    shadow.adoptedStyleSheets=[stylesheet(layout.css)];
    for(const item of layout.nodes){
      const parent=item.parent===-1?shadow:nodes[item.parent];
      if(!parent)return false;
      if(!item.tag){
        parent.append(document.createTextNode(item.text||''));
        nodes.push(null);continue;
      }
      if(!tags.has(item.tag))return false;
      const el=document.createElement(item.tag),a=item.attrs||{};
      nodes.push(el);
      if(item.tag==='img'){
        const src=parts?.[item.picture-1]?.image;
        if(!/^data:image\/(?:jpeg|png|gif);base64,[A-Za-z0-9+/]+=*$/.test(src||'')){
          if(a.alt?.trim())parent.append(document.createTextNode(a.alt.trim()));
          continue;
        }
        el.src=src;
        if(!parent.closest?.('a[href]')){
          el.tabIndex=0;
          el.setAttribute('role','button');
          el.onclick=()=>viewPicture(el);
          el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();viewPicture(el)}};
        }
      }
      if(item.tag==='a'&&/^https?:\/\//i.test(a.href||'')){
        el.href=a.href;
        el.rel='noopener noreferrer';
        el.referrerPolicy='no-referrer';
      }
      for(const key of Object.keys(a))if(attrs.has(key))el.setAttribute(key,a[key]);
      if(a.style){
        scratch.cssText=a.style;
        copyStyle(scratch,el.style);
      }
      parent.append(el);
    }
    if(dark)darken(shadow);
    fit(host,shadow);
    // Rotating the phone can make a message that fitted too wide.
    let width=host.clientWidth;
    if(window.ResizeObserver)new ResizeObserver(()=>{
      if(host.clientWidth===width)return;
      width=host.clientWidth;fit(host,shadow);
    }).observe(host);
    return !!(shadow.textContent.trim()||shadow.querySelector('img'));
  };
})();
