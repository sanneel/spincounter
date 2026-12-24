import en from './seo/en.mjs';
import ka from './seo/ka.mjs';
import ru from './seo/ru.mjs';
import {CHECK} from './seo/parts.mjs';

export const SITE='https://spincounter.pro';
const LANGS={en,ka,ru}, LOCALE={en:'en_US',ka:'ka_GE',ru:'ru_RU'};
const PATHS={home:'',duel:'/cs2-1v1',packs:'/skin-packs',faceit:'/guides/faceit-levels-cs2'};
// Places inside the home page. In English that is the lobby, where they are questions in the FAQ.
const SPOTS={bracket:'about-bracket',team:'about-5v5',fair:'check'};
const ART={home:['agents/darryl_royale',397,700],duel:['agents/ava',395,700],packs:['packs/dragon-s',312,528],faceit:['agents/sas_g',485,700]};
const MODES={bracket:ART.home,duel:ART.duel,team:['agents/ksk',395,700]};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const ld=data=>'<script type="application/ld+json">'+JSON.stringify(data).replace(/</g,'\\u003c')+'</script>';
const tone=r=>'r-'+r.toLowerCase().replace(/\W+/g,'-');
const pathOf=(lang,key)=>(lang==='en'?'':'/'+lang)+PATHS[key]||'/';
const hrefOf=(lang,key)=>SPOTS[key]?pathOf(lang,'home')+'#'+SPOTS[key]:pathOf(lang,key);
export const pct=c=>(c/1000).toFixed(c<1000?2:1)+'%';
export function skinName(name){
 const m=name.match(/^(★ )?(.*?) \| (.*) \((.*?)\)$/);
 return m?{gun:m[2],skin:m[3].replace(/^[^\x00-\x7f]+ \((.*)\)$/,'$1'),wear:m[4]}:{gun:name,skin:name,wear:''};
}

export function makeSeo({packs=[],data}){
 const keys=Object.keys(PATHS).filter(k=>k!=='packs'||packs.length),routes=new Map();
 for(const lang of Object.keys(LANGS))for(const key of keys)routes.set(pathOf(lang,key),{lang,key});
 const alternates=key=>[...Object.keys(LANGS).map(l=>[l,SITE+pathOf(l,key)]),['x-default',SITE+pathOf('en',key)]];

 function head(route,{title,desc},graph){
  const {lang,key}=route,url=SITE+pathOf(lang,key);
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
${alternates(key).map(([l,href])=>`<link rel="alternate" hreflang="${l}" href="${href}">`).join('\n')}
<meta property="og:site_name" content="SpinCounter">
<meta property="og:type" content="website">
<meta property="og:locale" content="${LOCALE[lang]}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.png">
${ld({'@context':'https://schema.org','@graph':graph})}`;
 }
 const siteGraph=lang=>[
  {'@type':'Organization','@id':SITE+'/#org',name:'SpinCounter',url:SITE+'/',logo:SITE+'/icon.png'},
  {'@type':'WebSite','@id':SITE+'/#site',name:'SpinCounter',url:SITE+'/',inLanguage:Object.keys(LANGS),publisher:{'@id':SITE+'/#org'}},
  {'@type':'WebPage',url:SITE+pathOf(lang,'home'),name:LANGS[lang].pages.home.title,inLanguage:lang,isPartOf:{'@id':SITE+'/#site'}},
 ];

 function links({lang,key},note=data().test){
  const t=LANGS[lang],list=(title,rows)=>`<nav aria-label="${esc(title)}"><b>${esc(title)}</b><ul>${rows.join('')}</ul></nav>`;
  return `<div class="pg-links">${list(t.ui.menu,keys.filter(k=>k!==key).map(k=>`<li><a href="${pathOf(lang,k)}">${esc(t.pages[k].nav)}</a></li>`))}${list(t.ui.language,Object.entries(LANGS).map(([l,x])=>`<li><a href="${pathOf(l,key)}" hreflang="${l}" lang="${l}"${l===lang?' aria-current="true"':''}>${x.name}</a></li>`))}</div>
<p class="pg-legal">${note?esc(t.ui.testing)+' ':''}${esc(t.ui.legal)}</p>`;
 }

 const faq=rows=>`<div class="pg-faq">${rows.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`;
 const amount=c=>String(c).replace(/(\d) SD\b/g,'$1&nbsp;SD');
 const table=(cols,rows)=>`<div class="pg-table"><table><thead><tr>${cols.map(c=>`<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map((c,i)=>i?`<td>${amount(c)}</td>`:`<th scope="row">${amount(c)}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`;

 function kit(lang,d){
  const t=LANGS[lang];
  return {faq,table,d,
   a:(key,text)=>`<a href="${hrefOf(lang,key)}">${text}</a>`,
   wheel:()=>table(t.ui.wheelCols,d.wheel.map(s=>[s.times+'x',s.chance+'%',s.times*10+' SD'])),
   modes:()=>`<ul class="pg-modes">${Object.entries(MODES).map(([k,[img,w,h]])=>`<li><a href="${hrefOf(lang,k)}"><img src="/assets/${img}.webp" width="${w}" height="${h}" alt="" loading="lazy"><b>${esc(t.pages.home.modes[k][0])}</b><span>${esc(t.pages.home.modes[k][1])}</span></a></li>`).join('')}</ul>`,
   packs:()=>packs.length?`<ul class="pg-packs">${packs.map(p=>`<li><a class="pk-${p.id}" href="${pathOf(lang,'packs')}#${p.id}">${cover(t,p)}<b>${esc(p.name)}</b><span>${p.price} SD</span></a></li>`).join('')}</ul>`:'',
   packList:()=>packs.map(p=>packBox(t,p,d)).join('\n'),
  };
 }
 const cover=(t,p)=>`<img src="/assets/packs/${p.id}-s.webp" width="312" height="528" alt="${esc(t.packAlt(p.name))}" loading="lazy">`;
 function packBox(t,p,d){
  const live=d.packs.find(x=>x.id===p.id),skins=(live?.skins||p.skins).map(s=>({...s,...skinName(s.name)}));
  const x=t.pack({count:skins.length,best:live?skins[0].value:null,above:live?pct(skins.filter(s=>s.value>=p.price).reduce((n,s)=>n+s.chance,0)):null});
  const rows=skins.map(s=>`<li class="${tone(s.rarity)}"><img src="${s.image}" width="512" height="384" alt="${esc(s.gun+' '+s.skin)}" loading="lazy"><b>${esc(s.gun)} | ${esc(s.skin)}</b><span>${esc(t.wear[s.wear]||s.wear)}</span><span>${esc(t.rarity[s.rarity]||s.rarity)}</span>${live?`<strong>${s.value} SD</strong><em>${t.ui.chance} ${pct(s.chance)}</em>`:''}</li>`).join('');
  return `<section class="pg-pack pk-${p.id}" id="${p.id}"><div class="pg-cover">${cover(t,p)}</div><div><h3>${esc(t.packNav(p.name))} <span>${p.price}&nbsp;SD</span></h3><p>${t.packAbout[p.id]}</p><p>${x.note}</p><a class="pg-go" href="/#/packs/${p.id}">${esc(x.cta)}</a></div><details class="pg-more"><summary>${esc(x.list)}</summary><div><ul class="pg-skins">${rows}</ul></div></details></section>`;
 }

 function render({lang,key}){
  const t=LANGS[lang],text=t.pages[key],url=SITE+pathOf(lang,key);
  const graph=key==='home'?siteGraph(lang):[
   {'@type':text.article?'Article':'WebPage',...(text.article?{headline:text.h1,image:SITE+'/og.jpg',datePublished:text.article,dateModified:text.article,author:{'@type':'Organization',name:'SpinCounter',url:SITE+'/'},mainEntityOfPage:url}:{name:text.title}),url,description:text.desc,inLanguage:lang},
   {'@type':'BreadcrumbList',itemListElement:[['home',t.ui.home],[key,text.nav]].map(([k,name],i)=>({'@type':'ListItem',position:i+1,name,item:SITE+pathOf(lang,k)}))},
  ];
  const [img,w,h]=ART[key];
  return `<!doctype html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050505">
${head({lang,key},text,graph)}
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/pages.css">
</head>
<body class="pg">
<header class="pg-top">
 <a class="pg-brand" href="${pathOf(lang,'home')}"><img src="/assets/mark.svg" width="30" height="30" alt=""><span>SpinCounter</span></a>
 <nav class="pg-menu" aria-label="${esc(t.ui.menu)}">${keys.filter(k=>k!=='home').map(k=>`<a href="${pathOf(lang,k)}"${k===key?' aria-current="page"':''}>${esc(t.pages[k].nav)}</a>`).join('')}</nav>
 <nav class="pg-langs" aria-label="${esc(t.ui.language)}">${Object.keys(LANGS).map(l=>`<a href="${pathOf(l,key)}" hreflang="${l}" lang="${l}" title="${LANGS[l].name}"${l===lang?' aria-current="true"':''}>${l.toUpperCase()}</a>`).join('')}</nav>
 <a class="pg-go" href="/">${esc(t.ui.open)}</a>
</header>
<main>
 <section class="pg-hero${key==='packs'?' pk-dragon':''}">
  <div>
   ${key==='home'?'':`<nav class="pg-trail" aria-label="${esc(t.ui.trail)}"><a href="${pathOf(lang,'home')}">${esc(t.ui.home)}</a></nav>`}
   <h1>${text.h1}</h1>
   <p>${text.lead}</p>
   <div class="pg-act"><a class="pg-go" href="/">${esc(t.ui.open)}</a></div>
  </div>
  <img src="/assets/${img}.webp" width="${w}" height="${h}" alt="${esc(text.alt)}" fetchpriority="high">
 </section>
 <article class="pg-text">
${text.html(kit(lang,data()))}
 </article>
</main>
<footer class="pg-foot">${links({lang,key})}</footer>
</body>
</html>
`;
 }

 function lobby(html){
  const route={lang:'en',key:'home'},d=data(),t=en.pages.home;
  const put=(from,to)=>{if(!html.includes(from))throw new Error('index.html: missing '+from);html=html.replace(from,()=>to);};
  put('<!--head-->',head(route,t,siteGraph('en')));
  put('<!--check-->',esc(CHECK));
  put('<!--pages-->',`<h2>${t.about[0]}</h2>${t.about.slice(1).map(p=>`<p>${p}</p>`).join('')}${links(route,false)}`);
  if(!d.packs.length)return html;
  const coin=n=>`<span class="amt">${n.toLocaleString('en-US')}<i class="coin-ic" title="SD (SpinDollar)">$</i></span>`;
  put('<html lang="en" data-theme="dark">','<html lang="en" data-theme="dark" class="has-packs">');
  put('<section id="packsHome" aria-labelledby="packsTitle" hidden>','<section id="packsHome" aria-labelledby="packsTitle">');
  put('<section id="matches" aria-labelledby="lobbyTitle">','<section id="matches" aria-labelledby="lobbyTitle" hidden>');
  put('<div class="pk-grid" id="packGrid"></div>',`<div class="pk-grid" id="packGrid" data-key="${esc(JSON.stringify(d.packs.map(p=>[p.id,p.price])))}">${d.packs.map((p,i)=>{
   const lazy=i<3?'':' loading="lazy"';
   return `<a class="pk-card pk-scene pk-${p.id}" href="#/packs/${p.id}" aria-label="${esc(p.name)} pack, ${p.price} SD, best skin ${p.skins[0].value} SD"><img class="pk-img" src="/assets/packs/${p.id}-s.webp" alt=""${lazy}><img class="pk-best" src="${p.skins[0].image}" alt=""${lazy}><span class="pk-tag"><b class="pk-name">${esc(p.name)}</b><small>Best ${coin(p.skins[0].value)}</small><span class="pk-price">${coin(p.price)}</span></span></a>`;
  }).join('')}</div>`);
  return html;
 }

 const sitemap=()=>`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${[...routes].map(([path,r])=>`<url><loc>${SITE}${path}</loc>${alternates(r.key).map(([l,href])=>`<xhtml:link rel="alternate" hreflang="${l}" href="${href}"/>`).join('')}</url>`).join('\n')}
</urlset>
`;
 const robots=()=>`User-agent: *\nDisallow: /auth/\n\nSitemap: ${SITE}/sitemap.xml\n`;
 return {has:path=>routes.has(path),paths:()=>[...routes.keys()],page:path=>render(routes.get(path)),lobby,sitemap,robots};
}
