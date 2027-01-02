"use strict";
// Back office, the Cups tab: #cups is the list with the Daily Champion, #cups/<id> one cup. Uses admin.js's own helpers (window.bo).
(()=>{
 const {by,show,set,el,pts,when,lvl,get,post,ask,failNote,playerLink,rowAction,locked,tab}=window.bo;
 const many=(n,one,more)=>n+" "+(n===1?one:more||one+"s");
 const STATE={draft:"Draft",signup:"Sign-up",checkin:"Check-in",running:"Running",finished:"Finished",canceled:"Canceled",skipped:"Did not run"};
 const berlin=at=>new Date(at).toLocaleString("en-GB",{timeZone:"Europe/Berlin",weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
 const dayName=(d,o={weekday:"short",day:"numeric",month:"short"})=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",{...o,timeZone:"UTC"});
 const length=min=>min===null?"—":min<60?"about "+min+" min":"about "+Math.floor(min/60)+" h"+(min%60?" "+min%60+" min":"");
 const chip=(text,cls)=>el("span",text,"chip"+(cls?" "+cls:""));
 const stateChip=c=>chip(c.paused?"Paused":c.stuck?"Needs you":STATE[c.state],c.paused||c.stuck?"bad":c.state==="running"||c.state==="checkin"?"warn":c.state==="finished"||c.state==="signup"?"ok":"");
 const button=(text,cls,run)=>{const b=el("button",text,"btn "+cls);b.type="button";b.onclick=async()=>{b.disabled=true;await run();b.disabled=false;};return b;};
 const row=(...cells)=>{const tr=el("tr");tr.append(...cells.map(c=>{if(c?.tagName==="TD")return c;const td=el("td");if(c!==null&&c!==undefined)td.append(c);return td;}));return tr;};
 const num=v=>el("td",v,"num"),muted=v=>el("td",v,"muted");
 const empty=(text,n)=>{const td=el("td",text,"muted empty");td.colSpan=n;const tr=el("tr");tr.append(td);return tr;};
 let list=null,one=null,fixing=null,loading=false,drawn="";
 const openId=()=>location.hash.match(/^#cups\/([\w-]+)$/)?.[1]||null;
 async function load(){
  if(loading||locked()||tab()!=="cups")return;loading=true;
  const id=openId();
  try{if(id)one=await get("/api/admin/cup?id="+encodeURIComponent(id));if(!id||!list)list=await get("/api/admin/cups");}
  catch(e){failNote(e);if(id&&e.message!=="denied")location.hash="#cups";}
  loading=false;if(id!==openId())return load();draw();
 }
 // An action of the host. The answer of an action on a cup is that cup as it is now.
 async function act(what,payload){try{const out=await post("/api/admin/cups/"+what,payload);if(out?.id&&openId()===out.id)one=out;drawn="";await load();return out;}catch(e){failNote(e);return null;}}
 function draw(){
  const id=openId();show("cpList",!id);show("cpOne",Boolean(id));
  const waits=list?.cups.filter(c=>c.stuck).length||0;show("navCups",waits>0);set("navCups",waits);
  const key=JSON.stringify(id?[one,fixing]:list);if(key===drawn)return;drawn=key;
  if(id){if(one?.id===id)drawOne(one);}else if(list)drawList(list);
 }

 /* ---------- the list ---------- */
 function drawList(d){
  const x=d.daily,t=x.template;
  set("dcCost",pts(x.cost30));
  set("dcWhy",(t.on?"On, every day at "+t.time+" CET, "+t.size+" players, "+x.budget+" SD a day.":"Off.")+" Today it cost "+pts(x.costToday)+" SD."+(x.champion?" Champion: "+x.champion.name+", "+many(x.champion.days,"day")+".":" No champion yet."));
  by("dcActs").replaceChildren(button("Settings","",()=>dailyForm(d)),button(t.on?"Turn off":"Turn on",t.on?"ghost":"primary",async()=>{if(!t.on||await ask("Turn off the daily cup",{text:"The cup that is already open still runs, unless you skip its day. No new one opens.",ok:"Turn off"})!==null)await act("daily",{on:!t.on});}));
  by("dcDays").replaceChildren(...x.days.map(day=>{
   const li=el("li",undefined,"line-item cp-day"),what=el("div");
   what.append(el("b",dayName(day.day,{weekday:"long",day:"numeric",month:"short"})),el("small",day.skipped?"Skipped":day.state?STATE[day.state]:t.on?"Planned":"Off"));
   li.append(what);if(!day.fixed||day.state==="skipped"&&!day.fixed)li.append(button(day.skipped?"Undo":"Skip","sm",()=>act("skip",{day:day.day,on:!day.skipped})));
   return li;
  }));
  by("cpRows").replaceChildren(...(d.cups.length?d.cups.map(c=>{
   const name=el("button",c.name,"linkish");name.type="button";name.onclick=()=>{location.hash="#cups/"+c.id;};
   const cost=num(pts(c.cost+c.carriedIn)+" SD"),last=el("td",undefined,"acts");
   last.append(button("Open","sm",()=>{location.hash="#cups/"+c.id;}));
   return row(name,el("td",c.code,"strong"),muted(berlin(c.starts)),num(c.signed+" of "+c.size),cost,stateChip(c),last);
  }):[empty("No cups yet.",7)]));
  by("dcRows").replaceChildren(...(x.rows.length?x.rows.map(r=>{
   const bar=el("span",undefined,"cp-fill"),i=el("i"),last=el("td",undefined,"acts");i.style.width=Math.round(r.fill*100)+"%";bar.append(i,el("b",Math.round(r.fill*100)+"%"));
   last.append(button("Open","sm",()=>{location.hash="#cups/"+r.id;}));
   return row(el("td",dayName(r.day)+", "+r.time,"nowrap"),stateChip(r),num(r.seated+" of "+r.size),bar,num(r.state==="finished"?r.paid24:"—"),r.winner||r.note||"—",num(pts(r.cost)+" SD"),last);
  }):[empty("No daily cups yet.",8)]));
  const HOW={lost:"Lost the title match",missing:"Did not come to the title match",banned:"Banned"},champs=[...(x.champion?[{...x.champion,until:null}]:[]),...x.past];
  set("dcLongest",x.longest?"Longest run: "+x.longest.name+", "+many(x.longest.days,"day"):"");
  by("dcPast").replaceChildren(...(champs.length?champs.map(p=>row(el("td",p.name,"strong"),muted(dayName(p.since)),muted(p.until?dayName(p.until):"Now"),num(p.days),muted(p.until?HOW[p.how]||"—":"Champion"))):[empty("No champion yet.",5)]));
 }
 by("cpNew").onclick=()=>cupForm(null);

 /* ---------- one cup ---------- */
 const HOW={played:"Played",left:"Left the match",forfeit:"Did not show up",nobody:"Nobody came",bye:"No opponent",removed:"Removed",set:"Set by you"};
 const PAID={bounty:"Match won",rest:"Bounties nobody earned",crown:"Champion",boss:"Boss prize",day:"Winner of the day",title:"Title match"};
 function table(title,heads,rows,note){
  const a=el("article",undefined,"bo-list"),h=el("div",undefined,"list-head"),s=el("div",undefined,"scroll"),t=el("table",undefined,"bo-table"),tr=el("tr"),th=el("thead"),tb=el("tbody");
  h.append(el("h2",title));if(note)h.append(el("span",note,"muted small"));
  tr.append(...heads.map(x=>el("th",x.replace(/^#/,""),x.startsWith("#")?"num":"")));th.append(tr);tb.append(...rows);t.append(th,tb);s.append(t);a.append(h,s);return a;
 }
 function strip(rows){const dl=el("dl",undefined,"strip cp-strip");dl.append(...rows.map(([k,v,unit])=>{const d=el("div"),dd=el("dd");dd.append(el("span",String(v)));if(unit)dd.append(el("small",unit));d.append(el("dt",k),dd);return d;}));return dl;}
 const person=p=>{const s=el("span",undefined,"cp-who");if(p.level)s.append(lvl(p.level));s.append(playerLink(p.user,p.name));return s;};
 async function copy(text,b){const was=b.textContent;try{await navigator.clipboard.writeText(text);b.textContent="Copied";}catch{b.textContent="Could not copy";}setTimeout(()=>{b.textContent=was;},1600);}
 function drawOne(c){
  const head=el("header",undefined,"page-head"),names=el("div"),line=el("h1",c.name),acts=el("div",undefined,"row-actions cp-acts"),before=c.state==="draft"||c.state==="signup",over=["finished","canceled","skipped"].includes(c.state);
  const back=el("a","All cups","link");back.href="#cups";
  names.append(back,line,el("p",[c.code&&"Code "+c.code,dayName(c.date)+", "+c.time+" CET","first to "+c.cfg.firstTo,c.cfg.levels&&"FACEIT "+c.cfg.levels.min+" to "+c.cfg.levels.max,c.creator&&"creator "+c.creator.name+" ("+(c.creator.code||"no code")+")",c.boss&&"boss "+c.boss.name].filter(Boolean).join(" · "),"muted"));
  head.append(names,stateChip(c));
  if(c.state==="draft")acts.append(button("Open sign-up","primary",()=>act("open",{id:c.id})));
  if(before&&c.kind==="code")acts.append(button("Edit","",async()=>{list=await get("/api/admin/cups").catch(()=>list);cupForm(c);}));
  if(c.announcement){const a=button("Copy announcement","",()=>copy(c.announcement,a)),l=button("Copy link","",()=>copy(location.origin+"/cup/"+c.code,l));acts.append(a,l);}
  if(["signup","checkin","running"].includes(c.state))acts.append(button(c.paused?"Resume":"Pause",c.paused?"primary":"",()=>act("pause",{id:c.id,on:!c.paused})));
  if(!over)acts.append(button("Cancel cup","danger",async()=>{const why=await ask("Cancel "+c.name,{text:"Match prizes already won are paid, nothing else. This cannot be undone.",note:"Reason, players see it",ok:"Cancel the cup",bad:true});if(why!==null)await act("cancel",{id:c.id,reason:why});}));
  const out=[head,acts];
  if(c.note)out.push(el("p",c.note,"flag-note"));
  if(!over&&c.plan.warning)out.push(el("p",c.plan.warning,"flag-note bad"));
  const paid=c.paid.reduce((n,p)=>n+p.amount,0);
  if(over||c.state==="running"){
   const s=c.stats;
   out.push(strip([["Signed up",s.signed],["Checked in",s.checked],["Played",s.played],["New accounts",s.fresh],["First top-ups, 7 days",s.topped],["Revenge matches",s.revenges],["Prizes paid",pts(s.cost),"SD"],["Per new paying player",s.perTopped===null?"—":pts(s.perTopped),s.perTopped===null?"":"SD"]]));
  }else out.push(strip([["Cost",pts(c.cost+c.carriedIn),c.carriedIn?"SD, "+c.carriedIn+" carried in":"SD"],["Seats taken",c.players.length,"of "+c.size],["Waiting list",c.waiting.length],["Length on "+many(c.plan.servers,"server"),length(c.plan.minutes).replace("about ","")]]));
  if(c.rounds.length)out.push(table("Bracket",["Match","Players","State","Server","#Score",""],c.rounds.flatMap(r=>r.matches).map(m=>{
   const ps=el("span",undefined,"cp-pair");for(const [p,o] of [[m.a,m.b],[m.b,m.a]]){const s=p?person(p):el("span",m.state==="done"?"Empty seat":"To be decided","muted");if(m.winner&&p?.user===m.winner)s.classList.add("won");else if(m.state==="done"&&p&&o)s.classList.add("lost");ps.append(s);}
   const text=m.state==="done"?HOW[m.how]:m.stuck?"Failed 3 times. Replay it or set the result":m.state==="later"?"Later":m.state==="next"?(m.tries?"Failed, tries again in a minute":"Next"):m.state==="queued"?"Queue, number "+m.queuePos:m.state==="playing"?"Playing":m.joinLeft!==null?"Somebody is missing, "+Math.floor(m.joinLeft/60)+":"+String(m.joinLeft%60).padStart(2,"0")+" left":"Server is starting";
   const last=el("td",undefined,"acts"),key=c.id+m.key;
   if(m.canFix){
    if(fixing===key){
     if(m.state!=="next"||m.stuck)rowAction(last,"Replay","",async()=>{if(await ask("Replay this match",{text:m.state==="done"?"Its result is taken back. Matches of the same group that are being played start again too.":"The match starts again on a server.",ok:"Replay"})!==null){fixing=null;await act("replay",{id:c.id,match:m.key});}});
     for(const p of [m.a,m.b])rowAction(last,p.name+" won","",async()=>{const why=await ask(p.name+" wins",{text:m.label+", "+c.name,note:"Reason, for the log",ok:"Set the result"});if(why!==null){fixing=null;await act("result",{id:c.id,match:m.key,user:p.user,reason:why});}});
     rowAction(last,"Close","ghost",()=>{fixing=null;draw();});
    }else rowAction(last,"Fix","",()=>{fixing=key;draw();});
   }
   return row(el("td",m.label,"strong nowrap"),ps,el("td",text,m.stuck?"bad":m.state==="playing"?"ok":"muted"),el("td",m.address?(m.slot?"Server "+m.slot+", ":"")+m.address:"—","muted nowrap"),num(m.score||(m.live?m.live.join(" : "):"—")),last);
  })));
  const people=[...c.players.map(p=>[p,p.out?"Out":"In"]),...c.waiting.map((p,i)=>[p,"Waiting, "+(i+1)]),...c.removed.map(p=>[p,"Removed"])];
  out.push(table("Players",["Player","Seat","Check-in",...(c.kind==="daily"?["Paid match, 24 h"]:[]),""],people.length?people.map(([p,seat])=>{
   const last=el("td",undefined,"acts");
   if(!over&&!p.removed&&!p.out&&!(c.state==="running"&&seat.startsWith("Waiting"))){
    if(seat.startsWith("Waiting"))rowAction(last,"Move up","",()=>act("move-up",{id:c.id,user:p.user}));
    rowAction(last,"Remove","",async()=>{if(await ask("Remove "+p.name,{text:c.state==="running"?"The opponent goes through. That win pays no match prize.":"The player cannot sign up for this cup again.",ok:"Remove",bad:true})!==null)await act("remove",{id:c.id,user:p.user});});
   }
   const missing=c.state==="checkin"&&!p.checked&&!p.removed;
   return row(person(p),seat,el("td",p.checked?"Here":missing?"Missing":"—",p.checked?"ok":missing?"bad":"muted"),...(c.kind==="daily"?[muted(p.paid?"Yes":"No")]:[]),last);
  }):[empty("Nobody has signed up yet.",5)]));
  if(c.paid.length)out.push(table("Prizes paid",["When","Player","For","#SD"],[...c.paid].reverse().map(p=>row(muted(when(p.at)),playerLink(p.user,p.name),PAID[p.kind],num(pts(p.amount)))),pts(paid)+" SD in total"+(c.carriedOut?", "+c.carriedOut+" SD for a later cup":"")));
  if(c.announcement&&!over){const a=el("article",undefined,"bo-card");a.append(el("h2","Announcement"),Object.assign(el("textarea",undefined,"cp-text"),{value:c.announcement,readOnly:true,rows:c.announcement.split("\n").length+1,ariaLabel:"Announcement"}));out.push(a);}
  by("cpOne").replaceChildren(...out);
 }

 /* ---------- the forms ---------- */
 const box=by("cpForm"),fields=by("cpFields");
 box.addEventListener("click",e=>{if(e.target===box)box.close();});
 const input=(type,value,more={})=>Object.assign(el("input"),{type,value:value??"",autocomplete:"off",...more});
 const whole=(value,min,max)=>input("number",value,{min,max,step:1,inputMode:"numeric",required:true});
 function select(items,value){const s=el("select");for(const [v,label] of items){const o=el("option",label);o.value=v;s.append(o);}s.value=String(value??"");return s;}
 const field=(name,control,hint)=>{const l=el("label"),t=el("span",name);if(hint)t.append(el("small",hint));l.append(t,control);return l;};
 const levelItems=[...Array(10)].map((_,i)=>[String(i+1),String(i+1)]);
 function form(title,rows,f,{cost,save,ok}){
  const h=el("h2",title),sum=el("p","","cp-cost"),warn=el("p","","flag-note bad"),err=el("p","","error"),acts=el("div",undefined,"row-actions"),go=el("button",ok,"btn primary"),no=button("Cancel","ghost",()=>box.close());
  h.id="cpFormTitle";err.hidden=warn.hidden=true;err.setAttribute("role","alert");acts.append(go,no);fields.replaceChildren(h,...rows,sum,warn,err,acts);
  let asked=0;
  const refresh=async()=>{
   const mine=++asked,money=cost();sum.textContent=money+". Length: …";
   try{const p=await get("/api/admin/cups/plan?"+new URLSearchParams({size:f.size.value,firstTo:f.firstTo.value||7,region:f.region.value,extra:f.extra()?"1":"0"}));if(mine!==asked)return;sum.textContent=money+". Length: "+length(p.minutes)+" on "+many(p.servers,"server")+".";warn.hidden=!p.warning;warn.textContent=p.warning||"";}catch{}
  };
  fields.oninput=refresh;refresh();
  fields.onsubmit=async e=>{e.preventDefault();go.disabled=true;err.hidden=true;try{await save();box.close();}catch(x){if(x.message!=="denied"){err.textContent=x.message;err.hidden=false;err.scrollIntoView({block:"nearest"});}}go.disabled=false;};
  box.showModal();
 }
 // what both kinds of cup have
 function shared(d,cfg){
  const f={size:select(d.sizes.map(n=>[String(n),n+" players"]),cfg.size),firstTo:whole(cfg.firstTo,1,16),map:select(d.maps.map(m=>[m.id,m.name]),cfg.map),region:select([["","Any"],...d.regions.map(r=>[r,r.toUpperCase()])],cfg.region),min:select(levelItems,cfg.levels?.min||1),max:select(levelItems,cfg.levels?.max||10)};
  const levels=el("span",undefined,"cp-two");levels.append(f.min,el("i","to"),f.max);f.min.setAttribute("aria-label","Lowest FACEIT level");f.max.setAttribute("aria-label","Highest FACEIT level");
  return {f,rows:[field("Size",f.size),field("First to",f.firstTo,"Rounds to win a match"),field("Map",f.map,"Groups of four use the two-arena map"),...(d.regions.length>1?[field("Server region",f.region)]:[]),field("FACEIT level",levels)],
   values:()=>({size:Number(f.size.value),firstTo:f.firstTo.value,map:f.map.value,region:f.region.value,levels:{min:f.min.value,max:f.max.value}})};
 }
 function cupForm(c){
  const d=list,first=d.defaults[16],cfg=c?.cfg||{size:16,firstTo:7,map:"",region:"",levels:null,...first},{f,rows,values}=shared(d,cfg);
  const name=input("text",c?.name,{maxLength:60,required:true,placeholder:"Friday Cup"}),code=input("text",c?.code,{maxLength:16,placeholder:"Made for you",spellcheck:false}),day=input("date",c?.date||d.today,{required:true,min:d.today}),time=input("time",c?.time||"20:00",{required:true});
  const creator=select([["","Nobody"],...d.partners.map(p=>[p.user,p.name+" ("+p.code+")"])],cfg.creator),boss=input("text",c?.boss?.user,{maxLength:40,placeholder:"Name or SteamID64"}),bounty=whole(cfg.bounty,0,1000),crown=whole(cfg.crown,0,10000),prize=whole(cfg.boss,0,10000);
  const carry=select([["",c?.carriedIn?"Keep "+c.carriedIn+" SD":"Nothing"],...(c?.carriedIn?[["none","Give it back"]]:[]),...d.carries.filter(x=>x.id!==c?.id).map(x=>[x.id,x.amount+" SD from "+x.name])],"");
  // other sizes have other default prizes, until the host types their own
  let typed=Boolean(c);for(const n of [bounty,crown,prize])n.addEventListener("input",()=>{typed=true;});
  f.size.addEventListener("change",()=>{if(typed)return;const x=d.defaults[f.size.value];bounty.value=x.bounty;crown.value=x.crown;prize.value=x.boss;});
  f.extra=()=>boss.value.trim()!=="";
  const all=()=>Number(bounty.value)*(Number(f.size.value)-1)+Number(crown.value)+Number(prize.value),carried=()=>carry.value==="none"?0:carry.value?d.carries.find(x=>x.id===carry.value).amount:c?.carriedIn||0;
  form(c?"Edit "+c.name:"New cup",[field("Name",name),field("Cup code",code,"Leave empty and the site makes one"),field("Date, CET",day),field("Start, CET",time,"Check-in opens 20 minutes before"),...rows,
   field("Creator",creator,"Visitors get this partner's code"),field("Boss",boss,"Plays the champion at the end"),field("Match won, SD",bounty),field("Champion, SD",crown),field("Boss prize, SD",prize,"Without a boss it goes to the champion"),...(carry.options.length>1?[field("Carried boss money",carry)]:[])],f,
   {cost:()=>"Cost: "+pts(all())+" SD"+(carried()?" and "+carried()+" SD carried in":""),ok:c?"Save":"Save as draft",save:async()=>{
    const out=await post("/api/admin/cups/save",{...(c?{id:c.id}:{}),...values(),name:name.value,code:code.value,day:day.value,time:time.value,creator:creator.value,boss:boss.value,bounty:bounty.value,crown:crown.value,bossPrize:prize.value,...(carry.value?{from:carry.value==="none"?"":carry.value}:{})});
    list=null;one=out;drawn="";if(openId()===out.id)load();else location.hash="#cups/"+out.id;
   }});
 }
 function dailyForm(d){
  const t=d.daily.template,{f,rows,values}=shared(d,t),time=input("time",t.time,{required:true}),day=whole(t.day,0,1000),title=whole(t.title,0,1000),min=whole(t.min,2,32);f.extra=()=>true;
  form("Daily Champion",[field("Start, CET",time,"A cup already open for today keeps its time"),...rows,field("Smallest number of players",min,"With fewer it does not run that day"),field("Winner of the day, SD",day),field("Title match, SD",title)],f,
   {cost:()=>{const n=Number(day.value)+Number(title.value);return "Cost: "+pts(n)+" SD a day, "+pts(30*n)+" SD in 30 days";},ok:"Save",save:async()=>{await post("/api/admin/cups/daily",{...values(),time:time.value,day:day.value,title:title.value,min:min.value});drawn="";list=null;await load();}});
 }
 setInterval(()=>{if(!document.hidden&&!box.open&&!by("ask").open)load();},3000);
 window.boCups={load};
 if(tab()==="cups")load();
})();
