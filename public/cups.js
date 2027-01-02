"use strict";
// Cups: the page of a cup (#/cup/CODE, also /cup/CODE), the Daily Champion in the lobby and on Promotions, and the
// line that calls a player to check in or to join. app.js calls spinCups.update() with every new state.
(()=>{
 const by=id=>document.getElementById(id);
 // text with a $ amount gets the coin icon (coin.js: coins)
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null&&text!==""){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const box=(cls,...kids)=>{const n=el("div","",cls);n.append(...kids.filter(Boolean));return n;};
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const many=(n,one,more)=>n+" "+(n===1?one:more||one+"s");
 const CROWN="M4 18h16M4 15l-1-9 5 4 4-6 4 6 5-4-1 9z";
 const icon=(d,cls)=>{const s=document.createElementNS("http://www.w3.org/2000/svg","svg"),p=document.createElementNS(s.namespaceURI,"path");for(const [k,v] of Object.entries({viewBox:"0 0 24 24","aria-hidden":"true",fill:"none",stroke:"currentColor","stroke-width":1.8,"stroke-linecap":"round","stroke-linejoin":"round",class:cls}))s.setAttribute(k,v);p.setAttribute("d",d);s.append(p);return s;};
 const avatar=(p,cls)=>{const a=el("span","","avatar"+(cls?" "+cls:""));if(p.avatar&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(p.avatar)){const i=el("img");i.alt="";i.referrerPolicy="no-referrer";i.src=p.avatar;a.append(i);}else a.textContent=p.name.trim().charAt(0).toUpperCase();return a;};
 // a name that opens the player's profile (app.js listens for data-player)
 const who=(p,crown)=>{const b=el("button",p.name,"pname");b.type="button";b.dataset.player=p.key;const s=el("span","","cup-who");if(crown)s.append(icon(CROWN,"cup-crown"));s.append(b);return s;};
 const button=(text,run,cls="")=>{const b=el("button",text,"btn "+cls);b.type="button";b.onclick=async()=>{b.disabled=true;await run();b.disabled=false;};return b;};
 const link=(text,href,cls="")=>{const a=el("a",text,"btn "+cls);a.href=href;return a;};

 /* ---------- times, in the visitor's own timezone ---------- */
 const clock=at=>new Date(at).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"});
 const day=at=>{const d=new Date(at),n=Math.round((new Date(d).setHours(0,0,0,0)-new Date().setHours(0,0,0,0))/864e5);return n===0?"Today":n===1?"Tomorrow":d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"});};
 const zone=()=>{try{return new Intl.DateTimeFormat("en-GB",{timeZoneName:"short"}).formatToParts(new Date()).find(x=>x.type==="timeZoneName").value;}catch{return "";}};
 const date=d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
 function left(until){
  const s=Math.max(0,Math.ceil((until-Date.now())/1000)),h=Math.floor(s/3600),two=n=>String(n).padStart(2,"0");
  return h>=48?Math.floor(h/24)+" days":h?h+":"+two(Math.floor(s/60)%60)+":"+two(s%60):Math.floor(s/60)+":"+two(s%60);
 }
 // A countdown that runs by itself between two answers of the server.
 const countdown=until=>{const n=el("span",left(until),"cup-time");n.dataset.until=until;return n;};
 setInterval(()=>{for(const n of document.querySelectorAll(".cup-time")){const t=left(Number(n.dataset.until));if(n.textContent!==t)n.textContent=t;}},500);
 // The server tells how many seconds are left to join: kept as a moment, and moved only when it is really off.
 const moments=new Map();
 const joinUntil=(key,seconds)=>{const at=Date.now()+seconds*1000,old=moments.get(key);if(old&&Math.abs(old-at)<4000)return old;moments.set(key,at);return at;};

 let state=null,code=null,data=null,problem="",loading=false,loadedAt=0,drawn="";
 const api=async path=>{const r=await fetch(path,{credentials:"same-origin",cache:"no-store"}),out=await r.json().catch(()=>null);if(!r.ok)throw new Error(typeof out?.error==="string"?out.error:"That did not work. Try again.");return out;};
 async function load(){
  if(loading||!code)return;loading=true;const asked=code;
  try{const d=await api("/api/cup/"+asked);if(asked===code){data=d;problem="";}}
  catch(e){if(asked===code&&!data)problem=e.message;}
  loading=false;loadedAt=Date.now();if(asked===code)draw();else load();
 }
 async function send(what){await window.spinAct("cup/"+what,{code});await load();}
 const signIn=()=>link("Sign in with Steam","/auth/steam?next=/cup/"+code,"primary");

 /* ---------- the top: one answer and one thing to do ---------- */
 const MATCH={later:"Waiting for your opponent",next:"Your match is next",queued:"Waiting for a server",joining:"Your server is ready",playing:"Match in progress"};
 const address=a=>/^[\d.]{7,15}:\d{1,5}$/.test(a||"");
 // kind of cup, big line, text under it, buttons
 function answer(c){
  const me=c.me,signed=Boolean(me),seats=c.seats.taken+" of "+c.size+" seats taken"+(c.seats.waiting?", "+c.seats.waiting+" waiting":"");
  if(c.state==="canceled"||c.state==="skipped")return {small:c.kind==="daily"?date(c.day):day(c.starts)+", "+clock(c.starts),big:c.state==="canceled"?"Canceled":"Did not run",text:(c.note||"")+(c.me?.won?". You keep the "+money(c.me.won)+" you won.":""),acts:c.me?.revenge?[revenge(c.me)]:[]};
  if(c.state==="finished")return {small:c.kind==="daily"?"Winner of "+date(c.day):"Champion",big:c.winner?c.winner.name:"No winner",crown:Boolean(c.winner),text:me?.won?"You won "+money(me.won)+" in this cup.":"",acts:me?.revenge?[revenge(me)]:[]};
  if(c.state==="running"){
   const m=me?.match;
   if(m){
    const acts=[];
    if(m.state==="joining"&&address(m.address)){
     const go=link("Join the server","steam://connect/"+m.address,"primary");go.addEventListener("click",e=>{if(state?.mode==="mock")e.preventDefault();});
     acts.push(go,button("Copy address",async()=>{try{await navigator.clipboard.writeText("connect "+m.address);}catch{}}));
    }
    if(state?.canSimulate&&["joining","playing"].includes(m.state))acts.push(...[["Simulate a win",1],["a loss",0]].map(([t,won])=>{const b=button(t,()=>window.spinAct("mock-result",{team:mySide(c,m)===0?1-won:won}).then(load),"sm ghost");return b;}));
    const line=el("span");line.append(c.paused?"The host paused the cup. ":"",MATCH[m.state]);
    if(m.state==="queued"&&m.queuePos)line.append(", number "+m.queuePos);
    if(m.state==="joining"&&m.joinLeft!==null)line.append(". Time left: ",countdown(joinUntil(c.code+m.key,m.joinLeft)));
    return {small:m.label,big:m.live?m.live.join(" : "):m.opponent?"vs "+m.opponent.name:"Your next match",text:line,acts,mine:true};
   }
   if(me?.boss&&!c.rounds.at(-1).matches[0].key.match(/boss|title/))return {small:"Running",big:c.name,text:c.kind==="daily"?"You are the champion. You play today's winner for the title.":"You are the boss. You play the champion at the end.",acts:[]};
   const open=c.rounds.find(r=>r.matches.some(x=>x.state!=="done"));
   return {small:c.paused?"Paused":"Running",big:open?open.name:"Final",text:me?.out?"You are out of the cup."+(me.won?" You won "+money(me.won)+".":""):"",acts:me?.revenge?[revenge(me)]:[]};
  }
  // before the start
  const acts=[],text=el("span");let small=el("span");
  const opens=c.state==="signup";small.append(opens?"Starts in ":c.closed?"Starts in ":"Check-in closes in ",countdown(opens||c.closed?c.starts:c.closes));
  if(c.paused)small="Paused by the host";
  if(!signed)acts.push(signIn()),text.append("Free entry. "+seats+".");
  else if(me.boss)text.append(c.kind==="daily"?"You are the champion. You play the winner of this cup for the title.":"You are the boss. You play the champion of this cup at the end.");
  else if(me.removed)text.append("The host removed you from this cup.");
  else if(!me.in){if(!c.closed)acts.push(button(c.state==="checkin"?"Sign up and check in":"Sign up",()=>send("signup"),"primary"));text.append(c.closed?"Sign-up is closed.":"Free entry. "+seats+".");}
  else{
   const wait=me.place?" You are number "+me.place+" on the waiting list.":"";
   if(opens)text.append("You are signed up."+wait+" Check in from "+clock(c.opens)+" to "+clock(c.closes)+".");
   else if(me.checked)text.append("You are checked in."+wait+(wait?"":" Stay here: your server address shows up on this page."));
   else{text.append(c.closed?"You did not check in, so your seat is gone.":"Check in now or your seat goes to the next player."+wait);if(!c.closed)acts.push(button("Check in",()=>send("checkin"),"primary"));}
   if(me.place&&me.canPay&&c.seats.paid)text.append(" "+many(c.seats.paid,"seat is","seats are")+" kept for players with a paid match in the last 24 hours: finish one and a seat is yours.");
   if(!c.closed)acts.push(button("Leave",()=>send("leave"),"ghost"));
  }
  return {small,big:money(c.prizes.total),text,acts,prize:true};
 }
 const mySide=(c,m)=>c.rounds.flatMap(r=>r.matches).find(x=>x.key===m.key)?.sides.findIndex(s=>s?.me);
 // A paid private 1v1 against the player who knocked the viewer out.
 function revenge(me){
  const form=el("form","","cup-revenge"),input=el("input"),go=el("button","Revenge against "+me.revenge.name,"btn primary"),lab=el("label");
  Object.assign(input,{type:"number",min:2,step:1,value:2,inputMode:"numeric"});lab.append(el("span","Entry, SD"),input);
  form.append(lab,go);form.onsubmit=async e=>{e.preventDefault();go.disabled=true;await window.spinAct("challenge",{player:me.revenge.key,stake:Number(input.value)});go.disabled=false;if(window.spinSeated())location.hash="#/";};
  return form;
 }
 function top(c){
  const a=answer(c),copy=box("cup-copy"),art=box("cup-art");art.setAttribute("aria-hidden","true");
  const img=el("img");img.src="/assets/promo/cup.avif";img.alt="";art.append(img);
  copy.append(el("h1",c.name),box("cup-small",...[].concat(a.small)));
  const big=box("cup-big"+(a.prize?" prize":""));if(a.crown)big.append(icon(CROWN,"cup-crown"));big.append(...(a.prize?[window.coins(a.big)]:[el("span",a.big)]));
  if(a.big!==c.name)copy.append(big);
  const text=el("p","","cup-text");text.append(a.text);if(text.textContent)copy.append(text);
  if(a.acts.length)copy.append(box("cup-acts",...a.acts));
  return box("cup-top"+(a.mine?" mine":""),art,copy);
 }
 function facts(c){
  const dl=el("dl","","cup-facts"),add=(k,v)=>{const d=el("div"),dd=el("dd");dd.append(...[].concat(v));d.append(el("dt",k),dd);dl.append(d);};
  add("Starts, "+zone(),[el("span",clock(c.starts)),el("small",day(c.starts))]);
  add("Players",[el("span",String(c.seats.taken)),el("small","of "+c.size)]);
  add("First to",[el("span",String(c.firstTo)),el("small","1v1")]);
  add("FACEIT level",c.levels?[faceitLevel(c.levels.min),...(c.levels.max>c.levels.min?[el("small","to"),faceitLevel(c.levels.max)]:[])]:[el("span","Any")]);
  return dl;
 }
 /* ---------- prizes, players, bracket, rules ---------- */
 const card=(title,...kids)=>{const s=el("section","","cup-card");s.append(el("h2",title),...kids.filter(Boolean));return s;};
 function prizes(c){
  const ul=el("ul","","cup-rows"),x=c.prizes,add=(k,sub,n)=>{if(n){const li=el("li"),d=box("",el("b",k),sub?el("small",sub):null);li.append(d,el("span",money(n),"cup-sum"));ul.append(li);}};
  if(c.kind==="daily"){add("Winner of the day","",x.day);add("Winner of the title match","Today's winner against the champion",x.title);}
  else{add("Every match won","Paid for each match you play and win",x.bounty);add("Champion","",x.crown+(c.boss?0:x.boss));if(c.boss)add("Beating "+c.boss.name,"One last 1v1 for the champion"+(x.carried?", "+money(x.carried).slice(1)+" SD of it from an earlier cup":""),x.boss);}
  return card("Prizes",ul,el("p","Paid to your balance. Withdrawals start at "+money(c.minOut)+".","cup-foot"));
 }
 function players(c){
  const ol=el("ol","","cup-people");ol.append(...c.players.map(p=>{const li=el("li","",p.me?"me":"");li.append(avatar(p),who(p));if(p.level)li.append(faceitLevel(p.level));if(c.state==="checkin"&&p.checked)li.append(el("small","Here"));return li;}));
  return card("Players",c.players.length?ol:el("p","Nobody has signed up yet.","cup-foot"));
 }
 function results(c){
  if(!c.results.length)return card("What players won",el("p",c.ended?"Nothing was paid.":"The first prizes show up here.","cup-foot"));
  const ul=el("ul","","cup-rows");ul.append(...c.results.map(p=>{const li=el("li","",p.me?"me":"");li.append(avatar(p),who(p,c.winner?.key===p.key),el("span",money(p.won),"cup-sum"));return li;}));
  return card("What players won",ul);
 }
 const HOW={forfeit:"Did not show up",left:"Left the match",nobody:"Nobody came",bye:"No opponent",removed:"Removed",set:"Set by the host"};
 function bracket(c){
  const wrap=box("cup-bracket");wrap.tabIndex=0;wrap.setAttribute("role","group");wrap.setAttribute("aria-label","Bracket");
  wrap.append(...c.rounds.map(r=>{
   const col=box("cup-round",el("h3",r.name)),list=box("cup-matches");
   list.append(...r.matches.map(m=>{
    const score=m.score?m.score.split(":").map(s=>s.trim()):m.live?m.live.map(String):[],n=box("cup-match "+m.state+(m.sides.some(s=>s?.me)?" me":""));
    n.append(...m.sides.map((s,i)=>{const d=box("cup-side"+(s?.won?" won":m.state==="done"?" lost":"")+(s?.me?" me":""));if(s){if(s.level)d.append(faceitLevel(s.level));d.append(who(s),el("b",score[i]??""));}else d.append(el("span",m.state==="done"?"Empty seat":"To be decided","cup-none"));return d;}));
    const note=m.state==="done"?HOW[m.how]:m.state==="playing"?"Playing":m.state==="joining"?"Players are joining":m.state==="queued"?"Waiting for a server":"";
    if(note)n.append(el("small",note));return n;
   }));
   col.append(list);return col;
  }));
  return card("Bracket",wrap);
 }
 function rules(c){
  const x=c.prizes,list=["Free entry and one seat per person, linked accounts included. 18+ only.",
   "Check-in is from "+clock(c.opens)+" to "+clock(c.closes)+". A player who does not check in loses the seat to the waiting list.",
   "1v1, first to "+c.firstTo+" rounds"+(c.map?", on "+c.map:"")+". The winner goes on, the loser is out.",
   "Join the server before the time on this page runs out, or you lose the match.",
   "While you are in the cup you cannot sit at another table."];
  if(c.kind==="daily")list.splice(2,0,"Half of the seats are for anyone, half for players with a paid match in the last 24 hours. Seats still free when check-in closes go to whoever is waiting.",
   "With fewer than "+c.min+" players the cup does not run that day: the champion keeps the title and nothing is paid.");
  if(c.kind==="daily")list.push("The winner of the day plays the champion for the title. A champion who does not join in 5 minutes loses it. Without a champion the winner takes the title and both prizes.","The champion does not play in that day's cup.");
  else{
   if(x.bounty)list.push("A win without a match (no opponent, or one who did not show up) pays no match prize. That money goes to the champion.");
   if(c.boss)list.push("The champion plays "+c.boss.name+" at the end. If "+c.boss.name+" wins, the "+money(x.boss)+" go to a later cup. If "+c.boss.name+" does not show up, the champion gets them.");
   list.push("If the cup is canceled, match prizes already won are paid and nothing else.");
  }
  list.push("Prizes are paid to your balance once. Withdrawals start at "+money(c.minOut)+".");
  const ol=el("ol","","cup-rules");ol.append(...list.map(t=>el("li",t)));return card("Rules",ol);
 }
 const days=p=>many(p.days,"day");
 function champions(c,h){
  const ul=el("ul","","cup-rows"),now=c.champion,add=(p,sub,crown)=>{const li=el("li"),d=box("");d.append(who(p,crown),el("small",sub));li.append(avatar(p),d,el("span",days(p),"cup-sum"));ul.append(li);};
  if(now)add(now,"Champion since "+date(now.since),true);
  for(const p of h.past.slice(0,7))add(p,date(p.since)+" to "+date(p.until));
  return card("Champions",ul.children.length?ul:el("p","No champion yet. The first winner takes the title.","cup-foot"),h.longest?el("p","Longest run: "+h.longest.name+", "+days(h.longest)+".","cup-foot"):null);
 }
 function draw(){
  const view=by("cupView");if(!code||view.hidden)return;
  if(!data){
   const key="none|"+problem;if(key===drawn)return;drawn=key;
   view.replaceChildren(problem?box("cup-top",box("cup-copy",el("h1","Cup"),el("p",problem,"cup-text"),box("cup-acts",link("Enter another code","#/promotions")))):el("p","Loading the cup","cup-foot"));return;
  }
  const c=data.cup,same=JSON.stringify(data,(k,v)=>k==="joinLeft"?v!==null:v)+Boolean(state?.me);
  if(same===drawn){const m=c.me?.match,n=view.querySelector(".cup-text .cup-time");if(m?.joinLeft!=null&&n)n.dataset.until=joinUntil(c.code+m.key,m.joinLeft);return;}
  // typing an entry is not thrown away by a refresh
  if(view.contains(document.activeElement)&&document.activeElement.matches("input"))return;
  drawn=same;
  const at=view.querySelector(".cup-bracket")?.scrollLeft||0,parts=[top(c),facts(c)];
  if(c.creator){const p=el("p","","cup-note");p.append("This cup belongs to ",el("b",c.creator.name),". The creator code ",el("b",c.creator.code)," is used for your first top-up.");parts.push(p);}
  if(c.rounds.length)parts.push(bracket(c));
  parts.push(box("cup-cols",box("cup-col",c.rounds.length||c.ended?results(c):players(c),rules(c)),box("cup-col",prizes(c),c.kind==="daily"?champions(c,data.history):null)));
  if(data.last){const l=data.last;parts.push(box("cup-last",el("h2","Last cup, "+date(l.day)),l.me?.won?el("p","You won "+money(l.me.won)+".","cup-foot"):null,l.me?.revenge?revenge(l.me):null),bracket(l));}
  view.replaceChildren(...parts);const b=view.querySelector(".cup-bracket");if(b)b.scrollLeft=at;
 }

 /* ---------- the lobby: the champion, and the call to check in or join ---------- */
 const HREF="#/cup/DAILY";
 function band(d){
  const x=d.champion,c=d.cup,out=[];
  const face=x?box("dc-face",avatar(x)):box("dc-face",icon(CROWN,"cup-crown")),name=box("dc-who",el("small","Daily Champion"),x?who(x,true):el("b","No champion yet"),el("small",x?(x.me?"You hold the title for ":"Champion for ")+days(x):"The next winner takes the title"));
  out.push(face,name);
  if(c){
   const on=c.state==="running",t=box("dc-next",el("small",on?"Today's cup":c.state==="checkin"&&!c.closed?"Check-in closes in":"Next cup in"));
   const big=el("b","","dc-time");big.append(on?"Running":countdown(c.state==="checkin"&&!c.closed?c.closes:c.starts));
   t.append(big,el("small",c.taken+" of "+c.size+" seats, "+money(c.prize)+" in prizes"));out.push(t);
   const me=c.me,can=!on&&!c.closed&&!x?.me;
   const b=can&&!me?.in&&state.me?button("Sign up",async()=>{await window.spinAct("cup/signup",{code:"DAILY"});}):can&&me?.in&&c.state==="checkin"&&!me.checked?button("Check in",async()=>{await window.spinAct("cup/checkin",{code:"DAILY"});}):link(on?"Watch the bracket":me?.in?"You are in":can?"Sign up":"See the cup",HREF);
   out.push(b);
  }
  return out;
 }
 function call(c){
  if(!c||(location.hash.toUpperCase()==="#/CUP/"+c.code))return null;
  const go=link("Open the cup","#/cup/"+c.code,"primary"),p=el("p"),m=c.match;
  if(c.checkin){p.append(el("b",c.name),": check in, ",countdown(c.closes)," left");return [p,button("Check in",()=>window.spinAct("cup/checkin",{code:c.code}),"primary")];}
  if(m&&m.state==="joining"&&address(m.address)){p.append(el("b",c.name),": join the server"+(m.opponent?" against "+m.opponent.name:""));if(m.joinLeft!==null)p.append(", ",countdown(joinUntil(c.code+m.key,m.joinLeft))," left");return [p,go];}
  return null;
 }
 let bandKey="",callKey="";
 function update(next){
  state=next;
  const d=state?.daily,b=by("dailyBand"),n=by("cupCall");
  b.hidden=!d;const key=JSON.stringify([d,Boolean(state?.me)]);
  if(d&&key!==bandKey){bandKey=key;b.replaceChildren(...band(d));}
  const c=state?.cup,ck=JSON.stringify([c,location.hash],(k,v)=>k==="joinLeft"?v!==null:v);
  if(ck!==callKey){callKey=ck;const line=call(c);n.hidden=!line;n.replaceChildren(...(line||[]));}
  // the page itself: every 4 seconds, twice as often while a cup is running
  if(code&&!by("cupView").hidden&&Date.now()-loadedAt>(data?.cup.state==="running"?1800:3800)&&!document.hidden)load();
 }
 // The route #/cup/CODE. null: another page.
 function show(next){
  if(next===code){if(code)draw();return;}
  code=next;data=null;problem="";drawn="";callKey="";if(code){draw();load();}
 }

 /* ---------- Promotions: the code field ---------- */
 const form=by("cupCodeForm"),input=by("cupCode"),err=by("cupCodeError");
 form.addEventListener("submit",async e=>{
  e.preventDefault();const typed=input.value.toUpperCase().replace(/[^A-Z0-9]/g,""),go=form.querySelector("button");err.textContent="";
  if(typed.length<4){err.textContent="A cup code has at least 4 letters and digits.";return;}
  go.disabled=true;
  try{await api("/api/cup/"+typed.slice(0,12));input.value="";location.hash="#/cup/"+typed;}catch(x){err.textContent=x.message;}
  go.disabled=false;
 });
 window.spinCups={update,show,daily:()=>state?.daily||null,countdown,crowned:text=>{const s=box("cup-who");s.append(icon(CROWN,"cup-crown"),text);return s;}};
})();
