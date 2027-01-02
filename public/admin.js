"use strict";
// SpinCounter back office: host only. Everything here reads /api/admin/* and acts through POST /api/admin/*.
(() => {
  const by = id => document.getElementById(id);
  const show = (id,on) => { by(id).hidden = !on; };
  const set = (id,text) => { by(id).textContent = text; };
  function el(tag,content,className){const n=document.createElement(tag);if(className)n.className=className;if(content!==undefined&&content!==null)n.textContent=String(content);return n;}
  const pts = n => (Math.round(n*100)/100).toLocaleString("en-US");
  const signed = n => (n>0?"+":n<0?"−":"")+pts(Math.abs(n));
  const pct = (n,d=1) => (Number.isFinite(n)?n.toFixed(d):"—")+"%";
  const when = at => at?new Date(at).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
  const ago = at => {if(!at)return "—";const s=(Date.now()-at)/1000;return s<60?"just now":s<3600?Math.floor(s/60)+" min ago":s<86400?Math.floor(s/3600)+" h ago":Math.floor(s/86400)+" d ago";};
  const lvl = l => l?faceitLevel(l):el("span","—","muted");
  const MODE = (kind,format) => kind==="spin"?"SpinCounter":format==="1v1"?"1v1":format==="5v5"?"5v5":format;
  const PHASE = {open:"Waiting for players",waiting:"In queue",playing:"Playing",complete:"Finished",error:"Stopped"};

  let locked=false,data=null,period="today",liveFilter="active",tab="overview",plFilter="all",wheelDraft=null,rulesDraft=null;

  async function get(path){
    const r=await fetch(path,{credentials:"same-origin",cache:"no-store"});
    if(r.status===401){setLocked(true);throw new Error("denied");}
    const out=await r.json().catch(()=>null);
    // signed out (or no longer the host): the server answers as if the page did not exist
    if(r.status===404&&out?.error==="not found"){show("denied",true);throw new Error("denied");}
    if(!r.ok)throw new Error(out?.error||"Request failed");
    return out;
  }
  async function post(path,payload){
    const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"X-Spin-Action":"1","Content-Type":"application/json"},body:JSON.stringify(payload||{})});
    const out=await r.json().catch(()=>null);
    if(r.status===401&&path!=="/api/admin/unlock"){setLocked(true);throw new Error("denied");}
    if(!r.ok)throw new Error(out?.error||"That did not work");
    return out;
  }
  function failNote(e){if(e.message==="denied")return;set("error",e.message);show("error",true);setTimeout(()=>show("error",false),6000);}
  function seg(id,items,current,onPick){
    const box=by(id);
    box.replaceChildren(...items.map(([v,label])=>{const b=el("button",label);b.type="button";b.setAttribute("aria-pressed",String(v===current));b.onclick=()=>{onPick(v);};return b;}));
  }
  const avatar=(name,url)=>{const a=el("span",undefined,"avatar");if(url&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(url)){const i=document.createElement("img");i.src=url;i.alt="";i.referrerPolicy="no-referrer";a.append(i);}else a.textContent=String(name||"?").charAt(0).toUpperCase();return a;};
  function kv(id,rows){by(id).replaceChildren(...rows.map(([k,v,cls])=>{const d=el("div");d.append(el("span",k),el("b",v,cls));return d;}));}

  // Every question to the host: a yes, a note or a 6-digit code. Gives the typed text ("" for a plain yes) or null.
  const askBox=by("ask");let answer=null;
  function ask(title,{text="",facts=[],code=false,note="",ok="Yes",bad=false}={}){
    set("askTitle",title);set("askText",text);
    show("askFacts",facts.length>0);by("askFacts").replaceChildren(...facts.map(([k,v])=>{const d=el("div");d.append(el("dt",k),el("dd",v));return d;}));
    const input=by("askInput");input.value="";show("askField",Boolean(code||note));set("askLabel",note||(typeof code==="string"?code:"6-digit code from your authenticator app"));
    input.className=code?"code-input":"";input.inputMode=code?"numeric":"text";input.maxLength=code?7:200;input.required=Boolean(code);input.placeholder=code?"000000":"";
    set("askOk",ok);by("askOk").classList.toggle("bad",bad);
    askBox.returnValue="";askBox.showModal();if(code||note)input.focus();
    return new Promise(done=>{answer=done;});
  }
  function closeAsk(value){const done=answer;answer=null;askBox.close();done?.(value);}
  by("askForm").addEventListener("submit",e=>{e.preventDefault();closeAsk(by("askInput").value.trim());});
  by("askNo").onclick=()=>closeAsk(null);
  askBox.addEventListener("close",()=>{if(answer)closeAsk(null);});
  askBox.addEventListener("click",e=>{if(e.target===askBox)closeAsk(null);});
  const short=a=>a.length>16?a.slice(0,6)+"…"+a.slice(-6):a;
  // the buttons of a table row
  function rowAction(cell,text,cls,run){const b=el("button",text,"btn sm "+cls);b.type="button";b.onclick=async()=>{b.disabled=true;await run();b.disabled=false;};cell.append(b);return b;}

  const ICONS={
    overview:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",live:"M12 10a2 2 0 110 4 2 2 0 010-4 M7 7a7 7 0 000 10m10-10a7 7 0 010 10 M4 4a11 11 0 000 16M20 4a11 11 0 010 16",
    out:"M12 16V3m-5 5 5-5 5 5 M4 15v6h16v-6",in:"M12 3v13m-5-5 5 5 5-5 M4 15v6h16v-6",promo:"M3 10l17-6v16L3 14z M6 15l2 6h4l-2-5",skin:"M3 8h15l3 3-3 2h-7l-2 6H5l1-6H3z",wallet:"M3 6h16v14H3z M19 10h2v6h-6v-6h4",
    team:"M12 5a3 3 0 110 6 3 3 0 010-6M6 20v-2a6 4 0 0112 0v2 M5 5a3 3 0 000 6m14-6a3 3 0 010 6",watch:"M2 12q10-14 20 0-10 14-20 0z M12 9a3 3 0 110 6 3 3 0 010-6",shield:"M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5",
    spin:"M12 3a9 9 0 110 18 9 9 0 010-18z M12 0v7m0 10v7M0 12h7m10 0h7",speed:"M4 18a9 9 0 1116 0 M12 14l4-5",log:"M5 3h14v18H5z M9 8h6M9 12h6M9 16h4",lock:"M5 11h14v10H5z M8 11V7a4 4 0 018 0v4",back:"M20 12H4m7 7-7-7 7-7",hamb:"M4 7h16M4 12h16M4 17h16"
  };
  const svg=name=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+ICONS[name]+'"/></svg>';

  /* ---------- overview ---------- */
  const MAP={"Dust II":"dust2",Mirage:"mirage",Inferno:"inferno",Nuke:"nuke",Ancient:"ancient",Anubis:"anubis"};
  const LIVE=["open","waiting","playing"];
  // The page refreshes every 5 seconds: a part is drawn again only when it changed, so a hover or the keyboard focus stays.
  const drawn={};
  function draw(id,value,make){const key=JSON.stringify(value);if(drawn[id]===key)return;drawn[id]=key;by(id).replaceChildren(...make(value));}
  function icon(name){const s=el("span",undefined,"plat");s.innerHTML=svg(name);return s;}
  function lineOf(pic,title,sub,last){const li=el("li",undefined,"line-item"),what=el("div");what.append(el("b",title),el("small",sub));li.append(pic,what,last);return li;}
  const plural=(n,one,many)=>n+" "+(n===1?one:many||one+"s");
  // What only the host can settle, the money first.
  function todo(){
    const f=data.flags,rows=[];
    const add=(n,iconName,title,sub,tab,main)=>{if(n)rows.push([iconName,title,sub,tab,main]);};
    add(data.paused,"lock","New matches are paused","Nobody can start or join","live",true);
    add(data.withdrawals,"out",plural(data.withdrawals,"withdrawal"),"Approve or say no","withdrawals",true);
    add(data.skinsWaiting,"skin",plural(data.skinsWaiting,"skin")+" to send","Players asked for them on Steam","skins",true);
    const blocked=data.lobby.slots.filter(s=>s.blocked).length;
    add(blocked,"shield",plural(blocked,"blocked server"),"Check it in the DatHost panel","live");
    add(data.partnersWaiting,"promo",data.partnersWaiting+" from partners","Applications and videos","partners");
    add(data.reports,"watch",plural(data.reports,"report"),"From players","watch");
    add(f.flagged,"team",plural(f.flagged,"flagged player"),f.warned+" warned, "+f.tagged+" tagged","watch");
    return rows;
  }
  // One bar per day: over the line orange, under it the loss colour with a minus.
  function chart(days){
    if(!days.some(d=>d.net))return [el("p","No finished matches in these days.","blank")];
    const max=Math.max(0,...days.map(d=>d.net)),min=Math.min(0,...days.map(d=>d.net)),room=184-(min<0?22:0),px=room/(max-min),zero=24+max*px;
    const best=days.findIndex(d=>d.net===max&&max>0),worst=days.findIndex(d=>d.net===min&&min<0),every=days.length>7?5:1;
    const line=el("i",undefined,"zero");line.style.top=zero+"px";
    return [line,...days.map((d,i)=>{
      const last=i===days.length-1,date=o=>new Date(d.at).toLocaleDateString("en-GB",{...o,timeZone:"UTC"});
      const name=last?"Today":date(days.length>7?{day:"numeric",month:"short"}:{weekday:"short"});
      const b=el("button",undefined,"day"+(i===best||i===worst?" show":"")),bar=el("i",undefined,d.net<0?"under":""),n=el("b",signed(d.net),d.net<0?"bad":""),h=Math.max(d.net?2:0,Math.abs(d.net)*px);
      b.type="button";b.setAttribute("aria-label",date({weekday:"long",day:"numeric",month:"long"})+", "+signed(d.net)+" SD");
      bar.style.height=h+"px";bar.style.top=(d.net<0?zero+1:zero-h)+"px";n.style.top=(d.net<0?zero+h+7:zero-h-22)+"px";
      b.append(bar,n);if((days.length-1-i)%every===0)b.append(el("span",name));return b;
    })];
  }
  // A row of the bar lists: a grey bar is what was set, the orange one what happened.
  function versus(name,bars,...cells){
    const d=el("div"),box=el("span",undefined,"bars");
    for(const [part,cls] of bars){const i=el("i",undefined,cls);i.style.width=Math.min(100,part*100)+"%";box.append(i);}
    d.append(el("b",name,"t-num"),box,...cells);return d;
  }
  function renderOverview(){
    const o=data.periods[period],lv=data.lobby,played=o.matches.reduce((n,x)=>n+x.n,0),spins=o.spins.reduce((n,x)=>n+x.n,0);
    seg("period",[["today","Today"],["week","7 days"],["month","30 days"],["all","All time"]],period,v=>{period=v;renderOverview();});
    const busy=lv.slots.filter(s=>s.busy).length;
    set("ovServers",busy+" of "+plural(lv.slots.length,"server")+" busy"+(lv.queue?", "+lv.queue+" in the queue":""));by("ovServers").className="chip"+(lv.queue?" warn":" ok");
    set("ovProfit",signed(o.house));
    const span={today:"today",week:"over 7 days",month:"over 30 days",all:"since the start"}[period];
    set("ovWhy",o.staked>0?pct(100*o.house/o.staked)+" of "+pts(o.staked)+" SD in entries "+span+".":"No entries "+span+".");
    set("ovStaked",pts(o.staked));set("ovMargin",o.staked>0?pct(100*o.house/o.staked):"—");set("ovMatches",String(played));set("ovPlayers",String(o.players));
    draw("ovTodo",todo(),rows=>rows.length?rows.map(([i,title,sub,tab,main])=>{const a=el("a","Open","btn sm"+(main?" primary":""));a.href="#"+tab;a.setAttribute("aria-label","Open: "+title);return lineOf(icon(i),title,sub,a);}):[el("li","Nothing. You are all caught up.","blank")]);
    const long=period==="month"||period==="all";
    set("ovDays","SD, last "+(long?30:7)+" days");draw("ovChart",data.days.slice(long?0:-7),chart);
    const live=lv.tables.filter(t=>LIVE.includes(t.phase)).sort((a,b)=>LIVE.indexOf(b.phase)-LIVE.indexOf(a.phase)).slice(0,4);
    draw("ovLive",live.map(t=>[t.map,MODE(t.kind,t.format),t.phase,t.players.length,t.kind==="spin"?4:2*parseInt(t.format,10),t.pot]),rows=>rows.length?rows.map(([map,mode,phase,n,seats,pot])=>{
      let pic=icon("spin");if(MAP[map]&&mode!=="SpinCounter"){const img=el("img");img.src="/assets/maps/"+MAP[map]+".avif";img.alt="";pic.replaceChildren(img);}
      return lineOf(pic,map&&mode!=="SpinCounter"?mode+", "+map:mode,phase==="open"?n+" of "+seats+" joined":plural(n,"player")+", "+pts(pot)+" SD",el("span",{open:"Open",waiting:"In queue",playing:"Playing"}[phase],"chip"+(phase==="playing"?" warn":"")));
    }):[el("li","No matches right now.","blank")]);
    // the wheel as set against what it actually did
    const w=data.wheel,paid=o.spins.reduce((n,x)=>n+x.paid,0),pot=o.spins.reduce((n,x)=>n+x.pot,0);
    set("wheelSum","Set to give "+pct(w.rtp*100)+" back to players. "+(pot?"It gave "+pct(100*paid/pot)+" over "+plural(spins,"spin")+".":"No spins "+span+"."));
    const times=[...new Set([...w.segments.map(s=>s.times),...o.spins.map(s=>s.times)])].sort((a,b)=>a-b).map(t=>{
      const s=w.segments.find(x=>x.times===t),a=o.spins.find(x=>x.times===t);return [t,s?s.weight/1e4:0,spins?(a?.n||0)/spins:0,a?.n||0,a?.paid||0];});
    draw("wheelPerf",times,rows=>{const top=Math.max(...rows.flatMap(r=>[r[1],r[2]]))||1,p=x=>x?pct(100*x,x<.01?2:1):"0%";
      return rows.map(([t,want,got,n,won])=>versus(t+"×",[[want/top,"set"],[got/top,""]],el("em",p(got)),el("small","of "+(want?p(want):"0%")),el("small",plural(n,"spin")),el("small",pts(won)+" SD")));});
    const modes={SpinCounter:0,"1v1":0,"5v5":0};for(const m of o.matches){const k=MODE(m.kind,m.format);modes[k]=(modes[k]||0)+m.n;}
    draw("matchMix",Object.entries(modes),rows=>{const top=Math.max(...rows.map(r=>r[1]))||1;return rows.map(([k,n])=>versus(k,[[n/top,""]],el("em",String(n))));});
    draw("levels",data.averages,all=>Object.entries(all).map(([l,a])=>{
      const tr=el("tr"),td=el("td");td.append(lvl(Number(l)));
      tr.append(td,el("td",a.kd.toFixed(2)),el("td",pct(a.winRate,0)),el("td",pct(a.hs,0)),el("td",String(Math.round(a.adr))),el("td",a.measured?"Measured, "+a.n+" players":"Estimate"+(a.n?" ("+a.n+" checked)":""),"muted"));return tr;
    }));
  }

  /* ---------- live ---------- */
  function renderLive(){
    seg("liveFilter",[["active","Running and waiting"],["all","All, finished too"]],liveFilter,v=>{liveFilter=v;renderLive();});
    const lv=data.lobby;
    by("slots").replaceChildren(...lv.slots.map(s=>{
      const li=el("li",undefined,"slot"+(s.blocked?" blocked":s.busy?" busy":s.warm?" warm":""));
      li.append(el("b","Server "+s.n),el("span",(s.region?s.region.toUpperCase()+" · ":"")+(s.blocked?"Blocked":s.busy?"In a match":s.warm?"Warm, free":"Off")));
      if(s.blocked){const b=el("button","Unblock","btn sm");b.type="button";b.title="Only after checking the server by hand in the DatHost panel";b.onclick=()=>act("/api/admin/unblock-server",{slot:s.n},"Server "+s.n+" unblocked");li.append(b);}
      return li;
    }));
    const running=lv.tables.filter(t=>["waiting","playing"].includes(t.phase)).length;
    set("pauseNote",data.paused?"Paused: nobody can start or join a match. "+(running?running+(running===1?" match is":" matches are")+" still running. Wait for "+(running===1?"it":"them")+" before you restart the server.":"No match is running, so the server can restart now. It stays paused after the restart."):"Open. Pause before you restart the server: a restart stops running matches and refunds them.");
    set("pauseBtn",data.paused?"Allow new matches":"Pause new matches");by("pauseBtn").classList.toggle("primary",data.paused);
    const list=lv.tables.filter(t=>liveFilter==="all"||["open","waiting","playing"].includes(t.phase));
    set("liveSub",list.length+(list.length===1?" match":" matches")+" · "+lv.queue+" in the server queue");
    if(!list.length){by("liveList").replaceChildren(el("p","Nothing running right now.","muted empty"));return;}
    by("liveList").replaceChildren(...list.map(t=>{
      const c=el("article",undefined,"bo-card match "+t.phase);
      const head=el("div",undefined,"card-head");
      const title=el("h2");title.append(el("span","#"+t.no+" ","muted"),t.label+(t.map&&t.kind!=="spin"?" · "+t.map:""));
      const badge=el("span",PHASE[t.phase]+(t.readyLeft!==null?" · ready check "+t.readyLeft+" s":""),"pill "+t.phase);
      head.append(title,badge);c.append(head);
      kv2(c,[["Entry",pts(t.stake)],["Pot",pts(t.pot)],["Prize",t.prize===null?"—":pts(t.prize)+(t.times?" ("+t.times+"×)":"")],["Levels",t.levels?(t.levels.min===t.levels.max?t.levels.min:t.levels.min+"–"+t.levels.max):"Anyone"],["Opened",ago(t.createdAt)]]);
      const ps=el("ul",undefined,"seats");
      for(const p of t.players){const li=el("li",undefined,p.bot?"bot":"");li.append(lvl(p.level),el("span",p.label),el("small",p.ready?"ready":"not ready",p.ready?"ok":"muted"));
        if(p.id){li.classList.add("click");li.onclick=()=>openPlayer(p.id);}ps.append(li);}
      c.append(ps);
      if(t.matches.length){const ms=el("ul",undefined,"stages");for(const m of t.matches)ms.append(el("li",m.label+": "+m.state+(m.queuePos?" (queue "+m.queuePos+")":"")+(m.slot?" · server "+m.slot:"")+(m.score?" · "+m.score:"")));c.append(ms);}
      if(t.error)c.append(el("p",t.error,"bad small"));
      if(["open","waiting","playing"].includes(t.phase)){
        const b=el("button",t.phase==="open"?"Close and refund":"Cancel and refund","btn sm danger");b.type="button";
        b.onclick=async()=>{if(await ask("Stop match #"+t.no,{text:"Every entry goes back to its player.",ok:"Stop the match",bad:true})!==null)act("/api/admin/cancel-table",{tableId:t.id},"Match #"+t.no+" stopped");};
        c.append(b);
      }
      return c;
    }));
  }
  by("pauseBtn").onclick=()=>act("/api/admin/pause",{on:!data.paused},data.paused?"New matches are allowed":"New matches are paused");
  function kv2(parent,rows){const d=el("div",undefined,"kv inline");for(const [k,v] of rows){const x=el("div");x.append(el("span",k),el("b",v));d.append(x);}parent.append(d);}

  /* ---------- players ---------- */
  let plTimer=null,plData=null;
  async function loadPlayers(){
    const q=by("plSearch").value.trim(),f=tab==="watch"?(plFilter==="banned"?"banned":"flagged"):plFilter;
    try{plData=(await get("/api/admin/players?filter="+f+"&q="+encodeURIComponent(q))).players;renderPlayers();}catch(e){failNote(e);}
  }
  let reports=[];
  async function loadReports(){
    show("reportCard",tab==="watch"&&reports.length>0);
    if(tab!=="watch")return;
    try{reports=(await get("/api/admin/reports")).reports;}catch(e){failNote(e);return;}
    show("reportCard",tab==="watch"&&reports.length>0);
    by("reportRows").replaceChildren(...reports.map(r=>{
      const tr=el("tr"),who=el("td"),why=el("td"),from=el("td"),last=el("td"),done=el("button","Close","btn sm");last.className="acts";
      who.append(playerLink(r.target,r.targetName));from.append(playerLink(r.reporter,r.reporterName));
      why.append(el("b",r.reason));if(r.note)why.append(el("small"," "+r.note,"muted"));
      done.type="button";done.onclick=async()=>{done.disabled=true;await act("/api/admin/report-close",{id:r.id});loadReports();};last.append(done);
      tr.append(el("td",when(r.at),"muted"),who,why,from,el("td",r.match||"—","muted"),last);return tr;
    }));
  }
  async function loadSkins(){
    let d;try{d=await get("/api/admin/skins");}catch(e){failNote(e);return;}
    set("skSub",!d.on?"Packs are off.":!d.delivery?"Sending to Steam is off. Players can keep and sell their skins.":"A yes buys the skin on CSBoard and sends it to the player's own Steam account.");
    if(d.funds!==null)by("skSub").append(" CSBoard balance: "+d.funds.toFixed(2)+" USD.");
    if(!d.skins.length){const tr=el("tr");tr.append(Object.assign(el("td","Nobody is waiting.","muted empty"),{colSpan:6}));by("skRows").replaceChildren(tr);return;}
    const code=(title,s,ok)=>ask(title,{facts:[["Skin",s.name],["Player",s.player||s.user],["Value",pts(s.value)+" SD"]],code:d.codeRequired,ok});
    by("skRows").replaceChildren(...d.skins.map(s=>{
      const tr=el("tr"),who=el("td"),last=el("td",undefined,"acts");who.append(playerLink(s.user,s.player));
      const add=(text,cls,run)=>rowAction(last,text,cls,async()=>{await run();loadSkins();});
      if(s.status==="asked"){
        add("Send","primary",async()=>{const c=await code("Send this skin",s,"Send");if(c!==null)await act("/api/admin/skin-approve",{id:s.id,code:c});});
        add("Say no","",async()=>{const note=await ask("Say no",{text:s.name,note:"Reason (the player sees it)",ok:"Say no",bad:true});if(note!==null)await act("/api/admin/skin-reject",{id:s.id,note});});
      }else add("Give it back","",async()=>{const c=await code("Give it back",s,"Give it back");if(c!==null)await act("/api/admin/skin-release",{id:s.id,code:c});});
      tr.append(el("td",when(s.updated),"muted"),who,el("td",s.name),el("td",pts(s.value),"num"),el("td",s.status==="asked"?"Waiting for you":"On its way"),last);return tr;
    }));
  }
  async function loadDeposits(){
    let d;try{d=await get("/api/admin/deposits");}catch(e){failNote(e);return;}
    show("dpSkins",Boolean(d.skins));
    if(d.skins)set("dpSkins",d.skins.open?"Top-ups with skins are open."+(d.skins.webhook?"":" No webhook secret is set, so news from CSBoard arrives later."):"Top-ups with skins are closed for players: "+d.skins.why+".");
    if(!d.deposits.length){const tr=el("tr");tr.append(Object.assign(el("td","No top-ups yet.","muted empty"),{colSpan:8}));by("dpRows").replaceChildren(tr);return;}
    by("dpRows").replaceChildren(...d.deposits.map(x=>{
      const tr=el("tr"),who=el("td"),last=el("td",undefined,"acts");who.append(playerLink(x.user,x.player));
      if(x.review){const b=el("button","Close","btn sm");b.type="button";b.onclick=async()=>{b.disabled=true;await act("/api/admin/deposit-reviewed",{id:x.id});loadDeposits();};last.append(b);}
      tr.append(el("td",when(x.at),"muted"),who,el("td",x.usd,"num"),el("td",x.kind==="skins"?x.items.map(i=>i.name).join(", "):x.paid+" of "+(x.amount??"?")+" "+x.symbol),el("td",x.status+(x.credited?", credited":"")),el("td",x.review||"—"),el("td",x.paymentId||"—","muted"),last);return tr;
    }));
  }
  // Automatic payouts: the server prepares the payout, the code from NOWPayments releases it.
  const PAYOUT={creating:"Waiting for your NOWPayments code",failed:"Failed at NOWPayments: ask their support",rejected:"Not sent"};
  const factsOf=w=>[["Player",w.player||w.user],["Amount",w.units+" SD in "+w.symbol+" on "+w.network],["To",w.address]];
  async function confirmPayout(w){
    const code=await ask("Send the coins",{facts:factsOf(w),code:"6-digit code from NOWPayments (your 2FA app or their email)",ok:"Send"});
    if(code!==null)await act("/api/admin/withdrawal-confirm",{id:w.id,code});
  }
  async function sendPayout(w){if(await act("/api/admin/withdrawal-send",{id:w.id}))await confirmPayout(w);}
  async function loadWithdrawals(){
    let d;try{d=await get("/api/admin/withdrawals");}catch(e){failNote(e);return;}
    if(d.auto)set("wdHow","Approve a request and enter the code from NOWPayments: the coins go out from the NOWPayments balance. Saying no gives the player the money back.");
    if(!d.withdrawals.length){const tr=el("tr");tr.append(Object.assign(el("td","No withdrawals yet.","muted empty"),{colSpan:6}));by("wdRows").replaceChildren(tr);return;}
    by("wdRows").replaceChildren(...d.withdrawals.map(w=>{
      const tr=el("tr"),who=el("td"),to=el("td",undefined,"nowrap"),last=el("td",undefined,"acts"),live=w.status==="requested"||w.status==="approved";
      who.append(playerLink(w.user,w.player));if(w.banned)who.append(" ",el("span","Banned","chip bad"));who.append(el("small",when(w.at),"muted under nowrap"));
      const add=(text,cls,run)=>rowAction(last,text,cls,async()=>{await run();loadWithdrawals();});
      const no=()=>add("Say no","ghost",async()=>{
        const note=await ask("Say no",{text:(w.status==="approved"?"Only if you have NOT sent the coins. ":"")+"The player gets "+w.units+" SD back.",note:"Reason (the player sees it)",ok:"Say no",bad:true});
        if(note!==null)await act("/api/admin/withdrawal-reject",{id:w.id,note});});
      // the full address is in the copy and in the question before every approval
      to.append(Object.assign(el("span",short(w.address)),{title:w.address}));
      if(live){const b=el("button","Copy","btn sm ghost");b.type="button";b.onclick=()=>{navigator.clipboard?.writeText(w.address);b.textContent="Copied";};to.append(" ",b);}
      if(w.status==="requested"){add("Approve","primary",async()=>{const c=await ask("Approve withdrawal",{facts:factsOf(w),code:d.codeRequired,ok:"Approve"});if(c!==null&&await act("/api/admin/withdrawal-approve",{id:w.id,code:c})&&d.auto)await sendPayout(w);});no();}
      if(w.status==="approved"&&w.payout==="creating"&&d.auto)add("Enter code","primary",()=>confirmPayout(w));
      if(w.status==="approved"&&(!w.payout||w.payout==="rejected")){
        if(d.auto)add(w.payout?"Send again":"Send","primary",()=>sendPayout(w));
        add("Mark as paid",d.auto?"":"primary",async()=>{const txid=await ask("Mark as paid",{text:"Only after you have sent the coins.",facts:factsOf(w),note:"Transaction ID (you can leave it empty)",ok:"I sent the coins"});if(txid!==null)await act("/api/admin/withdrawal-paid",{id:w.id,txid});});no();}
      const state={requested:"Waiting for you",approved:w.payout?PAYOUT[w.payout]||"Being sent":d.auto?"Not sent yet":"Send it now",paid:"Paid",rejected:"Rejected",cancelled:"Cancelled"}[w.status];
      const st=el("td");st.append(el("span",state,"chip"+(live?" warn":w.status==="paid"?" ok":"")));if(w.note)st.append(el("small",w.note,"muted under"));
      const send=el("td",undefined,"nowrap");send.append((w.coins===null?"":Number(w.coins.toFixed(w.coins<1?6:2))+" ")+w.symbol,el("small",w.network,"muted under"));
      tr.append(who,el("td",w.units,"num strong"),send,to,st,last);return tr;
    }));
  }
  function flagChips(p){
    const box=el("span",undefined,"flags");
    if(p.banned)box.append(el("span","Banned"+(p.banAuto?" (auto)":""),"chip bad"));
    if(p.warning)box.append(Object.assign(el("span","Stats high","chip warn"),{title:p.warning.join("\n")}));
    if(p.tag)box.append(el("span",p.tag==="new"?"New account":p.tag,"chip warn"));
    if(p.reviewed)box.append(el("span","Reviewed","chip"));
    return box;
  }
  function renderPlayers(){
    const watch=tab==="watch";
    set("plTitle",watch?"Watchlist":"Players");
    set("plSub",watch?"Flagged and banned players. Click one to see why.":"Search by name or SteamID64");
    seg("plFilter",watch?[["flagged","Flagged"],["banned","Banned"]]:[["all","All"],["flagged","Flagged"],["banned","Banned"]],watch?(plFilter==="banned"?"banned":"flagged"):plFilter,v=>{plFilter=v;loadPlayers();});
    if(!plData)return;
    if(!plData.length){const tr=el("tr");tr.append(Object.assign(el("td",watch?"No flagged players.":"No players found.","muted empty"),{colSpan:8}));by("plRows").replaceChildren(tr);return;}
    by("plRows").replaceChildren(...plData.map(p=>{
      const tr=el("tr","" ,"click"+(p.banned?" banned":""));tr.onclick=()=>openPlayer(p.user);
      const cell=el("td"),who=el("div",undefined,"pl-cell");cell.append(who);who.append(avatar(p.name,p.avatar));const nm=el("div");nm.append(el("b",p.name||"Player"),el("small",p.user,"muted"));who.append(nm);
      const lv=el("td");lv.append(lvl(p.level));
      const fl=el("td");fl.append(flagChips(p));
      tr.append(cell,lv,fl,el("td",String(p.played),"num"),el("td",p.played?pct(100*p.wins/p.played,0):"—","num"),el("td",signed(p.net),"num "+(p.net>0?"pos":p.net<0?"neg":"")),el("td",pts(p.balance),"num"),el("td",ago(p.lastSeen),"muted"));
      return tr;
    }));
  }
  by("plSearch").addEventListener("input",()=>{clearTimeout(plTimer);plTimer=setTimeout(loadPlayers,250);});

  /* ---------- one player ---------- */
  const dlg=by("player");let current=null;
  by("pdClose").onclick=()=>dlg.close();
  dlg.addEventListener("click",e=>{if(e.target===dlg)dlg.close();});
  async function openPlayer(user){
    current=user;set("pdMsg","");
    try{const p=await get("/api/admin/player?id="+user);renderPlayer(p);if(!dlg.open)dlg.showModal();}catch(e){failNote(e);}
  }
  function compare(label,v,avg,fmt,margin){
    const row=el("div",undefined,"cmp");
    const over=v!==null&&v!==undefined&&avg!==undefined&&v>=avg+margin;
    row.append(el("span",label),el("b",v===null||v===undefined?"—":fmt(v),over?"neg":""),el("small",avg===undefined?"":"avg "+fmt(avg),"muted"));
    return row;
  }
  function renderPlayer(p){
    current=p.user;
    by("pdAvatar").replaceWith(Object.assign(avatar(p.profile.name,p.profile.avatar),{id:"pdAvatar"}));
    set("pdName",p.profile.name);set("pdId",p.user);by("pdSteam").href="https://steamcommunity.com/profiles/"+p.user;
    const c=p.check,f=c?.faceit?.status==="ok"?c.faceit:null,l=c?.leetify;
    show("pdFaceit",Boolean(f?.url));if(f?.url)by("pdFaceit").href=f.url;
    show("pdBan",Boolean(p.ban));if(p.ban)by("pdBan").textContent="Banned "+when(p.ban.at)+" by "+(p.ban.auto?"the automatic check":"the operator")+": "+p.ban.reason;
    const fl=by("pdFlags");fl.replaceChildren();
    if(c?.warning){const n=el("div",undefined,"flag-note");n.append(el("strong","Stats high for FACEIT level "+f?.level),el("p",c.warning.join(" · ")));fl.append(n);}
    if(c?.tag){const n=el("div",undefined,"flag-note");n.append(el("strong","Tagged: new account"),el("p","Few matches on FACEIT and Leetify (under "+data.risk.lowMatches+" each)."));fl.append(n);}
    for(const r of p.reports){const n=el("div",undefined,"flag-note");n.append(el("strong","Reported"+(r.closed?" (closed)":"")+": "+r.reason),el("p",[when(r.at),"by "+(r.reporterName||r.reporter),r.note].filter(Boolean).join(" · ")));fl.append(n);}
    if(c?.reviewed){fl.append(el("p","Reviewed by the operator: the automatic ban is off for this player.","muted small"));}
    const st=p.stats;
    kv("pdSite",[["Matches",String(st.played)],["Won",st.wins+(st.played?" ("+pct(100*st.wins/st.played,0)+")":""),st.played>=data.risk.banMatches&&100*st.wins/st.played>=data.risk.banWinRate?"neg":""],["Net",signed(st.net),st.net>0?"pos":st.net<0?"neg":""],["Balance",pts(p.balance)],["Now at a match",p.table?"Yes":"No"],["Last check",c?when(c.checked):"Never"]]);
    const fs=by("pdFaceitStats");fs.replaceChildren();
    if(!f){fs.append(el("p",c?.faceit?.status==="none"?"No CS2 FACEIT profile.":"Not checked yet.","muted"));}
    else{
      const head=el("div",undefined,"cmp head");head.append(lvl(f.level),el("b",[f.nickname,f.elo&&f.elo+" ELO"].filter(Boolean).join(" · ")));fs.append(head);
      const a=p.average||{},s=f.stats||{},r=data.risk;
      fs.append(compare("Matches",s.matches,undefined,x=>String(x),0),compare("K/D",s.kd,a.kd,x=>x.toFixed(2),r.kdMargin),compare("Win rate",s.winRate,a.winRate,x=>x+"%",r.winRateMargin),compare("Headshots",s.hs,a.hs,x=>x+"%",r.hsMargin),compare("ADR",s.adr,a.adr,x=>String(Math.round(x)),r.adrMargin));
    }
    kv("pdHistory",[["FACEIT matches",f?.stats?String(f.stats.matches):f?"—":"none"],["Leetify matches",l?.status==="ok"?String(l.matches??"—"):l?.status==="private"?"Private profile":l?.status==="none"?"none":"—"],
      ["Leetify win rate",l?.winRate!=null?pct(l.winRate,1):"—"],["Premier",l?.premier?String(l.premier):"—"],["First match (Leetify)",l?.firstMatch?new Date(l.firstMatch).toLocaleDateString("en-GB"):"—"]]);
    show("pdBanBtn",!p.ban);show("pdReason",!p.ban);show("pdUnbanBtn",Boolean(p.ban));
    set("pdReview",c?.reviewed?"Turn auto-ban back on":"Mark reviewed (auto-ban off)");
    by("pdReview").dataset.on=c?.reviewed?"0":"1";
    by("pdMatches").replaceChildren(...(p.history.length?p.history.map(m=>{const tr=el("tr");tr.append(el("td",when(m.at),"muted"),el("td",MODE(m.kind,m.format)+(m.times?" · "+m.times+"×":"")),el("td",m.won?"Won":"Lost",m.won?"pos":""),el("td",signed(m.delta),"num "+(m.delta>0?"pos":"neg")));return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted">No matches yet</td>'})]));
    const pr=p.promo;
    if(pr){
      kv("pdPromo",[["Bonus $",String(pr.bonus)+(pr.offer?" · $"+pr.offer.wagerLeft+" to wager by "+when(pr.offer.expires):"")],
        ["Referred by",pr.referral?pr.referral.referrer+" ("+pr.referral.status+")":"—"]]);
      set("pdLinked",pr.linked.length?"Linked accounts: "+pr.linked.map(x=>x.user+" ("+x.kind+")").join(", "):"No linked accounts found.");
      show("pdVoid",Boolean(pr.offer));
    }
    by("pdLedger").replaceChildren(...p.ledger.map(x=>{const tr=el("tr");tr.append(el("td",when(x.at),"muted"),el("td",x.kind.replace(/_/g," ")),el("td",signed(x.amount),"num "+(x.amount>0?"pos":"neg")));return tr;}));
    by("pdLog").replaceChildren(...(p.log.length?p.log.map(x=>{const tr=el("tr");tr.append(el("td",when(x.at),"muted"),el("td",x.actor==="auto"?"Automatic":"Operator"),el("td",x.action),el("td",x.detail||""));return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted">Nothing yet</td>'})]));
  }
  async function playerAct(path,payload,msg){
    try{await post(path,{user:current,...payload});set("pdMsg",msg);await openPlayer(current);refresh();if(tab==="players"||tab==="watch")loadPlayers();}catch(e){set("pdMsg",e.message);}
  }
  by("pdBanBtn").onclick=async()=>{const reason=by("pdReason").value.trim();if(!reason){set("pdMsg","Write a reason first: the player sees it.");return;}if(await ask("Ban "+by("pdName").textContent,{text:reason,ok:"Ban from matches",bad:true})!==null)playerAct("/api/admin/ban",{reason},"Banned.");};
  by("pdUnbanBtn").onclick=()=>playerAct("/api/admin/unban",{},"Ban lifted. The automatic ban is now off for this player.");
  by("pdVoid").onclick=async()=>{const reason=await ask("Void this bonus",{note:"Why? (kept in the log)",ok:"Void it",bad:true});if(reason!==null)playerAct("/api/admin/promo/void",{reason},"Bonus voided.");};
  by("pdRecheck").onclick=()=>{set("pdMsg","Checking…");playerAct("/api/admin/recheck",{},"Checked again.");};
  by("pdReview").onclick=()=>playerAct("/api/admin/review",{on:by("pdReview").dataset.on==="1"},"Saved.");

  /* ---------- wheel editor ---------- */
  function wheelMath(segs){
    const total=segs.reduce((n,s)=>n+s.weight,0),ev=segs.reduce((n,s)=>n+s.times*s.weight,0)/10000;
    return {total,ev,rtp:ev/4,edge:1-ev/4,top:Math.max(0,...segs.map(s=>s.times))};
  }
  function renderWheelEditor(){
    if(!wheelDraft)wheelDraft=data.wheel.segments.map(s=>({times:s.times,weight:s.weight}));
    by("wheelRows").replaceChildren(...wheelDraft.map((s,i)=>{
      const tr=el("tr");
      const t=Object.assign(document.createElement("input"),{type:"number",min:1,max:1000,step:1,value:s.times});t.setAttribute("aria-label","Multiplier");
      const c=Object.assign(document.createElement("input"),{type:"number",min:0.01,max:100,step:0.01,value:s.weight/100});c.setAttribute("aria-label","Chance");
      t.oninput=()=>{s.times=Math.round(Number(t.value));mathOnly();};c.oninput=()=>{s.weight=Math.round(Number(c.value)*100);mathOnly();};
      const td1=el("td"),td2=el("td");td1.append(t,el("span","×","unit"));td2.append(c,el("span","%","unit"));
      const x=el("button","Remove","btn sm ghost");x.type="button";x.disabled=wheelDraft.length<2;x.onclick=()=>{wheelDraft.splice(i,1);renderWheelEditor();};
      tr.append(td1,td2,el("td","","pays"),el("td").appendChild(x).parentNode);
      return tr;
    }));
    mathOnly();
  }
  function mathOnly(){
    const m=wheelMath(wheelDraft);
    [...by("wheelRows").children].forEach((tr,i)=>{const s=wheelDraft[i];tr.querySelector(".pays").textContent=Number.isFinite(s.times*s.weight)?(s.times*s.weight/10000).toFixed(3)+" entries":"—";});
    const ok=m.total===10000;
    kv("wheelMath",[["Chances add up to",pct(m.total/100,2),ok?"":"neg"],["Average prize",m.ev.toFixed(3)+" entries"],["Paid back to players",pct(m.rtp*100,2)],["House keeps",pct(m.edge*100,2),m.edge>0?"pos":"neg"],["Top prize",m.top+"× the entry"],["House result per spin, 10 per entry",signed(m.edge*40)]]);
    by("wheelSave").disabled=!ok||m.edge<=0;
    set("wheelMsg",!ok?"Chances must add up to exactly 100%.":m.edge<=0?"This wheel pays out more than it takes in.":"");
  }
  by("wheelAdd").onclick=()=>{wheelDraft.push({times:Math.max(...wheelDraft.map(s=>s.times))+1,weight:0});renderWheelEditor();};
  by("wheelReset").onclick=()=>{wheelDraft=[{times:3,weight:8500},{times:4,weight:760},{times:5,weight:560},{times:10,weight:150},{times:50,weight:30}];renderWheelEditor();};
  /* ---------- 1v1 and 5v5 commission ---------- */
  function renderCommission(){
    const input=by("commissionInput");input.max=data.commissionMax;
    if(document.activeElement!==input)input.value=data.commission;
    commissionMath();
  }
  function commissionMath(){
    const v=Number(by("commissionInput").value),ok=Number.isInteger(v)&&v>=0&&v<=data.commissionMax;
    const ex=(entry,players,winners)=>{const pot=entry*players,rake=Math.floor(pot*v/100);return (winners>1?"Winners get "+pts(pot-rake)+" ("+pts(Math.floor((pot-rake)/winners))+" each)":"Winner gets "+pts(pot-rake))+" · house keeps "+pts(rake);};
    kv("commissionMath",ok?[["1v1 at 10 entry",ex(10,2,1)],["5v5 at 10 entry",ex(10,10,5)]]:[]);
    by("commissionSave").disabled=!ok||v===data.commission;
    set("commissionMsg",ok?"":"A whole percent from 0 to "+data.commissionMax+".");
  }
  by("commissionInput").oninput=commissionMath;
  by("commissionForm").addEventListener("submit",e=>{e.preventDefault();if(!by("commissionSave").disabled)by("commissionSave").click();});
  by("commissionSave").onclick=async()=>{try{await post("/api/admin/commission",{percent:Number(by("commissionInput").value)});await refresh();set("commissionMsg","Saved. New tables use it.");}catch(e){set("commissionMsg",e.message);}};
  by("wheelSave").onclick=async()=>{try{await post("/api/admin/wheel",{segments:wheelDraft});set("wheelMsg","Saved. New matches use this wheel.");wheelDraft=null;await refresh();}catch(e){set("wheelMsg",e.message);}};

  /* ---------- smurf rules ---------- */
  const RULES=[
    ["minMatches","FACEIT matches before stats count","Fewer than this and the stats are not judged at all."],
    ["kdMargin","K/D above the level average","On its own enough for a warning.","0.05"],
    ["winRateMargin","Win rate points above average","Needs a second signal for a warning."],
    ["hsMargin","Headshot points above average","Needs a second signal."],
    ["adrMargin","ADR above average","Needs a second signal."],
    ["lowMatches","New account: fewer matches than this","On FACEIT and on Leetify both."],
    ["banMatches","Matches here before the ban check",""],
    ["banWinRate","Ban a flagged player winning at least (%)",""],
    ["sampleSize","Players per level before measured averages are used",""],
  ];
  function renderRules(){
    if(!rulesDraft)rulesDraft={...data.risk};
    const form=by("rulesForm");
    form.replaceChildren(...RULES.map(([k,label,help,step])=>{
      const l=el("label");const i=Object.assign(document.createElement("input"),{type:"number",step:step||"1",value:rulesDraft[k]});
      i.oninput=()=>{rulesDraft[k]=Number(i.value);};
      const name=el("span",label);if(help)name.append(el("small",help));l.append(name,i);return l;
    }),(()=>{const l=el("label",undefined,"check");const i=Object.assign(document.createElement("input"),{type:"checkbox",checked:rulesDraft.autoBan});i.onchange=()=>{rulesDraft.autoBan=i.checked;};const name=el("span","Ban automatically");name.append(el("small","Off: flagged winners only show on the watchlist"));l.append(name,i);return l;})());
    const src=data.sources;
    set("sources","FACEIT: "+({live:"connected",fixture:"test data (local preview)",off:"off: set FACEIT_API_KEY"})[src.faceit]+" · Leetify: "+({live:"connected",fixture:"test data (local preview)",off:"off: set LEETIFY_API_KEY (free key at leetify.com/app/developer)"})[src.leetify]+". csstats.gg has no API and blocks servers, so Leetify stands in for it.");
  }
  by("rulesSave").onclick=async()=>{try{await post("/api/admin/risk",{config:rulesDraft});set("rulesMsg","Saved.");rulesDraft=null;await refresh();}catch(e){set("rulesMsg",e.message);}};

  /* ---------- partners ---------- */
  const usdt=c=>(c/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
  const outLink=(href,text)=>{const a=el("a",text,"link");a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;};
  const td=(...nodes)=>{const c=el("td");c.append(...nodes);return c;};
  const button=(text,cls,run)=>{const b=el("button",text,"btn sm "+cls);b.type="button";b.onclick=async()=>{b.disabled=true;await run();b.disabled=false;};return b;};
  const field=(value,label,step)=>{const i=Object.assign(document.createElement("input"),{type:"number",min:"0",step,value});i.setAttribute("aria-label",label);return i;};
  const codeField=value=>{const i=Object.assign(document.createElement("input"),{type:"text",maxLength:12,spellcheck:false,autocomplete:"off",value});i.setAttribute("aria-label","Code");return i;};
  const emptyRow=(cols,text)=>{const tr=el("tr"),c=el("td",text,"muted empty");c.colSpan=cols;tr.append(c);return tr;};
  let pa=null,paying=null;
  const cents=v=>Math.round(Number(v)*100);
  async function paAct(path,payload){try{pa=await post("/api/admin/partners/"+path,payload);renderPartners();refresh();return true;}catch(e){failNote(e);return false;}}
  function paChannels(p){const c=el("td");p.channels.forEach(x=>{const d=el("div");d.append(outLink(x.url,x.platform+" "+x.name));c.append(d);});return c;}
  function paVideo(v){
    const tr=el("tr"),views=field(v.status==="review"?"":v.views,"Views","1"),tools=el("div",undefined,"pa-tools");
    const save=button(v.status==="review"?"Count":"Count again","",()=>views.value.trim()?paAct("count",{id:v.id,views:views.value}):views.focus());
    tools.append(views,save);
    if(v.status!=="declined")tools.append(button("Decline","danger",async()=>{const note=await ask("Decline this video",{text:v.url,note:"Why? (the partner sees it)",ok:"Decline",bad:true});if(note!==null)return paAct("decline-video",{id:v.id,note});}));
    const link=td(outLink(v.url,v.url.replace(/^https:\/\/(www\.)?/,"").replace(/\/$/,"")));if(v.note)link.append(el("div","Declined: "+v.note,"small neg"));
    tr.append(link,td(playerLink(v.user,v.name)),el("td",when(v.status==="review"?v.added:v.counted)));
    if(v.status!=="review")tr.append(el("td",usdt(v.earned),"num"));
    tr.append(td(tools));return tr;
  }
  function renderPartners(){
    if(!pa)return;
    const apps=pa.partners.filter(p=>p.status==="pending"),list=pa.partners.filter(p=>p.status==="approved"||p.status==="paused");
    by("paApps").replaceChildren(...(apps.length?apps.map(p=>{
      const tr=el("tr"),code=codeField(""),share=field(pa.program.share,"Share, %","1"),tools=el("div",undefined,"pa-tools");
      tools.append(code,share,button("Approve","",()=>paAct("decide",{user:p.user,status:"approved",code:code.value,share:share.value})),
        button("Decline","danger",async()=>{const note=await ask("Decline "+(p.name||p.user),{note:"Why? (the applicant sees it)",ok:"Decline",bad:true});if(note!==null)return paAct("decide",{user:p.user,status:"declined",note});}));
      tr.append(td(playerLink(p.user,p.name)),paChannels(p),el("td",p.contact),el("td",when(p.applied)),td(tools));return tr;}):[emptyRow(5,"No applications waiting")]));
    const review=pa.videos.filter(v=>v.status==="review"),done=pa.videos.filter(v=>v.status!=="review");
    by("paReview").replaceChildren(...(review.length?review.map(paVideo):[emptyRow(4,"No videos waiting")]));
    by("paDone").replaceChildren(...(done.length?done.map(paVideo):[emptyRow(5,"None yet")]));
    by("paList").replaceChildren(...(list.length?list.map(p=>{
      const tr=el("tr"),code=codeField(p.code||""),share=field(p.code?p.share:pa.program.share,"Share, %","1"),rate=field((p.rate/100).toFixed(2),"Rate, USDT per 1,000 views","0.01"),tools=el("div",undefined,"pa-tools"),more=el("div",undefined,"pa-tools");
      const paused=p.status==="paused";
      tools.append(code,share,rate,button("Save","",()=>paAct("decide",{user:p.user,status:"approved",code:code.value,share:share.value,rate:cents(rate.value)})));
      if(paused)for(const x of tools.children)x.disabled=true;
      if(p.balance>0){const b=button("Pay","",()=>openPay(p));b.disabled=!p.address;b.title=p.address||"No payout address yet";more.append(b);}
      more.append(paused?button("Resume","",()=>paAct("decide",{user:p.user,status:"approved",rate:p.rate})):button("Pause","danger",async()=>{const note=await ask("Pause "+(p.name||p.user),{note:"Why? (the partner sees it)",ok:"Pause",bad:true});if(note!==null)return paAct("decide",{user:p.user,status:"paused",note});}));
      const who=td(playerLink(p.user,p.name));if(paused)who.append(el("div","Paused","small neg"));
      tr.append(who,paChannels(p),el("td",p.contact),el("td",String(p.players),"num"),el("td",String(p.paying),"num"),el("td",usdt(p.paid),"num"),el("td",usdt(p.balance),"num strong"),td(tools),td(more));return tr;}):[emptyRow(9,"No partners yet")]));
    if(!by("paProgram").contains(document.activeElement)){by("paShare").value=pa.program.share;by("paMinViews").value=pa.program.minViews;by("paMinPayout").value=(pa.program.minPayout/100).toFixed(2);}
  }
  function openPay(p){paying=p;set("paPayTitle","Pay "+(p.name||p.user));set("paPayAddr",p.address);by("paPayAmount").value=(p.balance/100).toFixed(2);by("paPayTx").value="";show("paPayErr",false);by("paPay").showModal();}
  by("paPayClose").onclick=()=>by("paPay").close();
  by("paPayForm").onsubmit=async e=>{e.preventDefault();e.submitter.disabled=true;
    try{pa=await post("/api/admin/partners/pay",{user:paying.user,cents:cents(by("paPayAmount").value),address:paying.address,tx:by("paPayTx").value.trim()});by("paPay").close();renderPartners();}
    catch(err){set("paPayErr",err.message);show("paPayErr",true);}finally{e.submitter.disabled=false;}};
  by("paSave").onclick=async()=>set("paMsg",await paAct("program",{share:by("paShare").value,minViews:by("paMinViews").value,minPayout:cents(by("paMinPayout").value)})?"Saved.":"");
  async function loadPartners(){try{pa=await get("/api/admin/partners");renderPartners();}catch(e){failNote(e);}}

  /* ---------- promotions ---------- */
  let promo=null,promoDraft=null;
  const PROMO_CARDS=[["depositWheel","Deposit bonus (wheel)"],["creator","Creator code"],["daily","Daily bonus"],["referral","Invite friends"],["firstDeposit","First top-up bonus"]];
  const PROMO_FIELDS=[
    ["firstDeposit","percent","Bonus, %","Share of the first top-up given as bonus"],
    ["firstDeposit","cap","Largest bonus, $",""],
    ["firstDeposit","wager","Wagering, × bonus","Wheel entries to play before it becomes cash"],
    ["firstDeposit","days","Days to wager",""],
    ["firstDeposit","cashCap","Cash-out cap, × bonus","Most a bonus can turn into"],
    ["creator","percent","Bonus, %","Of the first top-up, for a player with a creator's code"],
    ["creator","cap","Largest bonus, $",""],
    ["creator","wager","Wagering, × bonus","20 × 5% is the top-up played once"],
    ["creator","days","Days to wager",""],
    ["creator","cashCap","Cash-out cap, × bonus",""],
    ["referral","share","Share of house edge, %","Of what the house expects to keep on the friend's wheel entries"],
    ["referral","days","Days it pays",""],
    ["referral","friendBonus","Friend's first bonus, $","Wagered once on the wheel"],
    ["referral","monthlyCap","Friends per 30 days","For each player who invites"],
    ["depositWheel","minDeposit","Smallest top-up, $","Each one this big or bigger earns a spin once it is played on SpinCounter"],
    ["depositWheel","cap","Largest top-up that counts, $","A 100% prize pays at most this"],
    ["depositWheel","maxPerDay","Spins per 24 hours",""],
    ["depositWheel","wager","Wagering, × prize","Wheel entries to play before a prize becomes cash"],
    ["depositWheel","days","Days to spin and wager",""],
    ["depositWheel","cashCap","Cash-out cap, × prize",""],
    ["daily","wager","Wagering, × coins","Wheel entries to play before the coins become cash"],
    ["daily","days","Days to wager",""],
    ["daily","cashCap","Cash-out cap, × coins",""],
  ];
  const nameOf=(n,id)=>n||id;
  function playerLink(id,name){const b=el("button",nameOf(name,id),"linkish");b.type="button";b.onclick=()=>openPlayer(id);return b;}
  function promoCost(){
    const f=promoDraft.firstDeposit,c=promoDraft.creator,r=promoDraft.referral,edge=promo.edge;
    const bonus=Math.min(f.cap,Math.round(100*f.percent/100)),wagered=bonus*f.wager,earns=wagered*edge,plus=Math.min(c.cap,c.percent);
    return "A $100 top-up, played once on the wheel: the house expects to keep $"+pts(100*edge)+" ("+pct(edge*100,1)+" edge)."+wheelCost()
      +" Creator code: +$"+pts(plus)+" on a first top-up of $100, and the creator's share on top (Partners)."+dailyCost(edge)
      +" First top-up bonus: $"+bonus+" on $100; wagering it means $"+wagered+" of wheel entries, which keep $"+pts(earns)+"."
      +" Referral: a friend who plays $300 of wheel entries earns the referrer $"+pts(300*edge*r.share/100)+", plus the friend's $"+r.friendBonus+" bonus.";
  }
  function wheelCost(){
    const w=promoDraft.depositWheel,prizes=String(w.prizes||"").split(",").map(x=>x.split(":").map(Number)).filter(([a,b])=>a>0&&b>0);
    const total=prizes.reduce((s,[,b])=>s+b,0);if(!total)return " Deposit bonus: write the prizes as percent:weight.";
    const avg=prizes.reduce((s,[a,b])=>s+a*b,0)/total;
    return " Deposit bonus: a spin gives back "+pct(avg,1)+" of the top-up on average, $"+pts(Math.min(100,w.cap)*avg/100)+" of $100.";
  }
  function dailyCost(edge){
    const d=promoDraft.daily,prizes=String(d.prizes||"").split(",").map(x=>x.split(":").map(Number)).filter(([a,b])=>a>0&&b>0);
    const total=prizes.reduce((s,[,b])=>s+b,0);if(!total)return " Daily bonus: write the coins as cents:weight.";
    // prizes are cents
    const avg=prizes.reduce((s,[a,b])=>s+a*b,0)/total/100,back=avg*d.wager*edge,cost=Math.max(0,avg-back);
    return " Daily bonus: a pack drops $"+avg.toFixed(3)+" on average and costs about $"+cost.toFixed(3)+" after wagering, so 100 players opening one every day cost about $"+pts(cost*100*30)+" a month.";
  }
  function renderPromo(){
    if(!promo)return;
    if(!promoDraft)promoDraft=JSON.parse(JSON.stringify(promo.config));
    set("promoEdge","Bonus $ pay for wheel entries only: the wheel is the only game the house earns on ("+pct(promo.edge*100,1)+" edge). Grants count as a cost in House profit when given.");
    const field=(label,help,type,value,change)=>{
      const l=el("label"),name=el("span",label),i=Object.assign(document.createElement("input"),{type,value,spellcheck:false});
      if(help)name.append(el("small",help));i.oninput=()=>{change(i.value);set("promoCost",promoCost());};l.append(name,i);if(type==="text")l.className="long";return l;};
    const toggle=(label,on,change)=>{const l=el("label",undefined,"check"),i=Object.assign(document.createElement("input"),{type:"checkbox",checked:on});i.onchange=()=>change(i.checked);l.append(el("span",label),i);return l;};
    by("promoForm").replaceChildren(...PROMO_CARDS.map(([group,title])=>{
      const card=el("article",undefined,"bo-card rules"),d=promoDraft[group],head=toggle(title,d.on,v=>{d.on=v;});head.classList.add("title");card.append(head);
      if(group==="daily")card.append(toggle("Only players who topped up",d.depositedOnly,v=>{d.depositedOnly=v;}));
      card.append(...PROMO_FIELDS.filter(f=>f[0]===group).map(([,k,label,help])=>field(label,help,"number",d[k],v=>{d[k]=Number(v);})));
      if(group==="depositWheel")card.append(field("Prizes (% of the top-up:weight, in wheel order)","2:500,10:60,100:5 means 100% comes up 5 times in 565","text",d.prizes,v=>{d.prizes=v;}));
      if(group==="daily")card.append(field("Coins in the pack (cents:weight)","5:45,10:30,25:15 means 5¢ in 45 packs of 90","text",d.prizes,v=>{d.prizes=v;}));
      return card;
    }));
    set("promoCost",promoCost());
    by("promoToPay").replaceChildren(...(promo.toPay.length?promo.toPay.map(x=>{const tr=el("tr"),who=el("td");who.append(playerLink(x.referrer));tr.append(who,el("td","$"+x.amount,"num"));return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted empty">Nothing to pay</td>'})]));
    show("promoPay",promo.toPay.length>0);
    by("promoOffers").replaceChildren(...(promo.offers.length?promo.offers.map(o=>{const tr=el("tr"),who=el("td");who.append(playerLink(o.user,o.name));
      const act=el("td",undefined,"acts");if(o.status==="active"){const b=el("button","Void","btn sm danger");b.type="button";b.onclick=async()=>{const reason=await ask("Void this bonus",{note:"Why? (kept in the log)",ok:"Void it",bad:true});if(reason!==null)promoAct("/api/admin/promo/void",{user:o.user,reason});};act.append(b);}
      tr.append(who,el("td",o.kinds.replace("first-deposit","first top-up").replace("creator-code","creator code").replace("wheel","top up wheel")),el("td","$"+o.granted+(o.balance!==null?" ($"+o.balance+" now)":""),"num"),el("td","$"+o.wagerLeft+" of "+o.wagerTotal,"num"),el("td","$"+o.cashCap,"num"),el("td",when(o.expires),"muted"),el("td",o.status+(o.note?" · "+o.note:"")),act);return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted empty" colspan="8">No bonuses yet</td>'})]));
    by("promoRefs").replaceChildren(...(promo.referrals.length?promo.referrals.map(r=>{const tr=el("tr"),f=el("td"),rr=el("td");f.append(playerLink(r.friend,r.friendName));rr.append(playerLink(r.referrer,r.referrerName));
      const act=el("td",undefined,"acts");if(r.status==="active"||r.status==="blocked"){const next=r.status==="active"?"blocked":"active";const b=el("button",next==="blocked"?"Block":"Allow","btn sm"+(next==="blocked"?" danger":""));b.type="button";b.onclick=async()=>{const note=await ask(next==="blocked"?"Block this referral":"Allow this referral",{note:"Note (kept in the log)",ok:next==="blocked"?"Block":"Allow",bad:next==="blocked"});if(note!==null)promoAct("/api/admin/promo/referral",{friend:r.friend,status:next,note});};act.append(b);}
      tr.append(f,rr,el("td",when(r.at),"muted"),el("td",r.status+(r.linked?" · linked":"")+(r.note&&r.note!==r.status?" · "+r.note:""),r.linked||r.status!=="active"?"neg":""),el("td","$"+pts(r.open),"num"),act);return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted empty" colspan="6">No referrals yet</td>'})]));
    const n=promo.toPay.length;show("navPromo",n>0);set("navPromo",n);
  }
  async function loadPromo(){try{promo=await get("/api/admin/promo");renderPromo();}catch(e){failNote(e);}}
  async function promoAct(path,payload){try{await post(path,payload);await loadPromo();}catch(e){failNote(e);}}
  by("promoSave").onclick=async()=>{try{await post("/api/admin/promo",{config:promoDraft});set("promoMsg","Saved.");promoDraft=null;await loadPromo();}catch(e){set("promoMsg",e.message);}};
  by("promoPay").onclick=async()=>{
    const total=promo.toPay.reduce((n,x)=>n+x.amount,0);
    const code=await ask("Pay referral earnings",{facts:[["Total","$"+total],["Players",promo.toPay.length]],code:promo.codeRequired,ok:"Pay all"});if(code===null)return;
    try{const r=await post("/api/admin/promo/pay",{code});set("promoMsg","Paid $"+r.total+" to "+r.people+".");await loadPromo();}catch(e){failNote(e);}
  };

  /* ---------- log ---------- */
  async function loadLog(){
    try{const {log}=await get("/api/admin/log");
      by("logRows").replaceChildren(...(log.length?log.map(x=>{const tr=el("tr");const who=el("td");if(x.target){const a=el("button",x.target,"linkish");a.type="button";a.onclick=()=>openPlayer(x.target);who.append(a);}
        tr.append(el("td",when(x.at),"muted"),el("td",x.actor==="auto"?"Automatic":"Operator"),el("td",x.action),who,el("td",x.detail||""));return tr;}):[Object.assign(el("tr"),{innerHTML:'<td class="muted empty" colspan="5">Nothing yet</td>'})]));
    }catch(e){failNote(e);}
  }

  /* ---------- speed ---------- */
  // telemetry.mjs: per route and per outside service; the event loop is blocked while the server
  // does synchronous work (database, JSON), and every player waits for that.
  async function loadSpeed(){
    try{
      const s=await get("/api/admin/speed"),ms=x=>(Math.round(x*10)/10)+" ms";
      const rows=list=>list.length?list.map(r=>{const tr=el("tr");tr.append(el("td",r.name),el("td",String(r.count),"num"),el("td",ms(r.p50),"num"),el("td",ms(r.p95),"num"+(r.p95>=500?" bad":"")),el("td",ms(r.max),"num"),el("td",String(r.errors),"num"+(r.errors?" bad":"")));return tr;})
        :[Object.assign(el("tr"),{innerHTML:'<td class="muted" colspan="6">Nothing yet</td>'})];
      by("spRoutes").replaceChildren(...rows(s.routes));by("spCalls").replaceChildren(...rows(s.calls));
      const loop=s.eventLoop;
      kv("spServer",[["Up since",when(s.since)],["Memory",s.memoryMB+" MB"],["Event loop delay, median",ms(loop.p50)],["99%",ms(loop.p99),loop.p99>=50?"bad":""],["Longest block",ms(loop.max),loop.max>=100?"bad":""],
        ["OpenTelemetry",s.export?(s.export.error?"Failing":"On, "+s.export.sent+" spans"):"Off"]]);
      by("spOtel").textContent=s.export?(s.export.error?"Sending to "+s.export.to+" fails: "+s.export.error:"Sending traces to "+s.export.to+"."):"To send traces to Grafana, Honeycomb, Jaeger or another OpenTelemetry service, set OTEL_EXPORTER_OTLP_ENDPOINT (and OTEL_EXPORTER_OTLP_HEADERS for its key).";
      kv("spSlow",s.slow.length?s.slow.slice(0,8).map(x=>[x.route+" · "+when(x.at),x.ms+" ms"]):[["None over 500 ms",""]]);
    }catch(e){failNote(e);}
  }

  /* ---------- unlock (authenticator code) ---------- */
  function setLocked(on){
    locked=on;show("unlock",on);document.body.classList.toggle("locked",on);if(on&&askBox.open)closeAsk(null);if(on)dlg.close();
    if(on){data=null;for(const s of document.querySelectorAll(".bo-tab"))s.hidden=true;show("lockNow",false);setTimeout(()=>by("unlockCode").focus(),0);}
  }
  by("unlockForm").addEventListener("submit",async e=>{
    e.preventDefault();show("unlockErr",false);
    const btn=e.submitter||by("unlockForm").querySelector("button");btn.disabled=true;
    try{const r=await post("/api/admin/unlock",{code:by("unlockCode").value});set("unlockMin",r.minutes);by("unlockCode").value="";setLocked(false);await refresh();route();}
    catch(err){set("unlockErr",err.message);show("unlockErr",true);by("unlockCode").select();}
    finally{btn.disabled=false;}
  });
  by("lockNow").addEventListener("click",async()=>{try{await post("/api/admin/lock");}catch{}setLocked(true);});

  /* ---------- shell ---------- */
  for(const n of document.querySelectorAll("[data-icon]"))n.insertAdjacentHTML("afterbegin",svg(n.dataset.icon));
  // phones: the menu slides in over the page
  function drawer(on){document.body.classList.toggle("drawer",on);show("shade",on);by("canvas").inert=on;by("menuBtn").setAttribute("aria-expanded",String(on));}
  by("menuBtn").onclick=()=>drawer(true);by("shade").onclick=()=>drawer(false);
  document.addEventListener("keydown",e=>{if(e.key==="Escape")drawer(false);});
  async function act(path,payload,msg){try{await post(path,payload);await refresh();return true;}catch(e){failNote(e);return false;}}
  function route(){
    tab=(location.hash.slice(1)||"overview");if(!by("tab-"+(tab==="watch"?"players":tab)))tab="overview";
    for(const s of document.querySelectorAll(".bo-tab"))s.hidden=locked||s.id!=="tab-"+(tab==="watch"?"players":tab);
    if(locked)return;
    for(const a of document.querySelectorAll("[data-tab]")){a.classList.toggle("selected",a.dataset.tab===tab);if(a.dataset.tab===tab)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");}
    drawer(false);window.scrollTo(0,0);
    if(tab==="players"||tab==="watch"){if(tab==="watch"&&plFilter==="all")plFilter="flagged";loadPlayers();loadReports();}
    if(tab==="skins")loadSkins();
    if(tab==="deposits")loadDeposits();
    if(tab==="withdrawals")loadWithdrawals();
    if(tab==="log")loadLog();
    if(tab==="speed")loadSpeed();
    if(tab==="promo")loadPromo();
    if(tab==="partners")loadPartners();
    render();
  }
  function render(){
    if(!data)return;
    show("lockNow",data.codeRequired);set("unlockMin",data.unlockMinutes);
    const live=data.lobby.tables.filter(t=>["open","waiting","playing"].includes(t.phase)).length;
    show("navLive",live>0);set("navLive",live);
    const watch=data.flags.flagged+data.reports;show("navWatch",watch>0);set("navWatch",watch);
    show("navPartners",data.partnersWaiting>0);set("navPartners",data.partnersWaiting);
    show("navWallet",data.crypto);show("navDeposits",data.deposits);for(const id of ["navOutTab","barOut"])show(id,data.withdrawals!==null);show("navOut",data.withdrawals>0);set("navOut",data.withdrawals||"");
    if(tab==="overview")renderOverview();
    else if(tab==="live")renderLive();
    else if(tab==="wheel"){renderWheelEditor();renderCommission();}
    else if(tab==="rules")renderRules();
  }
  async function refresh(){
    try{data=await get("/api/admin/overview");show("denied",false);render();}catch(e){failNote(e);}
  }
  window.addEventListener("hashchange",route);
  // Overview and Live refresh on their own; editors do not, so typing is never overwritten.
  setInterval(()=>{if(!locked&&!document.hidden&&(tab==="overview"||tab==="live"))refresh();if(!locked&&!document.hidden&&tab==="speed")loadSpeed();},5000);
  setInterval(()=>{if(!locked&&!document.hidden&&tab==="withdrawals")loadWithdrawals();},15000);
  refresh().then(route);
})();
