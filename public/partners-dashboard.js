"use strict";
// The partner's dashboard, in the lobby's frame: overview, videos, payouts and the banner (#videos and so on),
// or the application until it is approved. Reads /api/partners/me.
// Amounts arrive in US cents and are shown in USDT.
(()=>{
 const by=id=>document.getElementById(id);
 const show=(id,on)=>{by(id).hidden=!on;};
 const set=(id,text)=>{by(id).textContent=text;};
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=text;if(cls)n.className=cls;return n;};
 const usdt=c=>(c/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 const num=n=>n.toLocaleString("en-US");
 const day=at=>new Date(at).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:new Date(at).getFullYear()===new Date().getFullYear()?undefined:"numeric"});
 const out=(href,text,cls)=>{const a=el("a",text,cls);a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;};
 const PLATFORM={tiktok:"TikTok",youtube:"YouTube",instagram:"Instagram"};
 const STATUS={review:["In review",""],counted:["Counted","ok"],declined:["Declined","bad"]};
 // line icons, drawn like the lobby's; the platforms' own signs are filled shapes
 const ICONS={
  overview:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",video:"M3 5h18v14H3z M10 9l5 3-5 3z",
  payout:"M3 6h18v13H3z M3 10h18 M15 15h3",banner:"M2 7h20v10H2z M8 10v4 M12 10l4 2-4 2z",
  rules:"M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3",back:"M20 12H4 M10 6l-6 6 6 6",
  link:"M10 14a4 4 0 006 0l4-4a4 4 0 00-6-6l-1 1 M14 10a4 4 0 00-6 0l-4 4a4 4 0 006 6l1-1",
  fold:"M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3",hamb:"M3 5h18M3 12h18M3 19h18"};
 const LOGOS={
  tiktok:"M16.6 2h-3.5v13.6a2.9 2.9 0 11-2.1-2.8V9.2a6.4 6.4 0 105.6 6.4V8.7A8 8 0 0021 10V6.5a4.5 4.5 0 01-4.4-4.5z",
  youtube:"M22.5 7.2a2.8 2.8 0 00-2-2C18.8 4.7 12 4.7 12 4.7s-6.8 0-8.5.5a2.8 2.8 0 00-2 2A29 29 0 001 12a29 29 0 00.5 4.8 2.8 2.8 0 002 2c1.7.5 8.5.5 8.5.5s6.8 0 8.5-.5a2.8 2.8 0 002-2A29 29 0 0023 12a29 29 0 00-.5-4.8zM9.8 15.2V8.8l5.6 3.2z",
  instagram:"M7.5 2h9A5.5 5.5 0 0122 7.5v9a5.5 5.5 0 01-5.5 5.5h-9A5.5 5.5 0 012 16.5v-9A5.5 5.5 0 017.5 2zm0 2A3.5 3.5 0 004 7.5v9A3.5 3.5 0 007.5 20h9a3.5 3.5 0 003.5-3.5v-9A3.5 3.5 0 0016.5 4zM12 7a5 5 0 110 10 5 5 0 010-10zm0 2a3 3 0 100 6 3 3 0 000-6zm5.3-3.5a1.2 1.2 0 110 2.4 1.2 1.2 0 010-2.4z"};
 function svg(d,line){
  const NS="http://www.w3.org/2000/svg",s=document.createElementNS(NS,"svg"),p=document.createElementNS(NS,"path");
  s.setAttribute("viewBox","0 0 24 24");s.setAttribute("aria-hidden","true");s.setAttribute("fill",line?"none":"currentColor");
  if(line)for(const [k,v] of [["stroke","currentColor"],["stroke-width","1.8"],["stroke-linecap","round"],["stroke-linejoin","round"]])s.setAttribute(k,v);
  else p.setAttribute("fill-rule","evenodd");
  p.setAttribute("d",d);s.append(p);return s;
 }
 for(const n of document.querySelectorAll("[data-icon]"))n.prepend(svg(ICONS[n.dataset.icon],true));
 let data=null,editAddr=false,applying=false,signed=true,filter="all";

 async function call(path,payload){
  const r=await fetch(path,payload?{method:"POST",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(payload)}:{headers:{accept:"application/json"},cache:"no-store"});
  const b=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(b.error||"Something went wrong. Try again."),{status:r.status});
  return b;
 }
 // Sends a form, keeps its button disabled meanwhile and shows what went wrong next to it.
 async function send(form,errorId,path,payload,done){
  const b=form.querySelector("button[type=submit]");b.disabled=true;show(errorId,false);
  try{data=await call(path,payload);done?.();render();}
  catch(e){if(e.status===401)return signedOut();set(errorId,e.message);show(errorId,true);}
  finally{b.disabled=false;}
 }
 function signedOut(){data=null;signed=false;render();}

 /* ---------- application ---------- */
 function channelInput(value=""){
  const i=el("input");i.maxLength=300;i.placeholder="tiktok.com/@you";i.autocomplete="off";i.spellcheck=false;i.inputMode="url";i.value=value;
  const n=by("channels").childElementCount;i.required=n===0;i.setAttribute("aria-label","Channel link "+(n+1));
  by("channels").append(i);show("moreChannels",n<2);return i;
 }
 function openApply(){
  applying=true;by("channels").replaceChildren();
  (data.channels?.length?data.channels.map(c=>c.url):[""]).forEach(channelInput);
  by("contact").value=data.contact||"";render();
 }
 by("moreChannels").onclick=()=>channelInput().focus();
 by("again").onclick=openApply;
 by("applyForm").onsubmit=e=>{e.preventDefault();
  send(e.target,"applyError","/api/partners/apply",{channels:[...by("channels").children].map(i=>i.value).filter(v=>v.trim()),contact:by("contact").value},()=>{applying=false;});};

 function renderState(){
  const declined=data.status==="declined";
  set("stateTitle",declined?"Not approved":"In review");
  set("stateText",declined?(data.note||"This channel doesn’t fit the program."):"We’re looking at your channel. Your code will show here once you’re approved. You can download the banner now.");
  const ch=el("div"),dd=el("dd");ch.append(el("dt","Channel"),dd);data.channels.forEach(c=>dd.append(out(c.url,PLATFORM[c.platform]+" "+c.name)));
  const co=el("div");co.append(el("dt","Contact"),el("dd",data.contact));
  const at=el("div");at.append(el("dt","Sent"),el("dd",day(data.applied)));
  by("sent").replaceChildren(ch,co,at);show("again",declined);show("stateBanner",!declined);
 }

/* ---------- partner ---------- */
 const handle=v=>v.platform==="tiktok"?(v.url.match(/@[\w.]+/)?.[0]||"video"):v.url.replace(/\/$/,"").split("/").pop();
 const tile=child=>{const t=el("span",null,"plat");t.append(child);return t;};
 function meter(part){const m=el("div",null,"meter"),i=el("i");i.style.width=Math.max(0,Math.min(1,part))*100+"%";m.append(i);return m;}
 function videoRow(v,best){
  const li=el("li",null,"vid "+v.status),name=el("div",null,"vid-name"),views=el("div",null,"vid-views"),state=el("div",null,"vid-state"),[label,cls]=STATUS[v.status];
  const counted=v.status==="counted",logo=tile(svg(LOGOS[v.platform]));logo.title=PLATFORM[v.platform];
  const a=out(v.url,handle(v));a.setAttribute("aria-label",PLATFORM[v.platform]+" "+handle(v));
  // videos of one TikTok channel are told apart by the end of their number
  if(v.platform==="tiktok")a.append(el("span"," …"+v.url.replace(/\/$/,"").slice(-5)));
  const few=counted&&!v.earned&&v.views<data.program.minViews;
  name.append(a,el("small",v.note||(few?"Under "+num(data.program.minViews)+" views":"Added "+day(v.added))));
  if(counted){const b=el("b",num(v.views));b.append(el("span"," views"));views.append(b,meter(best?v.views/best:0));}
  const sum=el("div",counted?usdt(v.earned):"",counted&&!v.earned?"vid-sum zero":"vid-sum");if(counted)sum.append(el("small","USDT"));
  state.append(el("span",label,"chip-s "+cls));
  if(v.status==="review"){const b=el("button","Remove");b.type="button";b.setAttribute("aria-label","Remove "+handle(v));
   b.onclick=async()=>{b.disabled=true;show("videoError",false);try{data=await call("/api/partners/video/remove",{id:v.id});render();}catch(e){set("videoError",e.message);show("videoError",true);b.disabled=false;}};state.append(b);}
  li.append(logo,name,views,sum,state);return li;
 }
 function rows(id,list,empty){
  const best=Math.max(0,...data.list.map(v=>v.views));
  by(id).replaceChildren(...(list.length?list.map(v=>videoRow(v,best)):[el("li",empty,"blank")]));
 }
 const FILTERS=[["all","All"],["review","In review"],["counted","Counted"],["declined","Declined"]];
 function renderPartner(){
  const paused=data.status==="paused",min=data.program.minPayout,waiting=data.list.filter(v=>v.status==="review").length;
  show("paused",paused);set("paused","Your account is paused, so your code doesn’t work now."+(data.note?" "+data.note:""));
  show("videoForm",!paused&&data.rate>0);
  // a partner approved before codes came has one once the host saves it
  show("codeBox",Boolean(data.code));set("code",data.code||"");
  set("codeText",(data.playerBonus?"Players who use it get "+data.playerBonus+"% more on their first top-up. ":"")+"You earn "+data.share+"% of what we keep from their matches"+(data.rate?", and "+usdt(data.rate)+" USDT per 1,000 views":"")+".");set("rate",data.share+"%");
  for(const b of document.querySelectorAll("[data-count]")){b.textContent=waiting;b.hidden=!waiting;}
  // what is owed, and how far it is from the smallest payout
  const ready=data.balance>0&&data.balance>=min,goal=ready?"Ready for payout":usdt(min-data.balance)+" USDT to go until payout";
  for(const id of ["balance","nextSum"])set(id,usdt(data.balance));
  for(const id of ["goalBar","nextBar"])by(id).style.width=(ready?100:min?Math.max(0,data.balance/min*100):0)+"%";
  set("goalText",ready&&!data.address?"Add your USDT address to get paid":goal);
  set("nextText",ready&&!data.address?"Add your USDT address to get paid":ready?"Ready. We send it to your address.":goal);
  set("purseLink",data.address?"Payouts":"Add address");
  set("players",num(data.players));set("paying",num(data.paying));set("earned",usdt(data.earned));set("paid",usdt(data.paid));
  const none="No videos yet. Post one with the banner, then paste its link at the top.";
  rows("latest",data.list.slice(0,5),none);show("allVideos",data.list.length>5);
  by("filters").replaceChildren(...FILTERS.map(([id,label])=>{const b=el("button",label);b.type="button";b.setAttribute("aria-pressed",String(filter===id));
   b.onclick=()=>{filter=id;render();[...by("filters").children].find(x=>x.textContent===label).focus();};return b;}));
  rows("list",data.list.filter(v=>filter==="all"||v.status===filter),data.list.length?"Nothing here.":none);
  const form=!data.address||editAddr;
  show("addrShown",!form);show("addrForm",form);show("addrCancel",Boolean(data.address));set("address",data.address||"");
  by("history").replaceChildren(...(data.payouts.length?data.payouts.map(p=>{
   const li=el("li",null,"vid"),name=el("div",null,"vid-name"),sum=el("div",usdt(p.cents),"vid-sum");
   sum.append(el("small","USDT"));name.append(el("strong",day(p.at)),el("small","To "+p.address.slice(0,6)+"…"+p.address.slice(-6)));
   li.append(tile(svg(ICONS.payout,true)),name,sum);
   if(p.tx)li.append(out("https://tronscan.org/#/transaction/"+p.tx,"Transaction","pill"));return li;}):[el("li","Nothing paid yet.","blank")]));
 }
 by("videoForm").onsubmit=e=>{e.preventDefault();send(e.target,"videoError","/api/partners/video",{url:by("videoUrl").value},()=>{by("videoUrl").value="";});};
 by("addrForm").onsubmit=e=>{e.preventDefault();send(e.target,"addrError","/api/partners/address",{address:by("addrInput").value.trim()},()=>{editAddr=false;by("addrInput").value="";});};
 by("addrEdit").onclick=()=>{editAddr=true;render();by("addrInput").focus();};
 async function copy(id,text,shown){const was=by(id).textContent;try{await navigator.clipboard.writeText(text);if(was==="Copied")return;set(id,"Copied");setTimeout(()=>set(id,was),1500);}catch{getSelection().selectAllChildren(by(shown));}}
 by("addrCopy").onclick=()=>copy("addrCopy",data.address,"address");
 by("codeCopy").onclick=()=>copy("codeCopy",data.code,"code");
 by("linkCopy").onclick=()=>copy("linkCopy",location.origin+"/r/"+data.code,"code");
 by("addrCancel").onclick=()=>{editAddr=false;show("addrError",false);render();};

 /* ---------- page ---------- */
 const VIEWS={overview:"overview",videos:"videos",payouts:"payouts",banner:"banner-page"};
 function render(){
  const partner=data?.status==="approved"||data?.status==="paused";
  if(partner||data?.status==="pending")applying=false;
  if(data&&!data.status&&!applying)return openApply();
  // videos are for partners who are also paid per view, or were
  const views=partner&&(data.rate>0||data.list.length>0);
  let view=location.hash.slice(1);if(!VIEWS[view]||(!partner&&view!=="banner")||(view==="videos"&&!views))view="overview";
  const gate=!partner&&view==="overview";
  show("who",Boolean(data));show("rateBox",partner);
  if(!partner)for(const id of ["videoForm","paused","videoError"])show(id,false);
  if(data){set("name",data.me.name);
   const a=by("avatar");a.replaceChildren();
   if(data.me.avatar){const i=el("img");i.src=data.me.avatar;i.alt="";i.referrerPolicy="no-referrer";a.append(i);}else a.textContent=data.me.name.charAt(0).toUpperCase();}
  for(const n of document.querySelectorAll("[data-partner]"))n.hidden=!partner;
  for(const n of document.querySelectorAll("[data-views]"))n.hidden=!views;
  for(const n of document.querySelectorAll("[data-view]")){const on=n.dataset.view===view;n.classList.toggle("selected",on);on?n.setAttribute("aria-current","page"):n.removeAttribute("aria-current");}
  for(const k in VIEWS)show(VIEWS[k],k===view&&!gate);
  show("gate",gate&&(!signed||Boolean(data)));show("signedOut",!signed);show("apply",Boolean(data)&&applying);show("state",Boolean(data)&&!applying);
  if(partner)renderPartner();else if(data&&!applying)renderState();
 }
 addEventListener("hashchange",()=>{show("videoError",false);render();scrollTo(0,0);});
 async function load(){
  try{data=await call("/api/partners/me");signed=true;show("error",false);render();}
  catch(e){if(e.status===401)return signedOut();set("error",e.message);show("error",true);}
 }
 by("logout").onclick=async()=>{meMenu(false);try{await call("/api/logout",{});}catch{}signedOut();};

 /* ---------- the lobby's menu ---------- */
 const phone=matchMedia("(max-width:900px)"),body=document.body,fold=document.querySelector("#menu .fold");
 function drawer(on){body.classList.toggle("drawer",on);show("shade",on);by("canvas").inert=on;by("tabMenu").setAttribute("aria-expanded",String(on));if(on)fold.focus();}
 function updateFold(){const label=phone.matches?"Close menu":body.classList.contains("compact")?"Expand menu":"Collapse menu";fold.querySelector("span").textContent=phone.matches?"Close menu":"Collapse menu";fold.setAttribute("aria-label",label);fold.title=label;}
 // folded in the lobby is folded here too
 try{body.classList.toggle("compact",localStorage.getItem("menu")==="compact");}catch{}
 updateFold();
 fold.onclick=()=>{if(phone.matches){drawer(false);by("tabMenu").focus();return;}
  const compact=body.classList.toggle("compact");try{localStorage.setItem("menu",compact?"compact":"open");}catch{}updateFold();};
 by("tabMenu").onclick=()=>drawer(!body.classList.contains("drawer"));
 by("shade").onclick=()=>drawer(false);
 phone.addEventListener("change",()=>{drawer(false);updateFold();});
 by("menu").addEventListener("click",e=>{if(phone.matches&&e.target.closest("a"))drawer(false);});
 function meMenu(on){show("meMenu",on);by("meBtn").setAttribute("aria-expanded",String(on));}
 by("meBtn").onclick=e=>{e.stopPropagation();meMenu(by("meMenu").hidden);};
 document.addEventListener("click",e=>{if(!by("meMenu").hidden&&!e.target.closest("#meMenu"))meMenu(false);});
 document.addEventListener("keydown",e=>{if(e.key!=="Escape")return;
  if(!by("meMenu").hidden){meMenu(false);by("meBtn").focus();}
  if(body.classList.contains("drawer")){drawer(false);by("tabMenu").focus();}});

 /* ---------- banner ---------- */
 // Clips play only while they are on screen, and not at all for visitors who asked for less motion.
 if(!matchMedia("(prefers-reduced-motion: reduce)").matches&&"IntersectionObserver" in window){
  const seen=new IntersectionObserver(list=>{for(const x of list)x.isIntersecting?x.target.play().catch(()=>{}):x.target.pause();},{threshold:.25});
  document.querySelectorAll("[data-play]").forEach(v=>seen.observe(v));
 }
 by("sound").onclick=()=>{const v=by("kitVideo"),on=v.muted;v.muted=!on;if(on){v.currentTime=0;v.play().catch(()=>{});}by("sound").setAttribute("aria-pressed",String(on));set("sound",on?"Mute":"Sound");};
 const size=n=>n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+" MB":Math.round(n/1e3)+" KB";
 const ABOUT={mov:"Transparent. Lay it over your clip in CapCut, Premiere or DaVinci.",mp4:"On green. For editors that can’t open the MOV: remove the green with chroma key."};
 call("/api/partners").then(d=>{const b=d.banners[0];if(!b)return;
  by("files").replaceChildren(...["mov","mp4"].filter(k=>b[k]).map(k=>{const f=el("div",null,"file"),n=el("b",k.toUpperCase()),a=el("a","Download",k==="mov"?"cta":"pill");
   n.append(el("small",size(b[k].size)));a.href=b[k].url;a.download="";a.setAttribute("aria-label","Download "+k.toUpperCase());f.append(n,a,el("p",ABOUT[k]));return f;}));}).catch(()=>{});
 if(new URLSearchParams(location.search).get("login")){set("error","Steam sign-in did not work. Try again.");history.replaceState(null,"",location.pathname);load().then(()=>{if(!data)show("error",true);});}else load();
 // back on this tab: views may have been counted meanwhile (never while a form is open)
 document.addEventListener("visibilitychange",()=>{if(!document.hidden&&data?.status&&!applying&&!editAddr)load();});
})();
