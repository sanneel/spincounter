"use strict";
(() => {
  const by = id => document.getElementById(id);
  const loginState = new URLSearchParams(location.search).get("login");
  const STAKES = [5,10,25,50,100];
  const FILTERS = [["all","All formats"],["1v1","1v1"],["1v1awp","1v1 AWP"],["2v2","2v2"],["5v5","5v5"]];
  const KIND_FILTERS = [["all","All games"],["spin","Spin Counter"],["classic","Classic"]];
  const KIND_TEXT = {spin:"Spin Counter",classic:"Classic"};
  const PHASE_TEXT = {open:"Waiting for players",waiting:"In queue, waiting for a server",provisioning:"Preparing the server…",playing:"Match in progress",complete:"Match finished",error:"Match stopped"};
  let state = null, busy = false, pollError = "", refreshing = false, filter = "all", kindFilter = "all";
  let actionError = loginState==="denied" ? "This account does not have access." : loginState==="failed" ? "Sign-in failed. Try again." : "";
  const pick = {kind:"spin", format:"1v1", stake:10, levels:"", region:""};
  // FACEIT level limits offered in the create popup: "min-max", "" = anyone.
  const LEVELS = [["","Anyone"],["1-3","1–3"],["4-7","4–7"],["6-10","6–10"],["8-10","8–10"]];
  // Not offered in the create popup.
  const HIDDEN_FORMATS = {spin:["2v2"]};

  const set = (id,text) => { by(id).textContent = text; };
  const show = (id,visible) => { by(id).hidden = !visible; };
  function el(tag,content,className){
    const n=document.createElement(tag);
    if(className)n.className=className;
    if(content!==undefined&&content!==null)n.textContent=String(content);
    return n;
  }
  const money = n => "$"+(Math.round(n*100)/100);
  const levelText = l => "FACEIT "+(l.min===l.max?l.min:l.min+"–"+l.max);
  const regionName = code => state.regionNames?.[code]||code.toUpperCase();
  // Can this viewer sit at a table with this level limit?
  const levelOk = t => !t.levels||Boolean(state.me?.faceit&&state.me.faceit.level>=t.levels.min&&state.me.faceit.level<=t.levels.max);
  const lvlTag = level => el("span",level,"lvl"+(level>=8?" high":level>=4?" mid":""));
  const tableTags = t => [t.levels&&levelText(t.levels),t.region&&state.regions.length>1&&regionName(t.region),t.map].filter(Boolean);

  // A row of toggle buttons. Buttons are only rebuilt when the options change,
  // so the 2-second refresh does not steal keyboard focus.
  function choices(id,items,current,onPick){
    const box=by(id),key=JSON.stringify(items);
    if(box.dataset.key!==key){
      box.dataset.key=key;
      box.replaceChildren(...items.map(([,label,sub])=>{
        const b=el("button",undefined,"opt");b.type="button";
        b.append(el("span",label,"opt-name"));if(sub)b.append(el("span",sub,"opt-sub"));
        return b;
      }));
    }
    [...box.children].forEach((b,i)=>{
      b.setAttribute("aria-pressed",String(items[i][0]===current));
      b.onclick=()=>{onPick(items[i][0]);render();};
    });
  }
  function avatarNode(name,url){
    const a=el("span",undefined,"avatar");
    if(typeof url==="string"&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(url)){
      const img=document.createElement("img");img.alt="";img.src=url;img.referrerPolicy="no-referrer";a.append(img);
    }else a.textContent=name?String(name).trim().charAt(0).toUpperCase():"";
    return a;
  }

  /* ---------- wheel (Spin Counter) ---------- */
  const wheelNode = by("wheel"), pointerNode = by("pointer");
  // The draw takes over the screen: a countdown, the spin, the prize, then it goes.
  const COUNT_STEP = 700, WHEEL_LINGER = 2500, STAGE_FADE = 350;
  const NS = "http://www.w3.org/2000/svg";
  let segNodes = [], wheel = {rotated:0, landedFor:null, timeout:null, hide:null, done:false}, tickRaf = 0, lastSeg = null;
  function svg(tag,attrs,parent){const n=document.createElementNS(NS,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);if(parent)parent.append(n);return n;}
  function pt(r,deg){const a=deg*Math.PI/180;return [(r*Math.sin(a)).toFixed(2),(-r*Math.cos(a)).toFixed(2)];}
  // Colours come from the stylesheet so both themes work.
  function buildWheel(values){
    const key=values.join(",");
    if(wheelNode.dataset.key===key)return;
    wheelNode.dataset.key=key;
    const root=svg("svg",{viewBox:"-120 -120 240 240"});
    svg("circle",{r:"112",class:"rim"},root);
    const step=360/values.length;
    segNodes=values.map((n,i)=>{
      const [x0,y0]=pt(104,i*step-step/2),[x1,y1]=pt(104,i*step+step/2);
      const g=svg("g",{class:"seg "+(i===values.length-1?"top":i%2?"b":"a")},root);
      svg("path",{d:"M0 0 L"+x0+" "+y0+" A104 104 0 0 1 "+x1+" "+y1+" Z"},g);
      const t=svg("text",{class:"num",x:"0",y:"-72","text-anchor":"middle","dominant-baseline":"middle",transform:"rotate("+i*step+")"},g);
      t.textContent=n>=1000?Math.round(n/100)/10+"k":String(n);
      return g;
    });
    svg("circle",{r:"36",class:"hub"},root);
    wheelNode.replaceChildren(root);
  }
  function currentAngle(){
    const m=getComputedStyle(wheelNode).transform;if(!m||m==="none")return 0;
    const v=m.match(/matrix\(([^)]+)\)/);if(!v)return 0;
    const [a,b]=v[1].split(",").map(Number);return (Math.atan2(b,a)*180/Math.PI+360)%360;
  }
  function tickLoop(){
    const seg=Math.floor(((currentAngle()+30)%360)/60);
    if(lastSeg!==null&&seg!==lastSeg){pointerNode.classList.remove("tick");void pointerNode.getBoundingClientRect();pointerNode.classList.add("tick");}
    lastSeg=seg;tickRaf=requestAnimationFrame(tickLoop);
  }
  function resetWheel(){
    clearTimeout(wheel.timeout);clearTimeout(wheel.hide);cancelAnimationFrame(tickRaf);
    wheel={rotated:0,landedFor:null,timeout:null,hide:null,done:false};
    by("stage").classList.remove("counting","leaving");
    wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
    wheelNode.style.transition="none";wheelNode.style.transform="rotate(0deg)";void wheelNode.getBoundingClientRect();wheelNode.style.transition="";
    set("prize","");
  }
  function spinTo(t,instant){
    const key=t.id+":"+t.prizeIndex;if(wheel.landedFor===key)return;
    wheel.landedFor=key;clearTimeout(wheel.hide);wheel.done=false;
    const step=360/t.wheel.length,target=(360-t.prizeIndex*step)%360,jitter=Math.random()*step*0.5-step*0.25;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;instant=instant||reduced;
    wheel.rotated=wheel.rotated+(instant?0:360*7)+((target-(wheel.rotated%360))+360)%360+jitter;
    const stage=by("stage");
    stage.classList.remove("leaving");
    wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
    const land=()=>{
      cancelAnimationFrame(tickRaf);
      if(instant){void wheelNode.getBoundingClientRect();wheelNode.style.transition="";}
      wheel.timeout=null;wheelNode.classList.add("landed");segNodes[t.prizeIndex]?.classList.add("win");
      set("prize",money(t.prize));set("stageTitle","Prize: "+money(t.prize));
      // a page opened after the draw skips it altogether
      if(instant)wheel.done=true;
      else wheel.hide=setTimeout(()=>{
        stage.classList.add("leaving");
        wheel.hide=setTimeout(()=>{wheel.done=true;render();},STAGE_FADE);
      },WHEEL_LINGER);
      render();
    };
    const spin=()=>{
      stage.classList.remove("counting");set("stageTitle","Drawing the prize");
      if(instant)wheelNode.style.transition="none";
      wheelNode.style.transform="rotate("+wheel.rotated+"deg)";set("prize","?");
      if(!instant){lastSeg=null;cancelAnimationFrame(tickRaf);tickRaf=requestAnimationFrame(tickLoop);}
      wheel.timeout=setTimeout(land,instant?30:5700);
    };
    if(instant){spin();return;}
    stage.classList.add("counting");set("stageTitle","Everyone is ready");
    const count=left=>{
      if(!left){spin();return;}
      set("count",left);wheel.timeout=setTimeout(()=>count(left-1),COUNT_STEP);
    };
    count(3);
  }

  /* ---------- quick play ---------- */
  const offeredFormats = kind => state.kinds[kind].formats.filter(f=>!HIDDEN_FORMATS[kind]?.includes(f));
  const isBracket = (kind,format) => (state.kinds[kind].bracket||[]).includes(format);
  const seatCount = (kind,format) => isBracket(kind,format)?4:state.formats[format].size*2;
  function renderPickers(kindId,formatId,stakeId){
    if(!offeredFormats(pick.kind).includes(pick.format))pick.format=offeredFormats(pick.kind)[0];
    choices(kindId,Object.keys(state.kinds).map(k=>[k,KIND_TEXT[k]]),pick.kind,v=>{pick.kind=v;});
    choices(formatId,offeredFormats(pick.kind).map(f=>[f,state.formats[f].label,seatCount(pick.kind,f)+" players"]),pick.format,v=>{pick.format=v;});
    choices(stakeId,STAKES.map(n=>[n,money(n)]),pick.stake,v=>{pick.stake=v;});
  }
  function renderPlay(){
    renderPickers("qKind","qFormat","qStake");
    const me=state.me,stake=pick.stake,spin=pick.kind==="spin";
    const found=state.lobby.quick[pick.kind+"|"+pick.format+"|"+stake];
    const players=seatCount(pick.kind,pick.format),size=state.formats[pick.format].size;
    show("intro",!me);show("how",!me);
    show("formatField",offeredFormats(pick.kind).length>1);
    show("qPlay",Boolean(me));show("qLogin",!me);
    // the dialog only adds something when there is a level or region to choose
    show("openCreate",Boolean(me)&&(state.faceit||state.regions.length>1));
    if(me){
      const poor=me.balance<stake;
      by("qPlay").disabled=busy||poor;
      set("qPlay",poor?"Not enough balance":"Play for "+money(stake));
    }
    show("qHint",Boolean(found));
    if(found)set("qHint",found.taken+(found.taken===1?" player is":" players are")+" waiting, "+(found.total-found.taken)+" more to start.");
    set("qPlayers",players);
    set("qWinLabel",spin?"Prize for the winner":size>1?"Winning team takes":"Winner takes");
    const low=state.spinPrizes[0][0],high=state.spinPrizes[state.spinPrizes.length-1][0];
    set("qWin",spin?money(stake*low)+" to "+money(stake*high):money(stake*size*2));
    set("qWinNote",!spin&&size>1?money(stake*2)+" each":"");
  }

  /* ---------- example bracket (signed-out page) ---------- */
  const DEMO_NAMES=["You","Player 2","Player 3","Player 4"];
  // a, b = who won each semifinal; final = who won the final. null = not chosen yet.
  const demo={a:null,b:null,final:null};
  function renderDemo(){
    const stake=pick.stake,prize=stake*state.spinPrizes[0][0];
    for(const button of by("how").querySelectorAll(".seatbtn")){
      const round=button.dataset.round;
      const player=round==="final"?demo[button.dataset.side]:Number(button.dataset.player);
      if(round==="final"){
        button.textContent=player===null?"Winner of semifinal "+button.dataset.side.toUpperCase():DEMO_NAMES[player];
        button.disabled=demo.a===null||demo.b===null;
      }
      const won=player!==null&&demo[round]===player;
      button.setAttribute("aria-pressed",String(won));
      button.classList.toggle("out",demo[round]!==null&&!won);
    }
    const champion=demo.final;
    set("demoHint",demo.a===null?"4 players put in "+money(stake)+" each. Tap who wins semifinal A."
      :demo.b===null?"Now tap who wins semifinal B."
      :champion===null?"Both winners meet. Tap who wins the final."
      :champion===0?"You won the tournament.":DEMO_NAMES[champion]+" won the tournament.");
    set("demoPrize",money(prize));
    set("demoResult",champion===null?"The wheel picks it before the match. Here it picked "+money(prize)+"."
      :champion===0?"You get "+money(prize)+" for your "+money(stake)+" entry."
      :DEMO_NAMES[champion]+" gets "+money(prize)+". You lose your "+money(stake)+" entry.");
    by("demoPayout").classList.toggle("done",champion!==null);
    show("demoReset",demo.a!==null||demo.b!==null);
  }
  by("how").addEventListener("click",e=>{
    const button=e.target.closest("button");if(!button||!state)return;
    if(button.id==="demoReset")demo.a=demo.b=demo.final=null;
    else{
      const round=button.dataset.round;
      const player=round==="final"?demo[button.dataset.side]:Number(button.dataset.player);
      if(player===null)return;
      demo[round]=player;
      // a different semifinal winner cancels a final that no longer makes sense
      if(demo.final!==null&&demo.final!==demo.a&&demo.final!==demo.b)demo.final=null;
    }
    render();
  });

  /* ---------- open tables ---------- */
  function seatDots(t){
    const box=el("span",undefined,"seats");
    const dots=el("span",undefined,"dots");
    for(let i=0;i<t.total;i++)dots.append(el("i",undefined,i<t.taken?"full":""));
    box.append(dots,el("span",t.taken+" of "+t.total,"seats-text"));
    return box;
  }
  function joinButton(t){
    if(!state.me){const a=el("a","Join","btn primary sm");a.href="/auth/steam";return a;}
    const b=el("button","Join","btn primary sm");b.type="button";
    const poor=state.me.balance<t.stake,outside=!levelOk(t);
    b.disabled=busy||Boolean(state.table)||t.taken>=t.total||poor||outside;
    if(poor)b.textContent="Low balance";
    else if(outside)b.textContent="Level "+(t.levels.min===t.levels.max?t.levels.min:t.levels.min+"–"+t.levels.max);
    b.addEventListener("click",()=>act("join",{tableId:t.id}));
    return b;
  }
  function tableRow(t){
    const row=el("li",undefined,"row "+t.kind+(t.mine?" mine":""));
    const game=el("div",undefined,"c-game");
    game.append(el("strong",KIND_TEXT[t.kind]+" "+state.formats[t.format].label));
    const info=el("span",undefined,"tags");
    for(const tag of tableTags(t))info.append(el("span",tag));
    // signed-in viewers see who is already sitting
    for(const s of t.teams?.flat()||[]){
      const who=el("span",s.label,"who"+(s.me?" me":""));
      if(s.level)who.prepend(lvlTag(s.level));
      info.append(who);
    }
    game.append(info);
    const entry=el("div",money(t.stake),"c-entry");entry.dataset.label="Entry";
    const prize=el("div",t.kind==="spin"?"up to "+money(t.wheel[t.wheel.length-1]):money(t.pot),"c-prize");prize.dataset.label="Prize";
    const seats=el("div",undefined,"c-seats");seats.append(seatDots(t));
    const go=el("div",undefined,"c-go");go.append(joinButton(t));
    row.append(game,entry,prize,seats,go);
    return row;
  }
  let rowsKey="";
  function renderLists(){
    const all=state.tables||[];
    // Filters appear only when there is something to tell apart.
    const kinds=KIND_FILTERS.filter(([k])=>k==="all"||all.some(t=>t.kind===k));
    const formats=FILTERS.filter(([f])=>f==="all"||all.some(t=>t.format===f));
    if(!kinds.some(([k])=>k===kindFilter))kindFilter="all";
    if(!formats.some(([f])=>f===filter))filter="all";
    show("kindFilter",kinds.length>2);show("filters",formats.length>2);
    show("filterBar",kinds.length>2||formats.length>2);
    if(kinds.length>2)choices("kindFilter",kinds,kindFilter,v=>{kindFilter=v;});else kindFilter="all";
    if(formats.length>2)choices("filters",formats,filter,v=>{filter=v;});else filter="all";
    const {tables:total,waiting}=state.lobby;
    set("lobbyCount",total?total+(total===1?" table, ":" tables, ")+waiting+(waiting===1?" player waiting":" players waiting"):"");
    // closest to starting first
    const list=all.filter(t=>(kindFilter==="all"||t.kind===kindFilter)&&(filter==="all"||t.format===filter))
      .sort((a,b)=>(a.total-a.taken)-(b.total-b.taken));
    const key=JSON.stringify([list,all.length,total,state.me&&[state.me.balance,state.me.faceit?.level],Boolean(state.table),busy]);
    if(key===rowsKey)return;rowsKey=key;
    show("boardCols",list.length>0);
    by("rows").replaceChildren(...(list.length?list.map(tableRow):[el("li",all.length?"No open tables match these filters.":"No one is waiting right now.","empty")]));
    if(total>all.length)by("rows").append(el("li","Showing the "+all.length+" tables closest to starting. Play above searches all "+total+".","empty"));
  }
  function renderCreate(){
    const formats=state.formats;
    renderPickers("kindPick","formatPick","stakePick");
    show("levelField",Boolean(state.faceit));show("regionField",state.regions.length>1);
    choices("levelPick",LEVELS,pick.levels,v=>{pick.levels=v;});
    if(!state.regions.includes(pick.region))pick.region=state.regions[0]||"";
    choices("regionPick",state.regions.map(code=>[code,regionName(code)]),pick.region,v=>{pick.region=v;});
    const range=pickedLevels();
    const bracket=isBracket(pick.kind,pick.format);
    const stake=pick.stake,seats=seatCount(pick.kind,pick.format),pot=stake*seats;
    set("sumSeats",bracket?"4 (2 semifinals + final)":seats+" ("+formats[pick.format].size+" per team)");
    set("sumPot",money(pot));
    const low=state.spinPrizes[0][0],high=state.spinPrizes[state.spinPrizes.length-1][0];
    set("winLabel",pick.kind==="spin"?(bracket?"Final winner takes":"Winning team takes")+" "+low+"× to "+high+"× the entry":"Winning team takes");
    set("winValue",pick.kind==="spin"?money(stake*low)+" – "+money(stake*high):money(pot));
    const me=state.me;
    show("createBtn",Boolean(me));show("createLogin",!me);
    const outside=Boolean(me&&range&&!levelOk({levels:range}));
    by("createBtn").disabled=busy||Boolean(state.table)||(me&&me.balance<stake)||outside;
    set("createBtn",state.table?"Finish your current table first":me&&me.balance<stake?"Not enough balance":outside?(me.faceit?"Your level is "+me.faceit.level:"No FACEIT profile found"):"Open table");
  }
  function pickedLevels(){
    if(!state.faceit||!pick.levels)return null;
    const [min,max]=pick.levels.split("-").map(Number);return {min,max};
  }

  /* ---------- table view ---------- */
  function rosterSeat(s){
    if(!s)return el("div","Open seat","rseat open");
    const n=el("div",undefined,"rseat"+(s.me?" me":""));
    n.append(avatarNode(s.label,s.avatar));
    const name=el("strong",s.label,"rname");if(s.me)name.append(el("span","YOU","you"));
    if(s.level)n.append(lvlTag(s.level));
    n.append(name,el("span",s.ready?"Ready":"Waiting","rstate"+(s.ready?" ready":"")));
    return n;
  }
  function renderTable(t){
    const fmt=state.formats[t.format].label;
    set("tvLabel",(t.kind==="spin"?"Spin Counter ":"")+fmt);
    by("tvMeta").replaceChildren(...[money(t.stake)+" entry",t.taken+" of "+t.total+" players",t.map&&"Map: "+t.map,t.levels&&levelText(t.levels),t.region&&state.regions.length>1&&regionName(t.region)].filter(Boolean).map(x=>el("li",x)));
    const cur=t.current;
    let status=PHASE_TEXT[t.phase]||"";
    if(["waiting","playing"].includes(t.phase)){
      if(t.out)status="You are out. You can follow the final here.";
      else if(cur?.state==="queued")status=cur.label+": in queue ("+cur.queuePos+"). Starts when the server is free.";
      else if(cur?.state==="starting")status=cur.label+": "+(state.servers?.warm||state.servers?.busy?"loading the match on the server…":"server is starting, 1–2 minutes…");
      else if(cur?.state==="live")status=cur.label+": connect to the server.";
      else if(cur?.state==="waiting"&&t.server){
        const sv=t.server;
        status=sv.state==="queued"?"Waiting for a server (queue position "+sv.queuePos+").":sv.state==="starting"?"server is starting, 1–2 minutes…":"Join the server and wait: "+cur.label+" starts once both players are in.";
      }
      else if(t.bracket)status="Waiting for the other semifinal.";
    }
    if(t.phase==="error")status=t.error||status;
    set("rosterTitleA",t.bracket?"Semifinal A":"Team A");set("rosterTitleB",t.bracket?"Semifinal B":"Team B");
    renderBracket(t);
    set("tvStatus",status);by("tvStatus").classList.toggle("bad",t.phase==="error");
    for(const side of [0,1])by(side?"rosterB":"rosterA").replaceChildren(...Array.from({length:t.size},(_,i)=>rosterSeat(t.teams[side][i])));
    const spinning=Boolean(wheel.timeout);
    if(t.kind==="spin"){
      set("potLabel",t.prize!=null&&!spinning?"Prize":"Prize from");
      set("potValue",t.prize!=null&&!spinning?money(t.prize):money(t.wheel[0])+"+");
      set("potNote",t.prize!=null?"Picked by the wheel":"The wheel spins when everyone is ready");
    }else{set("potLabel","Pot");set("potValue",money(t.pot));set("potNote","Split by the winning team");}
    // wheel
    const started=t.prizeIndex!=null;
    // The wheel panel is hidden until the spin; force a layout after showing it, or the browser skips the spin transition.
    const wasHidden=by("stage").hidden;
    const still=(firstRender&&t.phase!=="waiting")||window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(still&&started)by("stage").classList.add("leaving");
    show("stage",t.kind==="spin"&&started&&!still&&!(wheel.done&&wheel.landedFor===t.id+":"+t.prizeIndex));
    if(t.kind==="spin"&&t.wheel){buildWheel(t.wheel);if(started){if(wasHidden)void wheelNode.getBoundingClientRect();spinTo(t,firstRender&&t.phase!=="waiting");}else if(wheel.landedFor)resetWheel();}
    const me=state.me,seat=t.teams.flat().find(s=>s.me);
    show("ready",t.phase==="open"&&seat&&!seat.ready);
    show("leave",t.phase==="open");
    by("ready").disabled=by("leave").disabled=busy;
    const active=["waiting","playing","complete","error"].includes(t.phase);
    show("matchBox",active);
    // in a one-server bracket everyone joins the same server right away (spectators watch until their match)
    const address=cur?.address||t.server?.address,connectable=t.phase==="playing"&&validAddress(address)&&!spinning;
    show("connection",connectable);
    if(connectable){
      set("ip","connect "+address);
      if(state.mode==="mock"){by("connect").href="#";set("connect","Connect (demo)");}
      else{by("connect").href="steam://connect/"+address;set("connect","Connect with Steam");}
    }else set("copyFeedback","");
    show("resultBox",t.phase==="complete"&&Boolean(t.result));
    if(t.phase==="complete"&&t.result){
      const won=t.result.won;
      by("resultBox").className="result "+(won?"win":"loss");
      set("resultBox",(won?"You won! +"+money(t.result.each):"Winner: "+t.result.winners.join(", ")+".")+(t.result.score?" Score "+t.result.score:""));
    }
    show("dismiss",["complete","error"].includes(t.phase));
    show("cancel",Boolean(t.canCancel));
    by("dismiss").disabled=by("cancel").disabled=busy;
    show("sim",state.mode==="mock"&&cur?.state==="live"&&!spinning);
    by("sim").querySelectorAll("button").forEach(b=>{
      b.disabled=busy;
      const side=cur?.teams?.[Number(b.dataset.team)];
      b.textContent=(side?side.map(p=>p.label).join(" + "):"Side")+" wins";
    });
  }
  const MATCH_STATE={queued:"In queue",waiting:"Waiting",starting:"Starting",live:"Live",done:"Finished"};
  function renderBracket(t){
    const list=t.matches||[];
    show("bracket",t.bracket&&list.length>0);
    if(!t.bracket)return;
    const rows=list.map(m=>{
      const li=el("li",undefined,"bm"+(m.mine?" mine":"")+" "+m.state);
      li.append(el("span",m.label,"bm-label"));
      const vs=el("span",undefined,"bm-vs");
      m.teams.forEach((side,i)=>{
        if(i)vs.append(el("span","vs","bm-x"));
        vs.append(el("span",side.map(p=>p.label).join(" + "),"bm-side"+(m.winnerTeam===i?" won":"")+(side.some(p=>p.me)?" me":"")));
      });
      li.append(vs,el("span",(m.state==="queued"&&m.queuePos?"Queue "+m.queuePos:MATCH_STATE[m.state])+(m.score?" · "+m.score:""),"bm-state"));
      return li;
    });
    if(!list.some(m=>m.label==="Final")){
      const li=el("li",undefined,"bm pending");li.append(el("span","Final","bm-label"),el("span","Semifinal winners","bm-vs muted"),el("span","Waiting","bm-state"));rows.push(li);
    }
    by("bracket").replaceChildren(...rows);
  }
  function validAddress(a){
    return typeof a==="string"&&/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?|\[[a-fA-F0-9:]+\]):\d{1,5}$/.test(a);
  }

  /* ---------- render ---------- */
  let firstRender=true;
  function render(){
    if(!state){set("error",pollError);show("error",Boolean(pollError));return;}
    const me=state.me;
    show("mode",state.mode==="mock");
    show("faceitBox",Boolean(me&&state.faceit&&me.faceitStatus));
    if(me&&state.faceit)set("faceitValue",me.faceit?"Level "+me.faceit.level:"Not linked");
    show("balanceBox",Boolean(me));show("meChip",Boolean(me));show("logout",Boolean(me));show("loginTop",!me);
    if(me){set("balance",money(me.balance));set("meName",me.name||"Player");by("meAvatar").replaceWith(Object.assign(avatarNode(me.name||"S",me.avatar),{id:"meAvatar"}));}
    const t=state.table;
    show("home",!t);show("tableView",Boolean(t));
    if(t)renderTable(t);else{if(wheel.landedFor)resetWheel();renderPlay();renderLists();if(!me)renderDemo();if(by("createDialog").open)renderCreate();}
    firstRender=false;
    const err=actionError||pollError;show("error",Boolean(err));if(err)set("error",err);
  }
  // The server answers "304 Not Modified" while nothing has changed.
  let etag="",failures=0;
  async function read(){
    if(refreshing)return;refreshing=true;
    try{
      const r=await fetch("/api/state",{credentials:"same-origin",cache:"no-store",headers:etag?{"If-None-Match":etag}:{}});
      if(r.status===304){pollError="";failures=0;return;}
      if(!r.ok)throw new Error();
      const data=await r.json();if(!data||!Array.isArray(data.tables))throw new Error();
      state=data;pollError="";failures=0;etag=r.headers.get("ETag")||"";
    }catch{failures++;pollError=state?"Connection interrupted. Retrying…":"Cannot reach the server. Retrying…";}
    finally{refreshing=false;render();}
  }
  async function act(route,payload){
    if(busy)return;busy=true;actionError="";render();
    try{
      const options={method:"POST",credentials:"same-origin",headers:{"X-Spin-Action":"1"}};
      if(payload!==undefined){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(payload);}
      const r=await fetch("/api/"+route,options);
      if(!r.ok){
        const data=await r.json().catch(()=>null);
        if(r.status===401)throw new Error("Please sign in with Steam again.");
        throw new Error(typeof data?.error==="string"&&data.error.length<200?data.error:"That did not work. Try again.");
      }
      if(["tables","join","play"].includes(route))window.scrollTo({top:0,behavior:"smooth"});
    }catch(e){actionError=e.message;}
    finally{busy=false;await read();}
  }

  const dialog=by("createDialog");
  const openDialog=()=>{if(!state)return;set("createError","");show("createError",false);renderCreate();dialog.showModal();};
  by("openCreate").addEventListener("click",openDialog);
  by("qPlay").addEventListener("click",()=>act("play",{kind:pick.kind,format:pick.format,stake:pick.stake}));
  dialog.addEventListener("click",e=>{if(e.target===dialog)dialog.close();});
  by("createBtn").addEventListener("click",async()=>{
    const stake=pick.stake;
    const range=pickedLevels();
    await act("tables",{kind:pick.kind,format:pick.format,stake,minLevel:range?.min,maxLevel:range?.max,region:pick.region||undefined});
    if(state?.table)dialog.close();
    else if(actionError){set("createError",actionError);show("createError",true);}
  });
  by("ready").addEventListener("click",()=>act("ready"));
  by("leave").addEventListener("click",()=>act("leave"));
  by("back").addEventListener("click",()=>{const t=state?.table;if(!t)return;if(t.phase==="open")act("leave");else if(["complete","error"].includes(t.phase))act("dismiss");else actionError="The match is in progress. You can return to the tables when it ends.",render();});
  by("dismiss").addEventListener("click",()=>act("dismiss"));
  by("cancel").addEventListener("click",()=>{if(confirm("Cancel the match? The server stops and everyone gets their entry back."))act("cancel");});
  by("logout").addEventListener("click",()=>act("logout"));
  by("sim").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>act("mock-result",{team:Number(b.dataset.team)})));
  by("connect").addEventListener("click",e=>{if(state?.mode!=="mock")return;e.preventDefault();set("copyFeedback","Simulation: Steam was not opened.");});
  by("copy").addEventListener("click",async()=>{
    const a=state?.table?.current?.address||state?.table?.server?.address;if(!validAddress(a))return;
    try{await navigator.clipboard.writeText("connect "+a);set("copyFeedback","Copied: connect "+a+". Open the console (~) in CS2 and paste it.");}catch{set("copyFeedback","Could not copy. Select the text and copy it yourself.");}
  });
  // The two agents beside the controls.
  for(const [box,file] of [["duelCt","/hero-ct.webp?v=5"],["duelT","/hero-t.webp?v=5"]]){
    const img=new Image();img.alt="";img.className="fighter";
    img.onload=()=>by(box).replaceChildren(img);
    img.src=file;
  }
  // theme.js picked the theme before the page was drawn; this only switches it.
  const root=document.documentElement;
  function showTheme(){
    const dark=root.dataset.theme==="dark";
    set("theme",dark?"Light":"Dark");by("theme").setAttribute("aria-label",dark?"Switch to light theme":"Switch to dark theme");
    document.querySelector('meta[name="theme-color"]').content=dark?"#0e0e0f":"#ffffff";
  }
  by("theme").addEventListener("click",()=>{
    root.dataset.theme=root.dataset.theme==="dark"?"light":"dark";
    try{localStorage.setItem("theme",root.dataset.theme);}catch{}
    showTheme();
  });
  showTheme();
  // Hidden tabs do not poll. A seated player is refreshed every 2s, the list every
  // 4s, with jitter so browsers do not arrive together, and backing off on errors.
  async function poll(){
    if(!document.hidden)await read();
    const wait=Math.min(30000,(state?.table?2000:4000)*2**Math.min(failures,4));
    setTimeout(poll,wait*(0.85+Math.random()*0.3));
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)read();});
  read().then(()=>setTimeout(poll,2000));
})();
