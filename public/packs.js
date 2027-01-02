// Cases: the list (#/cases), one case with its reel (#/cases/<id>), the row on the home page and My skins (#/skins).
// The server calls them packs: /api/packs. app.js calls spinPacks.show(route, player) whenever it draws.
(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const button=(text,cls,onclick)=>{const b=el("button",text,cls);b.type="button";b.onclick=onclick;return b;};
 const link=(text,cls,href)=>{const a=el("a",text,cls);a.href=href;return a;};
 const box=(cls,...kids)=>{const d=el("div",undefined,cls);d.append(...kids);return d;};
 const paths={
  search:"M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2 6 6 6",
  sort:"M6 20V4l-4 4m4-4 4 4m3-2h3m-3 6h6m-6 6h9",
  snow:"M12 2v20M9 4l3 3 3-3M9 20l3-3 3 3M3 7l18 10M3 10l4-1-1-4m12 14-1-4 4-1M3 17 21 7M3 14l4 1-1 4m12-14-1 4 4 1",
  clock:"M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2",
  back:"M20 12H4m7-7-7 7 7 7",
  bag:"M3 8h18l1 13H2L3 8ZM8 9V6a4 4 0 0 1 8 0v3",
  gift:"M4 12v9h16v-9 M2 8h20v4H2z M12 8v13 M12 8Q11 2 7 2C3 2 4 8 9 8 M12 8q1-6 5-6c4 0 3 6-2 6",
  crate:"M3 8h18v12H3z M5 8l2-4h10l2 4 M10 8v5h4V8 M3 15h7m4 0h7",
  bolt:"M14 2 4 14h7l-1 8 10-12h-7z",
  play:"M6 4v16l13-8z",
 };
 function icon(key){
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg"),path=document.createElementNS(svg.namespaceURI,"path");
  svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("class","ic cs-icon");svg.setAttribute("aria-hidden","true");
  path.setAttribute("d",paths[key]);svg.append(path);return svg;
 }
 function chip(text,href,key){const a=link(text,"cs-chip",href);a.prepend(icon(key));return a;}
 const round=n=>Math.round(n*100)/100;
 const money=n=>{const v=Math.round(n*100)/100;return "$"+v.toLocaleString("en-US",{minimumFractionDigits:Number.isInteger(v)?0:2});};
 const sd=n=>money(n).slice(1)+" SD";
 const pct=c=>Number((c/1000).toFixed(c<1000?3:2))+"%";
 const tone=s=>"r-"+s.rarity.toLowerCase().replace(/\W+/g,"-");
 const pic=(src,cls,now)=>{const i=el("img",undefined,cls);i.src=src;i.alt="";if(!now)i.loading="lazy";return i;};
 const crate=id=>"/assets/cases/"+id+".webp",crateSmall=id=>"/assets/cases/"+id+"-sm.avif";
 const names=n=>{const m=n.match(/^(★ )?(.*?) \| (.*) \((.*?)\)$/);return m?{gun:m[2],skin:m[3].replace(/^[^\x00-\x7f]+ \((.*)\)$/,"$1"),wear:m[4]}:{gun:n,skin:n,wear:""};};
 const still=matchMedia("(prefers-reduced-motion: reduce)");
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const sum=list=>round(list.reduce((n,s)=>n+s.value,0));
 const fresh=(pack,more)=>({pack,wins:[],sold:new Set(),note:"",proof:null,demo:false,rolling:false,...more});
 let data=null,off=Boolean(document.querySelector("[data-cases]")?.hidden),at=0,skew=0,busy=false,count=1,fast=false,stage=fresh(null),sending=null,skinsNote="";

 async function load(){
  if(off)return;
  try{
   const r=await fetch("/api/packs",{credentials:"same-origin",cache:"no-store"});
   if(r.status===404){off=true;data=null;document.querySelectorAll("[data-cases]").forEach(n=>n.hidden=true);}
   else if(r.ok){data=await r.json();at=Date.now();skew=data.now-at;}
  }catch{}
 }
 async function post(path,body){
  const r=await fetch("/api/packs/"+path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});
  const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);
  data=b.view;at=Date.now();window.spinRefresh?.();window.spinPromoData?.forget();return b;
 }

 /* ---------- skins and cases as cards ---------- */
 function tile(s,...more){
  const li=el("li",undefined,"sk-tile "+tone(s)),n=names(s.name);
  li.title=s.name;
  li.append(pic(s.image),box("sk-name",el("small",n.gun),el("b",n.skin),el("small",n.wear)),el("b",money(s.value),"sk-value"),...more);return li;
 }
 function card(p,eager=false){
  const a=link(undefined,"cs-card cs-"+p.id,"#/cases/"+p.id),best=p.skins[0],free=data?.free?.[p.id],hidden=el("img",undefined,"cs-best");
  // the best skin shows on hover only, so it is not loaded before that
  hidden.alt="";a.addEventListener("pointerenter",()=>{hidden.src=best.image;},{once:true});
  a.append(box("cs-art",pic(crateSmall(p.id),"cs-crate",eager),hidden),el("b",p.name,"cs-name"),el("span",money(p.price),"cs-price"));
  if(p.until)a.classList.add("limited");
  if(free)a.append(el("span",free>1?free+" free":"Free","cs-free"));
  a.setAttribute("aria-label",p.name+" case, "+sd(p.price)+", best skin "+sd(best.value)+(p.until?", limited":"")+(free?", "+free+" free":""));return a;
 }
 // limited cases: the time left by the server's clock; at zero the case leaves the page
 const day=p=>new Date(p.until-1).toLocaleDateString("en-GB",{day:"numeric",month:"long",timeZone:"Asia/Tbilisi"});
 const two=n=>String(n).padStart(2,"0");
 const left=until=>{const s=Math.max(0,Math.ceil((until-Date.now()-skew)/1000)),h=two(Math.floor(s/3600)%24),m=two(Math.floor(s/60)%60);return (s>=86400?Math.floor(s/86400)+"d ":"")+h+"h "+m+"m "+two(s%60)+"s";};
 function timer(p){
  const t=el("time",left(p.until),"cs-timer");t.dataset.until=p.until;t.dateTime=new Date(p.until).toISOString();
  const label=box("cs-clock",icon("clock"),el("span","Ends in"),t);
  label.title="Last day: "+day(p)+" (Tbilisi time). The skins you win stay yours.";return label;
 }
 setInterval(()=>{
  if(document.hidden||busy||!data)return;
  const on=data.packs.filter(p=>!p.until||p.until>Date.now()+skew);
  if(on.length<data.packs.length){data.packs=on;draw();home();}
  for(const t of document.querySelectorAll(".cs-timer")){const s=left(+t.dataset.until);if(t.textContent!==s)t.textContent=s;}
 },1000);
 // what everyone won lately, the newest first
 function drops(){
  const d=box("cs-drops"),ul=el("ul");d.setAttribute("aria-label","Latest wins");
  for(const x of data.drops){
   const n=names(x.name),cls="cs-drop "+tone(x),a=data.packs.some(p=>p.id===x.pack)?link(undefined,cls,"#/cases/"+x.pack):box(cls);a.title=x.player+" won "+x.name;
   a.append(pic(x.image),el("small",n.skin),el("span",x.player));const li=el("li");li.append(a);ul.append(li);
  }
  d.append(el("b","Live","cs-live"),ul);d.hidden=!data.drops.length;return d;
 }
 async function freshDrops(){
  const old=document.querySelector("#packView:not([hidden]) .cs-drops");if(!old||busy||document.hidden)return;
  try{const r=await fetch("/api/drops",{credentials:"same-origin",cache:"no-store"});if(!r.ok||busy)return;const list=(await r.json()).drops;if(list[0]?.id===data.drops[0]?.id)return;data.drops=list;old.replaceWith(drops());}catch{}
 }
 setInterval(freshDrops,15e3);

 // Keep the filters when returning from a case. Group by deadline as well as series
 // so a shared clock is only shown for cases that actually expire together.
 let query="",descending=false;
 const winter=p=>p.season==="New Year special";
 // the lasting cases by kind, in this order; the same names as CATEGORIES in packs.mjs
 const KINDS={budget:"Budget",weapons:"Weapon",knives:"Knife and glove",classic:"Classic"};
 const kindOf=p=>p.until?"limited":p.category;
 let kind="all";
 // a long series shows its first cases and a Show more button; the ones already opened up stay open
 const FIRST=8,whole=new Set();
 function collection(p,featured){
  const sec=el("section",undefined,p.until?"cs-season":"cs-classic"),title=el("h2",p.season||"Limited cases");
  if(p.until){
   if(winter(p)){
    sec.classList.add("cs-winter");
    title.replaceChildren("New Year ",el("span","special"));
   }
   const label=el("span","Limited series","cs-label");label.prepend(icon(winter(p)?"snow":"crate"));
   sec.append(box("cs-banner",label,title,timer(p)));
  }else if(featured){
   const covers=data.packs.filter(x=>x.category===p.category).slice(-2).map(x=>pic(crate(x.id),"",true));
   title.replaceChildren(KINDS[p.category]+" ",el("span","cases"));
   sec.append(box("cs-armory",title,...covers));
  }else{
   title.replaceChildren(icon("crate"),KINDS[p.category]+" cases");sec.append(title);
  }
  sec.append(box("cs-grid"));return sec;
 }
 function list(view){
  const head=box("cs-head cs-catalog",el("h1","Cases")),links=box("cs-links");
  if(data.balance!==null)links.append(chip("My skins"+(data.skins.length?" ("+data.skins.length+")":""),"#/skins","bag"));
  links.append(chip("Earn free cases","#/promotions/missions","gift"));
  const input=el("input"),search=el("label",undefined,"cs-search"),sort=button("Price","cs-chip cs-sort",()=>{descending=!descending;populate();});
  input.type="search";input.placeholder="Search cases or skins";input.setAttribute("aria-label",input.placeholder);input.value=query;
  search.append(icon("search"),input);sort.prepend(icon("sort"));
  head.append(box("cs-filters",search,sort),links);
  const kinds=box("filters cs-kinds"),all=[["all","All"],["limited","Limited"],["budget","Budget"],["weapons","Weapons"],["knives","Knives and gloves"],["classic","Classic"]].filter(([id])=>id==="all"||data.packs.some(p=>kindOf(p)===id));
  kinds.setAttribute("role","group");kinds.setAttribute("aria-label","Kind of case");
  if(!all.some(([id])=>id===kind))kind="all";
  for(const [id,name] of all){const b=button(name,"",()=>{kind=id;populate();});b.dataset.kind=id;kinds.append(b);}
  const results=box("cs-collections"),status=el("span","","sr-only");
  status.setAttribute("role","status");
  function populate(){
   sort.classList.toggle("descending",descending);
   sort.title=descending?"Highest price first in each series":"Lowest price first in each series";
   sort.setAttribute("aria-label",sort.title+". Switch order");
   for(const b of kinds.children)b.setAttribute("aria-pressed",String(b.dataset.kind===kind));
   const term=query.trim().toLowerCase(),groups=new Map(),counts=new Map();
   const matches=data.packs.filter(p=>kind==="all"||kindOf(p)===kind).filter(p=>p.name.toLowerCase().includes(term)||p.season?.toLowerCase().includes(term)||p.skins.some(s=>s.name.toLowerCase().includes(term)));
   matches.sort((a,b)=>(descending?-1:1)*(a.price-b.price));
   const featured=!term&&!matches.some(p=>p.until)&&(kind!=="all"?kind:Object.keys(KINDS).find(k=>matches.some(p=>p.category===k)));
   results.classList.toggle("cs-filtered",!!term);
   status.textContent=matches.length+(matches.length===1?" case. ":" cases. ")+sort.title;
   for(const [index,p] of matches.entries()){
    const key=p.until?p.season+"-"+p.until:p.category;
    if(!groups.has(key)){const sec=collection(p,featured===p.category);sec.dataset.series=key;groups.set(key,sec);}
    const n=(counts.get(key)||0)+1;counts.set(key,n);
    if(n<=FIRST||term||whole.has(key))groups.get(key).querySelector(".cs-grid").append(card(p,index<6));
   }
   for(const [key,n] of counts)if(n>FIRST&&!term&&!whole.has(key)){
    groups.get(key).append(button("Show more ("+(n-FIRST)+")","cs-chip cs-more",()=>{
     whole.add(key);populate();
     results.querySelectorAll('[data-series="'+key+'"] .cs-card')[FIRST].focus({preventScroll:true});
    }));
   }
   const last=Object.keys(KINDS).filter(k=>groups.has(k)).map(k=>{const sec=groups.get(k);groups.delete(k);return sec;});
   results.replaceChildren(...groups.values(),...last);
   if(!matches.length){
    const empty=box("cs-empty",el("p",data.packs.length?"No matching cases.":"No cases are available right now.","muted"));
    if(data.packs.length)empty.append(button("Clear search","cs-chip",()=>{query=input.value="";kind="all";populate();input.focus();}));
    results.append(empty);
   }
  }
  input.oninput=()=>{query=input.value;populate();};
  const active=document.activeElement,restore=active?.matches(".cs-search input");
  view.replaceChildren(drops(),head,kinds,status,results);populate();
  if(restore){input.focus({preventScroll:true});input.setSelectionRange(active.selectionStart,active.selectionEnd);}
 }
 // The cards of the last visit are drawn at once and replaced when the server answers, so the row does not jump in on every refresh.
 const SEEN="spin-cases";
 function seen(){try{const list=JSON.parse(localStorage.getItem(SEEN))||[];return list.filter(p=>!p.until||p.until>Date.now());}catch{return [];}}
 function home(packs=off?[]:data?data.packs:seen()){
  const row=by("caseRow");if(!row)return;
  row.hidden=!packs.length;
  const limited=packs.filter(p=>p.until),items=limited.concat(packs.filter(p=>!p.until).sort((a,b)=>a.price-b.price)).slice(0,8);
  if(data)try{localStorage.setItem(SEEN,JSON.stringify(items.map(({id,name,price,season,until,skins:[{image,value}]})=>({id,name,price,season,until,skins:[{image,value}]}))));}catch{}
  if(row.hidden)return;
  const cards=items.map(p=>{
   const a=card(p);
   if(p.until)a.append(el("span","Limited","cs-limited"));
   return a;
  });
  by("caseCards").replaceChildren(...cards);
  const cta=document.querySelector(".cases-cta"),[back,front]=cta.querySelectorAll("img"),[a,b]=limited.length>1?limited.slice(-2):items.slice(-2).reverse();
  cta.classList.toggle("cs-winter",!!limited.length&&winter(limited[0]));
  cta.querySelector("span").textContent=limited[0]?.season||"View collection";back.src=crateSmall(a.id);front.src=crateSmall((b||a).id);back.hidden=!b;
 }

 /* ---------- one case ---------- */
 const pick=p=>{let r=Math.random()*1e5;return p.skins.find(s=>(r-=s.chance)<0)||p.skins[0];};
 // The skins that roll past are picked with the case's real chances, so the reel does not promise more than the case gives.
 function reels(p,wins){
  const LAND=46,tall=wins.length>1,all=box("cs-reels"+(tall?" tall":"")),runs=[];
  wins.forEach((win,i)=>{
   const reel=box("cs-reel"),row=box("cs-strip");
   for(let k=0;k<LAND+6;k++){const s=k===LAND?win:pick(p),c=box("cs-cell "+tone(s),pic(s.image,"",true));if(!tall)c.append(el("small",names(s.name).skin));row.append(c);}
   reel.append(row);all.append(reel);
   runs.push(()=>new Promise(done=>{
    const cell=row.children[LAND],size=tall?cell.offsetHeight:cell.offsetWidth,step=(tall?row.children[1].offsetTop:row.children[1].offsetLeft)-(tall?row.firstChild.offsetTop:row.firstChild.offsetLeft);
    const middle=(tall?reel.clientHeight:reel.clientWidth)/2,centre=middle-(tall?cell.offsetTop:cell.offsetLeft)-size/2,stop=centre+(Math.random()-.5)*size*.8;
    const to=n=>({transform:"translate"+(tall?"Y":"X")+"("+n+"px)"});
    const a=row.animate([to(0),to(stop)],{duration:(fast?1500:5600)+i*(fast?120:350),easing:"cubic-bezier(.1,.7,.1,1)",fill:"forwards"});
    if(i===wins.length-1){
     let last=-1;const listen=()=>{if(a.playState!=="running"||!row.isConnected)return;const m=new DOMMatrix(getComputedStyle(row).transform),n=Math.floor((middle-(tall?m.m42:m.m41))/step);if(n!==last){last=n;window.spinAlerts?.play("tick");}requestAnimationFrame(listen);};
     requestAnimationFrame(listen);
    }
    a.onfinish=()=>{cell.classList.add("hit");row.animate([to(stop),to(centre)],{duration:220,easing:"ease-out",fill:"forwards"});setTimeout(done,fast?250:600);};
    all.addEventListener("click",()=>a.finish());
   }));
  });
  return {all,run:()=>Promise.all(runs.map(r=>r()))};
 }
 async function open(p,{demo=false,gift=false}={}){
  if(busy)return;busy=true;
  const n=gift?1:count,s=stage=fresh(p.id,{demo,rolling:true,quantity:n});draw();
  const view=by("packView"),area=view.querySelector(".cs-stage"),r=area.getBoundingClientRect();
  if(r.top<document.querySelector(".accountbar").getBoundingClientRect().bottom||r.bottom>innerHeight)area.scrollIntoView({block:"center",behavior:"auto"});
  let got=null;
  try{
   got=demo?{skins:Array.from({length:n},()=>pick(p))}:await post("open",{pack:p.id,rev:p.rev,next:data.next,count:n,gift});
   await Promise.race([Promise.all(p.skins.map(x=>{const i=new Image();i.src=x.image;return i.decode().catch(()=>{});})),wait(2500)]);
   if(area.isConnected&&!still.matches){const x=reels(p,got.skins);area.replaceChildren(x.all);await Promise.race([x.run(),wait(9000)]);}
  }catch(e){if(!got){await load();s.note=e.message;}}
  finally{
   s.rolling=false;busy=false;
   if(got){s.wins=got.skins;s.proof=got.proof||null;window.spinAlerts?.play(sum(got.skins)>=p.price*n?"won":"end");}
   draw();by("packSay").textContent=got?(demo?"Demo: ":"You got ")+got.skins.map(x=>x.name+", "+sd(x.value)).join("; "):s.note;
  }
 }
 async function sell(skins){
  if(busy)return;busy=true;const s=stage;
  try{const r=await post("sell",{ids:skins.map(x=>x.id)});skins.forEach(x=>s.sold.add(x.id));s.note=money(r.value)+" added to your balance";}catch(e){s.note=e.message;}
  finally{busy=false;draw();}
 }
 function result(p){
  const s=stage,left=s.demo?[]:s.wins.filter(x=>!s.sold.has(x.id)),out=box("cs-result");
  if(s.wins.length===1){
   const w=s.wins[0],n=names(w.name),img=pic(w.image,"cs-win",true);img.alt=w.name;
   out.append(box("cs-prize "+tone(w),img,el("h2",n.skin),el("p",n.gun+", "+n.wear),el("b",money(w.value))));
  }else{const ul=el("ul",undefined,"cs-wins");for(const w of s.wins){const sold=s.sold.has(w.id),li=tile(w);if(!s.demo)li.append(Object.assign(button(sold?"Sold":"Sell","cs-ghost",()=>sell([w])),{disabled:sold||busy}));if(sold)li.classList.add("sold");ul.append(li);}out.append(ul);}
  const acts=box("cs-acts");
  if(s.demo)acts.append(el("span","Demo: nothing was paid and nothing was won","cs-note"));
  else if(left.length){acts.append(Object.assign(button((s.wins.length>1?"Sell all for ":"Sell for ")+money(sum(left)),"cs-go",()=>sell(left)),{disabled:busy}),link("Saved in My skins","cs-chip","#/skins"));}
  if(s.note)acts.append(el("span",s.note,"cs-note"));
  out.append(acts);return out;
 }
 function controls(p){
  const bar=box("cs-controls"),free=data.free?.[p.id]||0,total=round(p.price*count);
  const sizes=box("cs-count");sizes.setAttribute("role","group");sizes.setAttribute("aria-label","How many cases");
  for(let i=1;i<=(data.max||1);i++){const b=button("x"+i,"",()=>{count=i;draw();view().querySelectorAll(".cs-count button")[i-1].focus();});b.setAttribute("aria-pressed",String(i===count));b.setAttribute("aria-label",i+(i===1?" case":" cases"));b.disabled=busy;sizes.append(b);}
  bar.append(sizes);
  const go=box("cs-main");
  if(free)go.append(Object.assign(button("Open free case"+(free>1?" ("+free+" left)":""),"cs-go",()=>open(p,{gift:true})),{disabled:busy}));
  const cls=free?"cs-ghost":"cs-go";
  if(data.balance===null)go.append(link("Sign in with Steam",cls,"/auth/steam"));
  else if(data.balance>=total)go.append(Object.assign(button((stage.wins.length&&!stage.demo?"Open again for ":"Open for ")+money(total),cls,()=>open(p)),{disabled:busy}));
  else if(data.wallet)go.append(link("Top up "+money(total-data.balance)+" to open",cls,"/wallet"));
  else go.append(Object.assign(button("You need "+money(total),cls,()=>{}),{disabled:true}));
  const demo=button("Demo","cs-ghost",()=>open(p,{demo:true}));demo.disabled=busy;demo.prepend(icon("play"));go.append(demo);bar.append(go);
  const quick=button("Fast","cs-fast",()=>{fast=!fast;quick.setAttribute("aria-pressed",String(fast));});quick.prepend(icon("bolt"));quick.setAttribute("aria-pressed",String(fast));quick.disabled=busy;bar.append(quick);
  return bar;
 }
 function fairness(p){
  const d=el("details",undefined,"cs-fair");d.append(el("summary","Provably fair"));
  d.append(el("p","A secret number decides the case, and we lock it in before you open it. Below is its fingerprint (SHA-256). After opening you see the number itself. The skin is HMAC-SHA256(number, \""+p.id+"\"): the first 6 bytes, modulo 100,000, counted down the list from the top. With more than one case, the second uses \""+p.id+":2\", the third \""+p.id+":3\" and so on."));
  if(data.next)d.append(el("small","Next fingerprint"),el("code",data.next));
  if(stage.proof)d.append(el("small","Your last opening"),el("code",stage.proof.seed),el("small","Its results, 0 to 99,999"),el("code",stage.proof.rolls.join(", ")));
  return d;
 }
 const view=()=>by("packView");
 const openId=()=>location.hash.match(/^#\/cases\/([a-z-]+)/)?.[1];
 function draw(){
  const v=view(),id=openId();if(v.hidden)return;
  if(!data){v.replaceChildren(el("p",off?"Cases are not open right now.":"Loading","muted"));return;}
  if(!id)return list(v);
  const p=data.packs.find(x=>x.id===id);
  if(!p){v.replaceChildren(el("p","That case is not on sale right now.","muted"),link("All cases","cs-chip","#/cases"));return;}
  if(stage.pack!==id)stage=fresh(id);
  const was=v.querySelector(".cs-fair")?.open,area=box("cs-stage");
  if(stage.wins.length)area.append(result(p));
  else{
   const preview=box("cs-preview"+(stage.rolling?" opening":""));
   for(let i=0;i<(stage.rolling?stage.quantity:count);i++)preview.append(pic(crate(id),"cs-big",true));
   area.append(preview);
   if(stage.note)area.append(el("p",stage.note,"cs-note"));
  }
  const head=box("cs-head cs-detail",chip("All cases","#/cases","back"),el("h1",p.name+" case"),
   data.balance!==null?chip("My skins","#/skins","bag"):chip("Earn free cases","#/promotions/missions","gift"));
  const meta=box("cs-meta",box("cs-unit",el("span","Per case"),el("b",money(p.price))));
  if(p.until)meta.append(timer(p));
  const ul=el("ul",undefined,"sk-tiles");
  for(const s of p.skins){const li=tile(s,el("span",pct(s.chance),"sk-chance"));li.querySelector("img").loading="eager";if(stage.wins.some(w=>w.name===s.name))li.classList.add("got");ul.append(li);}
  const sec=el("section",undefined,"cs-inside"),title=el("h2","Case contents");title.prepend(icon("crate"));
  const info=el("p","This case gives back "+Math.round(p.average/p.price*100)+"% of its price on average, and most openings give less than that."+(p.until?" Last day: "+day(p)+" (Tbilisi).":"")+" 18+","cs-fine");
  sec.append(title,ul,fairness(p));
  const frame=box("cs-open cs-"+id+(winter(p)?" cs-winter":""),meta,area,controls(p));
  v.replaceChildren(drops(),head,frame,info,sec);if(was)v.querySelector(".cs-fair").open=true;
 }

 /* ---------- My skins ---------- */
 const STATUS={asked:"Waiting for approval",sending:"On its way. Check your Steam trade offers."};
 async function skinAct(path,body,done){
  if(busy)return;busy=true;skinsNote="";
  try{const r=await post(path,body);skinsNote=done?done(r):"";sending=null;}catch(e){skinsNote=e.message;}
  finally{busy=false;skins();}
 }
 function skins(){
  const v=by("skinsView");if(v.hidden)return;
  if(sending&&v.contains(document.activeElement)&&document.activeElement.tagName==="INPUT"&&!busy&&!skinsNote)return;
  const mine=data?.skins||[],ready=mine.filter(s=>s.status==="owned"),added=r=>money(r.value)+" added to your balance.",links=box("cs-links");
  if(ready.length>1){
   // the second press sells, so a slip of the finger does not
   const all=button("Sell all for "+money(sum(ready)),"cs-chip",()=>{if(all.dataset.sure)return skinAct("sell",{ids:ready.slice(0,200).map(s=>s.id)},added);all.dataset.sure="1";all.textContent="Press again to sell "+ready.length+" skins";});links.append(all);
  }
  links.append(link("Open a case","cs-chip","#/cases"));
  const out=[box("cs-head",el("h1","My skins","x"),links)];
  if(skinsNote)out.push(el("p",skinsNote,"cs-note"));
  if(!mine.length)out.push(el("p","Skins you win from cases show up here.","muted"));
  const ul=el("ul",undefined,"sk-tiles mine");
  for(const s of mine){
   const li=tile(s);
   if(s.note)li.append(el("p",s.note,"cs-note"));
   const acts=box("sk-acts");
   if(s.status==="owned"){
    acts.append(button("Sell","cs-go",()=>skinAct("sell",{id:s.id},added)));
    if(data.delivery)acts.append(button("Send to Steam","cs-ghost",()=>{sending=sending===s.id?null:s.id;skinsNote="";skins();}));
   }else{
    acts.append(el("span",STATUS[s.status],"muted"));
    if(s.status==="asked")acts.append(button("Stop","cs-ghost",()=>skinAct("cancel",{id:s.id})));
   }
   li.append(acts);
   if(sending===s.id){
    const f=el("form",undefined,"sk-send"),l=el("label","Your Steam trade link"),i=el("input");i.type="url";i.required=true;i.value=data.tradeUrl||"";i.placeholder="https://steamcommunity.com/tradeoffer/new/?partner=";l.append(i);
    const a=link("Find it on Steam","sk-find","https://steamcommunity.com/my/tradeoffers/privacy");a.target="_blank";a.rel="noopener noreferrer";
    f.append(l,a,Object.assign(button("Send this skin","cs-go"),{type:"submit"}));
    f.onsubmit=e=>{e.preventDefault();skinAct("send",{id:s.id,tradeUrl:i.value},()=>"We check it, then the seller sends you a Steam trade offer.");};li.append(f);
   }
   ul.append(li);
  }
  if(mine.length&&!data.delivery)out.push(el("p","Sending skins to Steam is not open yet. You can sell them for SD.","muted"));
  v.replaceChildren(...out,ul);
 }

 if(!off)try{home();}catch{localStorage.removeItem(SEEN);}

 let shown="",who;
 window.spinPacks={
  async show(route,me){
   const key=route+location.hash,moved=key!==shown||me!==who;shown=key;who=me;
   if(moved){skinsNote="";sending=null;}
   const pages=route==="cases"||route==="skins";
   if(!pages&&route!=="play")return;
   if(off||busy||!(moved&&(pages||!data)||Date.now()-at>60e3)){if(moved&&!busy){draw();home();}return;}
   if(pages&&moved){draw();skins();}
   at=Date.now();await load();if(busy)return;
   if(route==="play")home();else if(moved||!stage.wins.length){draw();skins();}
  },
 };
})();
