// Promotions inside the lobby: #/promotions shows a card per promotion, #/promotions/<id> its page:
// a full-width banner, then the text, the call to action and the rules.
// app.js calls spinPromos.show(signedIn) whenever it draws the promotions page.
(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 // text with a $ amount gets the coin icon (coin.js: coins)
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 // with cents where there are any: $50, $1.50
 const money2=n=>"$"+Number(n).toLocaleString("en-US",{minimumFractionDigits:n%1?2:0,maximumFractionDigits:2});
 const topPrize=p=>Math.max(...p.depositWheel.prizes.map(x=>x.percent));
 const pct=x=>Number((x*100).toFixed(x<.001?2:1))+"%";
 async function post(path,body){const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}
 const btn=(text,href,ghost)=>{const a=el("a",text,"promo-btn"+(ghost?" ghost":""));a.href=href;return a;};
 // the same without the coin icon: "$20" stays as it is written (coin.js looks for "$1" in one piece)
 const plain=(tag,text,cls)=>{const n=document.createElement(tag);n.append(...String(text).split(/(?<=\$)/));if(cls)n.className=cls;return n;};
 const signIn=()=>btn("Sign in with Steam","/auth/steam");

 const CATS=[["all","All"],["bonus","Bonuses"],["invite","Invite"],["cup","Tournaments"]];
 // Each promotion: banner art, category, card text (mark is the large word on it), and its page: lead text, call to action, rules.
 const PROMOS=[
  {id:"wheel",cat:"bonus",title:"Deposit bonus",art:"/assets/promo/deposit-card.avif",
   mark:p=>topPrize(p)+"%",
   on:p=>Boolean(p.depositWheel?.on),
   big:p=>"Deposit "+p.depositWheel.minDeposit+" USD or more, play it, spin",
   tag:p=>p.signedIn&&p.depositWheel.spins?p.depositWheel.spins+(p.depositWheel.spins===1?" spin ready":" spins ready"):null,
   page:p=>wheelPage(p)},
  {id:"welcome",cat:"bonus",title:"Welcome bonus",art:"/assets/promo/topup-mask.avif",
   mark:p=>"+"+p.firstDeposit.percent+"%",
   on:p=>p.firstDeposit.on&&p.realMoney,
   big:p=>p.firstDeposit.percent+"% of your first top-up, up to "+money(p.firstDeposit.cap),
   tag:p=>!p.signedIn?null:p.bonus.offer&&p.bonus.offer.kinds.includes("first-deposit")?"Running":p.firstDeposit.optedIn&&p.firstDeposit.available?"Opted in":p.firstDeposit.available?null:"Used",
   lead:p=>{const f=p.firstDeposit;return "Opt in before your first top-up and get "+f.percent+"% of it as a bonus, up to "+money(f.cap)+". The bonus pays for SpinCounter wheel entries; play them "+f.wager+"× and they become cash.";},
   facts:p=>{const f=p.firstDeposit;return ["Up to "+money(f.cap),"Wheel entries only","Play "+f.wager+"× in "+f.days+" days"];},
   cta:p=>{
    const f=p.firstDeposit,box=el("div","","promo-cta");
    if(!p.signedIn){box.append(signIn());return box;}
    if(p.bonus.offer?.kinds.includes("first-deposit")){const o=p.bonus.offer,m=el("div","","promo-meter"),i=el("i");i.style.width=Math.round(100*(o.wagerTotal-o.wagerLeft)/o.wagerTotal)+"%";m.append(i);
     box.append(el("p",money(p.bonus.balance)+" bonus · "+money(o.wagerLeft)+" of wheel entries left by "+new Date(o.expires).toLocaleDateString(),"promo-note"),m);return box;}
    if(!f.available){box.append(el("p","This account already topped up or had this bonus.","promo-note"));return box;}
    const l=el("label","","promo-check"),c=el("input");c.type="checkbox";c.checked=f.optedIn;
    c.onchange=async()=>{try{setData(await post("/api/promo/optin",{offer:"first-deposit",on:c.checked}));}catch(x){alert(x.message);c.checked=!c.checked;}};
    l.append(c,el("span","Opt me in for my first top-up"));
    box.append(l,btn(f.optedIn?"Top up now":"Top Up","/wallet"));return box;
   },
   rules:p=>window.promoTerms(p,money).bonus},
  {id:"invite",cat:"invite",title:"Invite friends",art:"/assets/promo/invite.avif",
   mark:p=>p.referral.share+"%",
   on:p=>Boolean(p.referral),
   big:p=>p.referral.share+"% of the house edge on your friends' wheel entries",
   tag:p=>p.signedIn&&p.referral.friends?p.referral.friends+(p.referral.friends===1?" friend":" friends"):null,
   lead:p=>{const r=p.referral;return "Share your link. For "+r.days+" days you earn "+r.share+"% of what the house keeps on average from each friend's wheel entries, and your friend gets "+money(r.friendBonus)+" in bonus on their first top-up.";},
   facts:p=>{const r=p.referral;return ["For "+r.days+" days per friend","New accounts only","Paid as cash"];},
   cta:p=>{
    const r=p.referral,box=el("div","","promo-cta");
    if(!p.signedIn){box.append(signIn());return box;}
    const link=location.origin+"/r/"+r.code,row=el("div","","promo-link"),copy=el("button","Copy link","promo-btn");copy.type="button";
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(link);copy.textContent="Copied";setTimeout(()=>copy.textContent="Copy link",1500);}catch{}};
    row.append(el("code",link),copy);
    const stats=el("div","","promo-stats");
    for(const [k,v] of [["Friends",r.friends],["Playing",r.active],["To be paid",money(r.open)],["Paid",money(r.paid)]]){const d=el("div");d.append(el("small",k),el("b",String(v)));stats.append(d);}
    box.append(row,stats);return box;
   },
   rules:p=>window.promoTerms(p,money).invite},
  {id:"cup",cat:"cup",title:"5v5 Cup",name:"Team cup",art:"/assets/promo/cup.avif",soon:true,
   mark:()=>"5v5",
   on:()=>true,
   big:()=>"Squads, a bracket and a prize pool",
   tag:()=>"Not open yet",
   lead:()=>"Bring a squad of five. Teams play a knockout bracket for a prize pool. Dates, entry and prizes are announced in the lobby.",
   facts:()=>["5v5","Bracket","FACEIT levels apply"],
   cta:()=>{const box=el("div","","promo-cta");const b=el("span","Not open yet","promo-btn off");box.append(b);return box;},
   rules:()=>["Rules, dates and prizes are published here before the cup opens."]},
 ];

 /* ---------- the deposit wheel ---------- */
 const NS="http://www.w3.org/2000/svg";
 const svgEl=(tag,attrs,...kids)=>{const n=document.createElementNS(NS,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);n.append(...kids);return n;};
 const pt=(deg,rad)=>{const a=(deg-90)*Math.PI/180;return (rad*Math.cos(a)).toFixed(2)+" "+(rad*Math.sin(a)).toFixed(2);};
 // a piece of a ring, from one angle and radius to the other
 const ringPart=(a,b,r1,r2)=>"M"+pt(a,r2)+"A"+r2+" "+r2+" 0 0 1 "+pt(b,r2)+"L"+pt(b,r1)+"A"+r1+" "+r1+" 0 0 0 "+pt(a,r1)+"Z";
 const ORANGE=["#d9590d","#ff8f3c","#dd5f12","#ff7a2c"],DARK=["#1a1a1a","#3a3a3a","#1f1f1f","#303030"],PLATES=18;
 let turned=0,pick=50;
 // The first prize stands under the pointer, the others follow clockwise. Labels are drawn by setLabels.
 function makeWheel(prizes){
  const n=prizes.length,step=360/n,stage=el("div","","wheel-stage"),disc=el("div","","wheel-rot");
  const tint=prizes.map((x,i)=>{const c=i%2?DARK:ORANGE;return [0,.38,.72,1].map((f,k)=>c[k]+" "+((i+f)*step).toFixed(2)+"deg").join(",");});
  disc.style.background="conic-gradient(from "+-step/2+"deg,"+tint.join(",")+")";
  const face=svgEl("svg",{viewBox:"-100 -100 200 200","aria-hidden":"true"});
  prizes.forEach((x,i)=>{
   const [tx,ty]=pt(i*step,66).split(" "),t=svgEl("g",{class:"wtext"},svgEl("text",{transform:"scale(.76 1.12)"})),seg=svgEl("g",{class:"seg "+(i%2?"b":"a")});
   seg.append(svgEl("path",{d:"M0 0L"+pt((i-.5)*step,100)+"A100 100 0 0 1 "+pt((i+.5)*step,100)+"Z"}),svgEl("g",{transform:"translate("+tx+" "+ty+")"},t));face.append(seg);
  });
  disc.append(face);
  const rim=svgEl("svg",{viewBox:"-120 -120 240 240",class:"wheel-rim","aria-hidden":"true"});
  for(let i=0;i<PLATES;i++){
   const at=(i+.5)*360/PLATES,[x,y]=pt(at,109).split(" "),bulb=svgEl("circle",{cx:x,cy:y,r:1.7,class:"bulb"});
   bulb.style.animationDelay=(i*.1-1.8).toFixed(1)+"s";
   rim.append(svgEl("path",{d:ringPart(at-5.8,at+5.8,103.5,114.5),class:"plate"}),bulb);
  }
  const hub=el("div","","wheel-hub");hub.append(el("i"));
  const ptr=svgEl("svg",{viewBox:"0 0 40 60",class:"wheel-ptr","aria-hidden":"true"},svgEl("path",{d:"M2 2H38L33.5 33 20 58 6.5 33Z"}),svgEl("circle",{cx:20,cy:15,r:5.5}));
  stage.append(rim,disc,hub,ptr);turnWheel(stage,turned,"none");return stage;
 }
 // of: the deposit, in dollars, that the prizes are a percent of
 function setLabels(stage,prizes,of){
  stage.querySelectorAll(".wtext text").forEach((t,i)=>{const s=money2(prizes[i].percent*of/100);t.textContent=s;t.classList.toggle("long",s.length>4);});
  stage.setAttribute("role","img");stage.setAttribute("aria-label","Prizes for a $"+of+" deposit: "+prizes.map(x=>money2(x.percent*of/100)).join(", "));
 }
 // the labels turn against the wheel, so they are always upright
 function turnWheel(stage,deg,transition){
  for(const x of stage.querySelectorAll(".wheel-rot,.wtext")){x.style.transition=transition;x.style.transform="rotate("+(x.classList.contains("wtext")?-deg:deg)+"deg)";}
 }
 // while the wheel turns, every border that passes knocks the pointer
 function knock(stage,step){
  const disc=stage.querySelector(".wheel-rot"),ptr=stage.querySelector(".wheel-ptr");let last=null,bent=0;
  const frame=()=>{
   if(!stage.classList.contains("turning")||!stage.isConnected){ptr.style.transform="";return;}
   const m=new DOMMatrix(getComputedStyle(disc).transform),at=Math.floor(((Math.atan2(m.b,m.a)*180/Math.PI+360)%360+step/2)/step);
   bent=last!==null&&at!==last?-20:bent*.84;last=at;ptr.style.transform="rotate("+bent.toFixed(1)+"deg)";requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
 }
 const shortDay=at=>new Date(at).toLocaleDateString("en-GB",{day:"numeric",month:"short"});
 function wheelPage(p){
  const w=p.depositWheel,prizes=w.prizes,step=360/prizes.length,ready=p.signedIn&&w.spins>0,playing=p.signedIn&&!ready&&w.playing;
  const banner=el("div","","promo-banner dep-banner"),img=el("img");
  img.src="/assets/promo/deposit-bonus.avif";img.srcset="/assets/promo/deposit-bonus-800.avif 800w, /assets/promo/deposit-bonus.avif 1332w";img.sizes="(max-width:760px) 130vw, 80vw";img.alt="Deposit bonus";banner.append(img);
  // before a deposit the player can look at the prizes of different ones
  const sums=[...new Set([w.minDeposit,50,w.cap])].filter(n=>n>=w.minDeposit&&n<=w.cap).sort((a,b)=>a-b);
  if(!sums.includes(pick))pick=sums.at(-1);
  const of=()=>ready?w.of:playing?Math.min(w.cap,playing.deposit):pick,paid=()=>playing?playing.deposit:of();
  const at=ready?3:playing?2:1,steps=el("ol","","dep-steps"),names=[()=>"Deposit $"+paid(),()=>"Play $"+paid(),()=>"Spin for a bonus"];
  const play=el("section","","dep-play"),stage=makeWheel(prizes),msg=el("p","","dep-msg"),under=el("p","","dep-under");msg.setAttribute("role","status");
  const odds=el("table","","promo-odds");
  let go;
  function label(){
   steps.replaceChildren(...names.map((name,i)=>{
    const li=el("li","",i+1<at?"done":i+1===at?"now":"");if(i+1===at)li.setAttribute("aria-current","step");
    // the line after step 2 fills while the deposit is being played
    const bar=el("i"),part=i+1<at?1:0;bar.style.setProperty("--part",i===1&&playing?(playing.deposit-playing.left)/playing.deposit:part);
    li.append(el("b",i+1<at?"✓":String(i+1)),plain("span",name()));if(i<2)li.append(bar);return li;
   }));
   setLabels(stage,prizes,of());
   if(go?.dataset.pay)go.replaceChildren(...plain("span","Deposit $"+pick).childNodes);
   const head=el("tr");head.append(el("th","Prize"),el("th","Share"),el("th","Chance"));
   odds.replaceChildren(head,...[...prizes].sort((a,b)=>a.percent-b.percent).map(x=>{const tr=el("tr");tr.append(plain("td",money2(x.percent*of()/100)),el("td",x.percent+"% of $"+of()),el("td",pct(x.chance)));tr.children[1].replaceChildren(...plain("span",x.percent+"% of $"+of()).childNodes);return tr;}));
  }
  play.append(steps,stage);
  if(!ready&&!playing&&sums.length>1){
   const row=el("div","","dep-sums");row.setAttribute("role","group");row.setAttribute("aria-label","Deposit");
   for(const n of sums){const b=plain("button","$"+n);b.type="button";b.setAttribute("aria-pressed",String(n===pick));
    b.onclick=()=>{pick=n;for(const x of row.children)x.setAttribute("aria-pressed",String(x===b));stage.classList.remove("swap");void stage.offsetWidth;stage.classList.add("swap");label();};row.append(b);}
   play.append(row);
  }
  if(!p.signedIn){go=el("a","Sign in with Steam","dep-go");go.href="/auth/steam";}
  else if(ready){go=el("button","Spin","dep-go");go.type="button";go.onclick=spin;stage.classList.add("ready");stage.onclick=()=>go.click();under.append(w.spins+(w.spins===1?" spin available":" spins available"));}
  else if(playing){go=el("a","Play","dep-go");go.href="#/";under.append(...plain("span","$"+(playing.deposit-playing.left)+" of $"+playing.deposit+" played, until "+shortDay(playing.expires)).childNodes);}
  else{go=el("button","","dep-go");go.type="button";go.dataset.pay="1";go.onclick=()=>window.spinDeposit?.open(null,pick);under.append("0 spins available");}
  async function spin(){
   if(go.disabled)return;go.disabled=true;msg.textContent="";
   try{
    const r=await post("/api/promo/spin",{});
    // land the winning prize under the pointer, after a few full turns
    const target=-r.segment*step+(Math.random()-.5)*step*.7;
    turned+=360*6+((target-turned)%360+360)%360;
    stage.classList.remove("ready");stage.classList.add("turning");under.textContent=w.spins-1+(w.spins===2?" spin available":" spins available");turnWheel(stage,turned,"transform 4.6s cubic-bezier(.12,.6,.1,1)");knock(stage,step);
    setTimeout(()=>{
     stage.classList.remove("turning");stage.classList.add("won");stage.querySelectorAll(".seg")[r.segment]?.classList.add("hit");
     msg.replaceChildren(...plain("span","You won a $"+money2(r.prize).slice(1)+" bonus").childNodes);
     window.spinRefresh?.();setTimeout(()=>setData(r.view),3200);
    },4700);
   }catch(x){msg.textContent=x.message;go.disabled=false;}
  }
  play.append(msg,go,under);
  if(w.last?.length)play.append(plain("p","Your last spins: "+w.last.map(x=>money2(x.prize)).join(", "),"dep-under"));
  label();
  const rules=el("section","","dep-rules"),list=el("ol");
  list.append(...window.promoTerms(p,money).wheelShort.map(t=>plain("li",t)));rules.append(el("h2","Rules"),list);
  const fold=(name,...kids)=>{const d=el("details","","dep-fold"),box=el("div");box.append(...kids);d.append(el("summary",name),box);return d;};
  const terms=el("ol");terms.append(...window.promoTerms(p,money).wheel.map(t=>plain("li",t)));
  return [el("h1","Deposit bonus","sr-only"),banner,play,rules,fold("Prizes and odds",odds),fold("Full terms",terms)];
 }

 /* ---------- list and pages ---------- */
 let data=null,loadedAt=0,loading=false,signedWas=null,key="",cat="all";
 function setData(view){data={signedIn:true,realMoney:data?.realMoney,...view};loadedAt=Date.now();key="";window.spinPromoData.forget();draw();}
 // shares the daily bonus's copy when it is under 30 s old (daily-bonus.js)
 async function load(maxAge){
  loading=true;
  const d=await window.spinPromoData(maxAge);
  if(d){data=d;loadedAt=Date.now();key="";}
  loading=false;draw();
 }
 function art(d,cls){
  const box=el("div","",cls+(d.soon?" soon":""));
  const img=el("img");img.alt="";img.loading="lazy";img.src=d.art;box.append(img);
  const t=data&&d.tag(data);if(t)box.append(el("span",t,"promo-tag"));
  return box;
 }
 function card(d){
  const a=el("a","","promo-card");a.href="#/promotions/"+d.id;
  const text=el("div","","promo-text");
  text.append(el("b",d.mark(data),"promo-mark"),el("h2",d.name||d.title),el("p",d.big(data),"promo-line"));
  a.append(art(d,"promo-art"),text);
  return a;
 }
 function page(d){
  const p=data;
  if(d.page){by("promosDetail").replaceChildren(...d.page(p));return;}
  const back=el("a","← Promotions","promo-back");back.href="#/promotions";
  const body=el("div","","promo-body");
  const facts=el("ul","","promo-facts");facts.append(...d.facts(p).map(f=>el("li",f)));
  body.append(el("h1",d.title,"x promo-title"),el("p",d.lead(p),"promo-lead"),facts,d.cta(p));
  const rules=el("section","","promo-rules"),ol=el("ol");ol.append(...d.rules(p).map(t=>el("li",t)));
  rules.append(el("h2","Rules"),ol);if(d.extra)rules.append(d.extra(p));
  body.append(rules);
  by("promosDetail").replaceChildren(back,art(d,"promo-banner"),body);
 }
 function draw(){
  if(!data)return;
  const id=location.hash.match(/^#\/promotions\/(\w+)/)?.[1],d=id&&PROMOS.find(x=>x.id===id&&x.on(data));
  const k=(d?d.id:"list")+"|"+cat+"|"+loadedAt;
  if(k===key)return;key=k;
  by("promosList").hidden=Boolean(d);by("promosDetail").hidden=!d;
  if(d){page(d);return;}
  const live=PROMOS.filter(x=>x.on(data));if(cat!=="all"&&!live.some(x=>x.cat===cat))cat="all";
  by("promosFilter").replaceChildren(...CATS.filter(([c])=>c==="all"||live.some(x=>x.cat===c)).map(([c,label])=>{const b=el("button",label);b.type="button";b.setAttribute("aria-pressed",String(c===cat));b.onclick=()=>{cat=c;key="";draw();};return b;}));
  const list=PROMOS.filter(x=>x.on(data)&&(cat==="all"||x.cat===cat));
  by("promosGrid").replaceChildren(...(list.length?list.map(card):[el("p","Nothing here right now.","promo-empty")]));
 }
 window.spinPromos={show(signedIn){
  let maxAge=30e3;
  // signing in or out changes what the page shows: ask again (not on the first show)
  if(signedIn!==signedWas){if(signedWas!==null)maxAge=0;signedWas=signedIn;loadedAt=0;}
  if(!loading&&Date.now()-loadedAt>30e3)load(maxAge);
  draw();
 }};
})();
