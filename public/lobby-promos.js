// Promotions inside the lobby: #/promotions shows a card per promotion, #/promotions/<id> its page:
// a full-width banner, then the text, the call to action and the rules.
// app.js calls spinPromos.show(signedIn) whenever it draws the promotions page.
(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 // text with a $ amount gets the coin icon (coin.js: coins)
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const pct=x=>(x*100<1?(x*100).toFixed(1):Math.round(x*100))+"%";
 async function post(path,body){const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}
 const btn=(text,href,ghost)=>{const a=el("a",text,"promo-btn"+(ghost?" ghost":""));a.href=href;return a;};
 const signIn=()=>btn("Sign in with Steam","/auth/steam");

 const CATS=[["all","All"],["bonus","Bonuses"],["invite","Invite"],["cup","Tournaments"]];
 // Each promotion: banner art, category, card text (mark is the large word on it), and its page: lead text, call to action, rules.
 const PROMOS=[
  {id:"wheel",cat:"bonus",title:"Top Up wheel",art:"/assets/promo/promo-hero.avif",
   mark:p=>money(Math.max(...p.depositWheel.prizes.map(x=>x.amount))),
   on:p=>Boolean(p.depositWheel?.on),
   big:p=>"A spin for every "+money(p.depositWheel.minDeposit)+"+ top-up. Win up to "+money(Math.max(...p.depositWheel.prizes.map(x=>x.amount)))+" in bonus.",
   tag:p=>p.signedIn&&p.depositWheel.spins?p.depositWheel.spins+(p.depositWheel.spins===1?" spin ready":" spins ready"):null,
   lead:p=>{const w=p.depositWheel;return "Top up "+money(w.minDeposit)+" or more and the wheel is yours to spin. Every prize is a bonus for SpinCounter entries, from "+money(Math.min(...w.prizes.map(x=>x.amount)))+" up to "+money(Math.max(...w.prizes.map(x=>x.amount)))+". Up to "+w.maxPerDay+" spins every 24 hours.";},
   facts:p=>{const w=p.depositWheel;return [money(w.minDeposit)+"+ top-up","Up to "+w.maxPerDay+" spins a day","Play "+w.wager+"× in "+w.days+" days"];},
   cta:p=>wheelWidget(p),
   rules:p=>window.promoTerms(p,money).wheel,
   extra:p=>{const t=el("table","","promo-odds"),h=el("tr");h.append(el("th","Prize"),el("th","Chance"));t.append(h);
    for(const x of [...p.depositWheel.prizes].sort((a,b)=>a.amount-b.amount)){const tr=el("tr");tr.append(el("td",money(x.amount)+" bonus"),el("td",pct(x.chance)));t.append(tr);}
    return t;}},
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
 let turned=0;
 function wheelSvg(prizes){
  const n=prizes.length,step=360/n,r=100,ns="http://www.w3.org/2000/svg",top=Math.max(...prizes.map(p=>p.amount));
  const svg=document.createElementNS(ns,"svg");svg.setAttribute("viewBox","-110 -110 220 220");svg.setAttribute("class","wheel-svg");
  const g=document.createElementNS(ns,"g");g.setAttribute("class","wheel-rot");g.style.transform="rotate("+turned+"deg)";
  const pt=(deg,rad)=>{const a=(deg-90)*Math.PI/180;return [rad*Math.cos(a),rad*Math.sin(a)];};
  prizes.forEach((x,i)=>{
   const [x1,y1]=pt(i*step,r),[x2,y2]=pt((i+1)*step,r);
   const path=document.createElementNS(ns,"path");path.setAttribute("d","M0 0L"+x1+" "+y1+"A"+r+" "+r+" 0 0 1 "+x2+" "+y2+"Z");
   path.setAttribute("class","seg "+(i%2?"b":"a")+(x.amount===top?" top":""));g.append(path);
   const [tx,ty]=pt((i+.5)*step,70),t=document.createElementNS(ns,"text"),at=document.createElementNS(ns,"g");
   // the label turns against the wheel (turnWheel), so it is always upright
   at.setAttribute("transform","translate("+tx+" "+ty+")");t.setAttribute("class","wtext");t.style.transform="rotate("+-turned+"deg)";t.textContent=money(x.amount);at.append(t);g.append(at);
  });
  const hub=document.createElementNS(ns,"circle");hub.setAttribute("r","18");hub.setAttribute("class","hub");g.append(hub);
  const rim=document.createElementNS(ns,"circle");rim.setAttribute("r","103");rim.setAttribute("class","rim");
  const ptr=document.createElementNS(ns,"path");ptr.setAttribute("d","M-10 -114L10 -114L0 -92Z");ptr.setAttribute("class","ptr");
  svg.append(rim,g,ptr);return svg;
 }
 function turnWheel(svg,deg,transition){
  for(const x of svg.querySelectorAll(".wheel-rot,.wtext")){x.style.transition=transition;x.style.transform="rotate("+(x.classList.contains("wtext")?-deg:deg)+"deg)";}
 }
 function wheelWidget(p){
  const w=p.depositWheel,box=el("div","","promo-cta wheel-cta");
  const stage=el("div","","wheel-stage");stage.append(wheelSvg(w.prizes));
  const side=el("div","","wheel-side"),msg=el("p","","promo-note");
  if(!p.signedIn){side.append(el("b","Sign in to spin","wheel-count"),signIn());}
  else if(!w.spins){side.append(el("b","No spins yet","wheel-count"),el("p","Top up "+money(w.minDeposit)+" or more to get a spin.","promo-note"),btn("Top up "+money(w.minDeposit)+"+","/wallet"));}
  else{
   const go=el("button","Spin","promo-btn big");go.type="button";
   go.onclick=async()=>{
    go.disabled=true;msg.textContent="";
    try{
     const r=await post("/api/promo/spin",{}),step=360/w.prizes.length;
     // land the middle of the winning segment under the pointer, after a few full turns
     const target=360-(r.segment+.5)*step+(Math.random()-.5)*step*.6;
     turned+=360*6+((target-turned%360)+360)%360;
     turnWheel(stage,turned,"transform 4.6s cubic-bezier(.12,.6,.1,1)");
     setTimeout(()=>{msg.replaceChildren(window.coins("You won "+money(r.prize)+" in bonus."));msg.classList.add("win");setTimeout(()=>setData(r.view),1800);},4700);
    }catch(x){msg.textContent=x.message;go.disabled=false;}
   };
   side.append(el("b",w.spins+(w.spins===1?" spin ready":" spins ready"),"wheel-count"),go);
  }
  if(w.last?.length)side.append(el("p","Your last spins: "+w.last.map(x=>money(x.prize)).join(", "),"promo-note dim"));
  side.append(msg);
  box.append(stage,side);return box;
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
  const p=data,back=el("a","← Promotions","promo-back");back.href="#/promotions";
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
