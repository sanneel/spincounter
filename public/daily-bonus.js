// Daily Bonus, opened from the sidebar: every 24 hours the player picks one of three packs.
// The pick is only for show: the server draws the prize (cents, straight to bonus; POST
// /api/promo/daily {choice}) and two more draws for the other packs. The page opens the
// picked pack, then the other two. A dot on the sidebar button shows when packs are ready.
(()=>{
 "use strict";
 // text with a $ amount gets the coin icon (coin.js: coins)
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const cents=c=>"$"+(c/100).toFixed(2);
 const pct=x=>(x*100<1?(x*100).toFixed(1):Math.round(x*100))+"%";
 const two=n=>String(n).padStart(2,"0");
 const left=ms=>{const s=Math.max(0,Math.ceil(ms/1000));return two(Math.floor(s/3600))+":"+two(Math.floor(s/60)%60)+":"+two(s%60);};
 let data=null,tick=0,busy=false;

 // three packs, same odds, different colours: the foil picture, the glow behind it and the chip's edge
 const PACKS=[{name:"Orange",art:"/assets/daily/pack-orange.avif",glow:"#ff7029",edge:["#ffc58f","#d98146"]},
  {name:"Violet",art:"/assets/daily/pack-violet.avif",glow:"#a63be0",edge:["#f0e6f5","#a392ad"]},
  {name:"Teal",art:"/assets/daily/pack-teal.avif",glow:"#14c2bd",edge:["#f2f5f5","#9aa5a6"]}];
 // The foil is a picture, cut along a zigzag so the top tears off. The chip and the words are drawn over it, so they stay
 // sharp at any size. The pictures load when the dialog opens (foil()).
 const TEAR=Array.from({length:27},(_,k)=>"L"+(130-k*5)+" "+(k%2?16.5:18.5)).join("");
 const packSvg=(i,edge)=>`<svg class="db-pack" viewBox="0 0 130 191" aria-hidden="true">
  <defs>
   <linearGradient id="dbEdge${i}" x2=".4" y2="1"><stop stop-color="${edge[0]}"/><stop offset="1" stop-color="${edge[1]}"/></linearGradient>
   <linearGradient id="dbPlate${i}" y2=".25"><stop stop-color="#8d9294"/><stop offset=".3" stop-color="#e9ebec"/><stop offset=".55" stop-color="#aeb3b5"/><stop offset=".8" stop-color="#dfe2e3"/><stop offset="1" stop-color="#8d9294"/></linearGradient>
   <linearGradient id="dbShine${i}"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".4"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
   <clipPath id="dbBody${i}"><path d="M130 191${TEAR}V191Z"/></clipPath>
   <clipPath id="dbTop${i}"><path d="M0 0H130${TEAR}Z"/></clipPath>
   <clipPath id="dbFoil${i}"><path d="M10 19H120L118 60V140L122 174H8L12 140V60Z"/></clipPath>
  </defs>
  <g class="db-body">
   <image width="130" height="191" clip-path="url(#dbBody${i})"/>
   <g clip-path="url(#dbFoil${i})"><rect class="db-shine" x="-80" y="15" width="46" height="165" fill="url(#dbShine${i})"/></g>
   <circle cx="65.8" cy="86.5" r="43.2" fill="#141313"/>
   <circle cx="65.8" cy="86.5" r="39.8" fill="none" stroke="url(#dbEdge${i})" stroke-width="6" pathLength="360" stroke-dasharray="21 24" stroke-dashoffset="10.5"/>
   <circle cx="65.8" cy="86.5" r="36.6" fill="#141212" stroke="#cfc6bd" stroke-opacity=".55" stroke-width=".6"/>
   <text x="66" y="93.8" class="db-pack-big" textLength="58" lengthAdjust="spacingAndGlyphs">DAILY</text>
   <text x="66.5" y="104.6" class="db-pack-small" textLength="52">BONUS</text>
   <rect x="14.7" y="139.7" width="102.5" height="19" rx="3" fill="url(#dbPlate${i})" stroke="#6b7072" stroke-width=".5"/>
   <text x="66" y="153.3" class="db-pack-label" textLength="91" lengthAdjust="spacingAndGlyphs">SPINCOUNTER</text>
  </g>
  <g class="db-top"><image width="130" height="191" clip-path="url(#dbTop${i})"/></g>
 </svg>`;
 const foil=()=>stages.forEach((b,i)=>b.querySelectorAll("image").forEach(x=>{if(!x.hasAttribute("href"))x.setAttribute("href",PACKS[i].art);}));
 const COIN=`<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="#ffbf48"/><circle cx="60" cy="60" r="56" fill="none" stroke="#b45309" stroke-width="4"/>
  <circle cx="60" cy="60" r="44" fill="none" stroke="#b45309" stroke-width="3" stroke-dasharray="6 6"/><path d="M28 38 A44 44 0 0 1 72 18" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="6" stroke-linecap="round"/></svg>`;

 // the dialog, built once
 const dlg=el("dialog","","db-dialog");dlg.setAttribute("aria-labelledby","dbTitle");
 const close=el("button","×","db-close");close.type="button";close.setAttribute("aria-label","Close");close.onclick=()=>dlg.close();
 const title=el("h2","Daily Bonus");title.id="dbTitle";
 const row=el("div","","db-packs");
 const stages=PACKS.map((p,i)=>{
  const b=el("button","","db-stage");b.type="button";b.style.setProperty("--glow",p.glow);b.setAttribute("aria-label","Open the "+p.name.toLowerCase()+" pack");
  b.innerHTML=packSvg(i,p.edge);const coin=el("div","","db-coin");coin.innerHTML=COIN;coin.append(el("b"));b.append(coin);
  b.onclick=()=>open(i);row.append(b);return b;
 });
 const status=el("p","","db-status"),action=el("div","","db-action"),rules=el("details","","db-rules");
 dlg.append(close,title,row,status,action,rules);
 const reset=()=>stages.forEach(b=>b.classList.remove("opened","opening","picked","other","dim"));
 dlg.addEventListener("click",e=>{if(e.target===dlg)dlg.close();});
 dlg.addEventListener("close",()=>{clearInterval(tick);reset();});

 function btn(text,onclick,href){const b=el(href?"a":"button",text,"db-btn");if(href)b.href=href;else{b.type="button";b.onclick=onclick;}return b;}
 function ready(){return Boolean(data?.signedIn&&data.daily?.on&&!data.daily.needsDeposit&&!data.daily.nextAt);}
 function dot(){document.querySelectorAll('[data-action="daily"]').forEach(b=>b.classList.toggle("db-ready",ready()));}
 // /api/promo for the whole page: the daily bonus and the promotions page share one copy, and asks
 // made at the same moment become one request. maxAge: how old (ms) a copy may be; forget() after a change.
 let promoReq=null,promoAt=0;
 window.spinPromoData=Object.assign((maxAge=0)=>{
  if(promoReq&&(!promoAt||Date.now()-promoAt<maxAge))return promoReq;
  promoAt=0;
  const req=promoReq=fetch("/api/promo",{credentials:"same-origin",cache:"no-store",headers:{accept:"application/json"}})
   .then(r=>r.ok?r.json():null).catch(()=>null)
   .then(d=>{if(promoReq===req){if(d)promoAt=Date.now();else promoReq=null;}return d;});
  return req;
 },{forget(){promoReq=null;}});
 async function load(maxAge=0){
  const d=await window.spinPromoData(maxAge);if(d)data=d;
  dot();
 }
 function drawRules(){
  rules.replaceChildren();if(!data?.daily)return;
  const d=data.daily,ol=el("ol");
  for(const t of ["Every 24 hours, pick one of three packs. Accounts that share a connection, payout address or ID share one pick a day.",
   ...(d.depositedOnly?["Open to accounts that have topped up."]:[]),
   "Every pack has the same odds (below). After your pack opens, the other two open too.",
   "Your prize is added to your bonus right away.",
   "Bonus money pays for SpinCounter (wheel) entries only, in whole dollars, never 1v1 or 5v5.",
   "Play "+d.wager+"× the bonus in wheel entries within "+d.days+" days. Then it becomes cash, up to "+d.cashCap+"× the bonus."])ol.append(el("li",t));
  const t=el("table");for(const p of [...d.prizes].sort((a,b)=>a.cents-b.cents)){const tr=el("tr");tr.append(el("td",cents(p.cents)),el("td",pct(p.chance)));t.append(tr);}
  rules.append(el("summary","Rules and odds"),ol,t);
 }
 function draw(){
  clearInterval(tick);
  const d=data?.daily,on=ready();
  stages.forEach(b=>{b.disabled=!on;b.classList.toggle("ready",on);b.classList.toggle("locked",!on);});
  action.replaceChildren();drawRules();
  if(!data||!d?.on){status.textContent="No daily bonus right now";return;}
  if(!data.signedIn){status.textContent="";action.append(btn("Sign in with Steam",null,"/auth/steam"));return;}
  if(d.needsDeposit){status.textContent="Unlocks with your first top up";action.append(btn("Top Up",null,"/wallet"));return;}
  if(d.nextAt){
   const upd=()=>{const ms=d.nextAt-Date.now();if(ms<=0){d.nextAt=0;draw();dot();return;}status.replaceChildren(el("span","Next pick in "),el("b",left(ms),"db-clock"));};
   upd();tick=setInterval(upd,1000);
   if(d.last)action.append(el("p","Your last pack: "+cents(d.last.cents),"db-note"));
   return;
  }
  status.textContent="Pick a pack";
 }
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function open(choice){
  if(busy||!ready())return;busy=true;
  stages.forEach((b,i)=>{b.disabled=true;b.classList.remove("ready");b.classList.add(i===choice?"picked":"dim");});
  stages[choice].classList.add("opening");status.textContent="Opening the "+PACKS[choice].name.toLowerCase()+" pack…";
  try{
   const [r]=await Promise.all([fetch("/api/promo/daily",{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify({choice})})
     .then(async x=>{const b=await x.json().catch(()=>({}));if(!x.ok)throw new Error(b.error||"HTTP "+x.status);return b;}),wait(900)]);
   const mine=stages[choice];
   mine.querySelector(".db-coin b").textContent="+"+cents(r.cents);
   mine.classList.remove("opening");mine.classList.add("opened");
   data={...data,...r.view,signedIn:true};window.spinPromoData.forget();dot();
   await wait(700);
   status.replaceChildren(el("span","You got "),el("b",cents(r.cents),"db-won"),el("span"," bonus"));
   // then the other two open, one after the other
   await wait(900);
   for(const [i,b] of stages.entries()){
    if(i===choice)continue;
    b.querySelector(".db-coin b").textContent=cents(r.packs[i]);
    b.classList.remove("dim");b.classList.add("other","opened");
    await wait(450);
   }
   const best=Math.max(...r.packs),beat=r.packs.map((c,i)=>i!==choice&&c>r.cents?i:-1).filter(i=>i>=0);
   if(beat.length){const k=beat.sort((a,b)=>r.packs[b]-r.packs[a])[0];
    status.replaceChildren(el("span","So close! The "+PACKS[k].name.toLowerCase()+" pack had "),el("b",cents(r.packs[k]),"db-won"));}
   else if(r.cents===best&&r.packs.filter(c=>c===best).length===1)status.replaceChildren(el("b","Best pick! ","db-won"),el("span","You got "+cents(r.cents)));
   action.replaceChildren(el("p","Bonus balance: "+cents(Math.round(data.bonus.balance*100)),"db-note"));
  }catch(x){reset();status.textContent=x.message;await load();setTimeout(draw,1500);}
  finally{busy=false;}
 }

 window.spinDaily={
  async open(){
   if(!dlg.isConnected)document.body.append(dlg);
   foil();reset();status.textContent="";action.replaceChildren();
   dlg.showModal();await load(5000);draw();
  },
 };
 document.addEventListener("DOMContentLoaded",()=>{load();setInterval(()=>{if(!dlg.open)load(5000);},60e3);});
})();
