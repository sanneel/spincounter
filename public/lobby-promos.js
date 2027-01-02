// Promotions inside the lobby: #/promotions shows a card per promotion, #/promotions/<id> its page:
// a full-width banner, then the text, the call to action and the rules.
// app.js calls spinPromos.show(signedIn) whenever it draws the promotions page.
(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 // text with a $ amount gets the coin icon (coin.js: coins)
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const btn=(text,href,ghost)=>{const a=el("a",text,"promo-btn"+(ghost?" ghost":""));a.href=href;return a;};
 const signIn=()=>btn("Sign in with Steam","/auth/steam");

 const num=n=>Number(n).toLocaleString("en-US");
 const meter=(n,goal)=>{const m=el("div","","promo-meter"),i=el("i");i.style.width=Math.min(100,100*n/goal)+"%";m.append(i);return m;};
 const crate=(c,cls)=>{const i=el("img","",cls);i.src="/assets/cases/"+c.id+".webp";i.alt="";i.loading="lazy";return i;};
 const freeCount=p=>Object.values(p.free||{}).reduce((a,b)=>a+b,0);
 // the button of a promotion that pays in cases: open what is waiting, or go and play
 function caseCta(p){
  if(!p.signedIn)return signIn();
  const id=Object.keys(p.free)[0],n=freeCount(p);
  return id?btn(n===1?"Open your free case":"Open your "+n+" free cases","#/cases/"+id):btn("Play","#/");
 }
 const leftText=ms=>{const h=Math.max(1,Math.ceil(ms/3600e3));return h>=48?Math.floor(h/24)+" days left":h+(h===1?" hour left":" hours left");};

 const CATS=[["all","All"],["play","Play and earn"],["invite","Invite"],["cup","Tournaments"]];
 // Each promotion: banner art, category, card text (mark is the large word on it), and its page: lead text, call to action, rules.
 const PROMOS=[
  {id:"missions",cat:"play",title:"Weekly missions",name:"Missions",art:"/assets/promo/missions.webp",
   mark:()=>"Weekly",
   on:p=>Boolean(p.missions?.on),
   big:p=>"Finish all three this week and open a "+p.missions.case.name+" case for free",
   tag:p=>!p.signedIn?null:p.missions.done?"Done this week":p.missions.list.filter(x=>x.done).length+" of 3 done",
   lead:p=>"Three missions every Monday. Finish all three before the week ends and a "+p.missions.case.name+" case is yours to open for free.",
   facts:p=>[leftText(p.missions.ends-Date.now()),"Entries of "+money(p.missions.minEntry)+" or more","Wins and losses count"],
   cta:p=>{
    const box=el("div","","promo-cta"),list=el("ol","","ms-list");
    for(const m of p.missions.list){
     const li=el("li","",m.done?"done":""),val=m.money?money(m.n)+" / "+money(m.goal):m.n+" / "+m.goal;
     const top=el("div");top.append(el("b",m.text),el("span",m.done?"Done":val));li.append(top,meter(m.n,m.goal));list.append(li);
    }
    const win=el("div","","ms-prize"),t=el("div");t.append(el("small",p.missions.done?"Earned this week":"All three give"),el("b",p.missions.case.name+" case"),caseCta(p));
    win.append(crate(p.missions.case),t);box.append(list,win);return box;
   },
   rules:p=>window.promoTerms(p,money).missions},
  {id:"ranks",cat:"play",title:"Ranks",art:"/assets/promo/ranks.webp",
   mark:()=>"Rank up",
   on:p=>Boolean(p.ranks?.on),
   big:p=>"A free case for every rank, from Silver to Global Elite",
   tag:p=>p.signedIn?p.ranks.list[p.ranks.rank].name:null,
   lead:()=>"Every match gives XP, won or lost. Climb from Silver I to The Global Elite: each new rank gives you a case to open for free, and the cases get better on the way up.",
   facts:p=>[p.ranks.perDollar.spin+" XP per 1 SD on SpinCounter",p.ranks.perDollar.duel+" XP per 1 SD on 1v1 and 5v5","Ranks never go down"],
   cta:p=>{
    const r=p.ranks,box=el("div","","promo-cta"),next=r.list[r.rank+1],now=r.list[r.rank];
    if(p.signedIn){
     const me=el("div","","rk-me"),t=el("div");t.append(el("small","Your rank"),el("b",now.name));me.append(t);
     if(next){t.append(meter(r.xp-now.need,next.need-now.need),el("span",num(next.need-r.xp)+" XP to "+next.name));me.append(crate(next.case));}else t.append(el("span",num(r.xp)+" XP. You are at the top."));
     box.append(me);
    }
    box.append(caseCta(p));return box;
   },
   extra:p=>{
    const ol=el("ol","","rk-list");
    p.ranks.list.forEach((x,i)=>{
     const li=el("li","",p.signedIn&&i===p.ranks.rank?"now":p.signedIn&&i<p.ranks.rank?"done":""),name=el("div");name.append(el("b",x.name),el("small",num(x.need)+" XP"));li.append(el("i",String(i+1)),name);
     if(x.case){const c=el("a","","rk-case");c.href="#/cases/"+x.case.id;c.append(crate(x.case),el("span",x.case.name));li.append(c);}
     ol.append(li);
    });
    return ol;
   },
   rules:p=>window.promoTerms(p,money).ranks},
  {id:"daily",cat:"cup",title:"Daily Champion",art:"/assets/banners/operator-ember.avif",href:"#/cup/DAILY",
   mark:()=>"Daily",
   on:()=>Boolean(window.spinCups?.daily()),
   big:()=>{const d=window.spinCups.daily();return "Free 1v1 cup"+(d.cup?", "+money(d.cup.prize)+" in prizes":"");},
   tag:()=>{const d=window.spinCups.daily(),x=d.champion;return x?window.spinCups.crowned(x.name+", "+x.days+(x.days===1?" day":" days")):null;},
   more:()=>{const c=window.spinCups.daily().cup;if(!c)return null;const p=el("p","","promo-next");
    if(c.state==="running")p.append("Running now");else {const s=el("span","Next cup in ");s.append(window.spinCups.countdown(c.starts));p.append(s);}
    p.append(el("span",c.me?.in?"You are in":"Sign up","promo-go"));return p;}},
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

 /* ---------- list and pages ---------- */
 let data=null,loadedAt=0,loading=false,signedWas=null,key="",cat="all";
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
  const t=data&&d.tag(data);if(t){const s=el("span","","promo-tag");s.append(t);box.append(s);}
  return box;
 }
 function card(d){
  const a=el("a","","promo-card");a.href=d.href||"#/promotions/"+d.id;
  const text=el("div","","promo-text");
  text.append(el("b",d.mark(data),"promo-mark"),el("h2",d.name||d.title),el("p",d.big(data),"promo-line"));
  const more=d.more?.();if(more)text.append(more);
  a.append(art(d,"promo-art"),text);
  return a;
 }
 function page(d){
  const p=data;
  const back=el("a","← Promotions","promo-back");back.href="#/promotions";
  const body=el("div","","promo-body");
  const facts=el("ul","","promo-facts");facts.append(...d.facts(p).map(f=>el("li",f)));
  body.append(el("h1",d.title,"x promo-title"),el("p",d.lead(p),"promo-lead"),facts,d.cta(p));
  const rules=el("section","","promo-rules"),ol=el("ol");ol.append(...d.rules(p).map(t=>el("li",t)));
  if(d.extra)body.append(d.extra(p));
  rules.append(el("h2","Rules"),ol);body.append(rules);
  by("promosDetail").replaceChildren(back,art(d,"promo-banner"),body);
 }
 function draw(){
  if(!data)return;
  const id=location.hash.match(/^#\/promotions\/(\w+)/)?.[1],d=id&&PROMOS.find(x=>x.id===id&&!x.href&&x.on(data));
  const k=(d?d.id:"list")+"|"+cat+"|"+loadedAt+"|"+(id?"":JSON.stringify(window.spinCups?.daily()??null));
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
