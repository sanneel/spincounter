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

 // three packs, same odds, different colours: [light, main, dark, edge, ink]
 const PACKS=[{name:"Orange",c:["#ffb066","#ff7029","#c2410c","#ff8a3d","#ffd2a8"]},
  {name:"Violet",c:["#d8ccff","#8b5cf6","#5b21b6","#a78bfa","#ede9fe"]},
  {name:"Teal",c:["#a7f7ea","#14b8a6","#0f766e","#2dd4bf","#ccfbf1"]}];
 // a foil bag with a crimped top that tears off
 const packSvg=(i,[l,m,d,e,ink])=>`<svg class="db-pack" viewBox="0 0 200 270" aria-hidden="true">
  <defs>
   <linearGradient id="dbFoil${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${l}"/><stop offset=".35" stop-color="${m}"/><stop offset=".7" stop-color="${d}"/><stop offset="1" stop-color="${e}"/></linearGradient>
   <linearGradient id="dbShine${i}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
   <pattern id="dbCrimp${i}" width="6" height="22" patternUnits="userSpaceOnUse"><rect width="3" height="22" fill="#00000038"/></pattern>
   <clipPath id="dbBody${i}"><path d="M18 40 Q100 30 182 40 L188 236 Q100 246 12 236Z"/></clipPath>
  </defs>
  <g class="db-body">
   <path d="M18 40 Q100 30 182 40 L188 236 Q100 246 12 236Z" fill="url(#dbFoil${i})"/>
   <g clip-path="url(#dbBody${i})">
    <path d="M100 138 L30 40 L60 40Z M100 138 L140 40 L170 40Z M100 138 L188 120 L188 150Z M100 138 L12 160 L12 190Z M100 138 L80 246 L120 246Z" fill="#fff" opacity=".12"/>
    <rect class="db-shine" x="-120" y="30" width="70" height="230" fill="url(#dbShine${i})" transform="skewX(-18)"/>
   </g>
   <circle cx="100" cy="122" r="44" fill="#0b0b0b" opacity=".88"/>
   <circle cx="100" cy="122" r="44" fill="none" stroke="${ink}" stroke-width="3" stroke-dasharray="10 7"/>
   <text x="100" y="117" class="db-pack-big">DAILY</text>
   <text x="100" y="139" class="db-pack-small" fill="${ink}">BONUS</text>
   <rect x="38" y="186" width="124" height="30" rx="5" fill="#f4efe9"/>
   <text x="100" y="206" class="db-pack-label">SPINCOUNTER</text>
   <path d="M12 230 Q100 240 188 230 L190 254 Q100 262 10 254Z" fill="${d}"/>
   <path d="M12 230 Q100 240 188 230 L190 254 Q100 262 10 254Z" fill="url(#dbCrimp${i})"/>
  </g>
  <g class="db-top">
   <path d="M16 14 Q100 6 184 14 L182 40 Q100 30 18 40Z" fill="${d}"/>
   <path d="M16 14 Q100 6 184 14 L182 40 Q100 30 18 40Z" fill="url(#dbCrimp${i})"/>
   <path d="M18 40 L26 35 L34 41 L42 35 L50 41 L58 35 L66 41 L74 35 L82 41 L90 35 L98 41 L106 35 L114 41 L122 35 L130 41 L138 35 L146 41 L154 35 L162 41 L170 35 L178 41 L182 40" fill="none" stroke="${ink}" stroke-width="1.5"/>
  </g>
 </svg>`;
 const COIN=`<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="#ffbf48"/><circle cx="60" cy="60" r="56" fill="none" stroke="#b45309" stroke-width="4"/>
  <circle cx="60" cy="60" r="44" fill="none" stroke="#b45309" stroke-width="3" stroke-dasharray="6 6"/><path d="M28 38 A44 44 0 0 1 72 18" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="6" stroke-linecap="round"/></svg>`;

 // the dialog, built once
 const dlg=el("dialog","","db-dialog");dlg.setAttribute("aria-labelledby","dbTitle");
 const close=el("button","×","db-close");close.type="button";close.setAttribute("aria-label","Close");close.onclick=()=>dlg.close();
 const title=el("h2","Daily Bonus");title.id="dbTitle";
 const row=el("div","","db-packs");
 const stages=PACKS.map((p,i)=>{
  const b=el("button","","db-stage");b.type="button";b.style.setProperty("--glow",p.c[1]);b.setAttribute("aria-label","Open the "+p.name.toLowerCase()+" pack");
  b.innerHTML=packSvg(i,p.c);const coin=el("div","","db-coin");coin.innerHTML=COIN;coin.append(el("b"));b.append(coin);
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
   ...(d.depositedOnly?["Open to accounts that have made a deposit."]:[]),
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
  if(!data||!d?.on){status.textContent="There is no daily bonus right now.";return;}
  if(!data.signedIn){status.textContent="Sign in and pick a pack of coins every 24 hours.";action.append(btn("Sign in with Steam",null,"/auth/steam"));return;}
  if(d.needsDeposit){status.textContent="Make your first deposit to unlock a free pick every 24 hours.";action.append(btn("Deposit",null,"/wallet"));return;}
  if(d.nextAt){
   const upd=()=>{const ms=d.nextAt-Date.now();if(ms<=0){d.nextAt=0;draw();dot();return;}status.replaceChildren(el("span","Next pick in "),el("b",left(ms),"db-clock"));};
   upd();tick=setInterval(upd,1000);
   if(d.last)action.append(el("p","Your last pack: "+cents(d.last.cents),"db-note"));
   return;
  }
  status.textContent="Pick a pack. Only one opens for you.";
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
   else if(r.cents===best&&r.packs.filter(c=>c===best).length===1)status.replaceChildren(el("b","Best pick! ","db-won"),el("span","You got "+cents(r.cents)+", the top pack today."));
   action.replaceChildren(el("p","Bonus balance: "+cents(Math.round(data.bonus.balance*100))+". Come back tomorrow and pick again.","db-note"));
  }catch(x){reset();status.textContent=x.message;await load();setTimeout(draw,1500);}
  finally{busy=false;}
 }

 window.spinDaily={
  async open(){
   if(!dlg.isConnected)document.body.append(dlg);
   reset();status.textContent="";action.replaceChildren();
   dlg.showModal();await load(5000);draw();
  },
 };
 document.addEventListener("DOMContentLoaded",()=>{load();setInterval(()=>{if(!dlg.open)load(5000);},60e3);});
})();
