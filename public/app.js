"use strict";
(() => {
  const by = id => document.getElementById(id);
  const loginState = new URLSearchParams(location.search).get("login");
  const STAKES = [5,10,25,50,100];
  // The three modes: SpinCounter (a 1v1 bracket on its own map), 1v1 (always aim_map) and 5v5 (the creator picks the map).
  const MODES = [["spin","1v1","SpinCounter"],["classic","1v1","1v1"],["classic","5v5","5v5"]];
  // Open matches: every mode first, then one filter per mode.
  const LOBBY_TABS = [["all","All"],["spin","SpinCounter"],["1v1","1v1"],["5v5","5v5"]];
  const MODE_TAB = ["spin","1v1","5v5"];
  const inTab = (t,tab) => tab==="all"||(tab==="spin"?t.kind==="spin":t.kind==="classic"&&t.format===tab);
  // Map photos shipped with the site, by map name. Other maps get a plain plate.
  const PHOTO = {"Dust II":"dust2","Mirage":"mirage","Inferno":"inferno","Nuke":"nuke","Ancient":"ancient"};
  const PHASE_TEXT = {open:"Waiting for players",waiting:"In queue, waiting for a server",provisioning:"Preparing the server…",playing:"Match in progress",complete:"Match finished",error:"Match stopped"};
  let state = null, busy = false, pollError = "", refreshing = false, kindFilter = "all";
  let actionError = loginState==="denied" ? "This account does not have access." : loginState==="failed" ? "Sign-in failed. Try again." : "";
  const pick = {kind:"spin", format:"1v1", stake:10, levels:"", region:"", color:"", map:""};
  // FACEIT level limits offered in the create popup: "min-max", "" = anyone.
  const LEVELS = [["","Anyone"],["1-3","1–3"],["4-7","4–7"],["6-10","6–10"],["8-10","8–10"]];

  const set = (id,text) => { by(id).textContent = text; };
  const show = (id,visible) => { by(id).hidden = !visible; };
  function el(tag,content,className){
    const n=document.createElement(tag);
    if(className)n.className=className;
    if(content!==undefined&&content!==null)n.textContent=String(content);
    return n;
  }
  // Test points read "10 pts"; with a wallet switched on, money reads in dollars.
  const money = n => { const v=(Math.round(n*100)/100).toLocaleString("en-US"); return state?.wallet?"$"+v:v+" pts"; };
  const levelText = l => "FACEIT "+(l.min===l.max?l.min:l.min+"–"+l.max);
  const regionName = code => state.regionNames?.[code]||code.toUpperCase();
  // Can this viewer sit at a table with this level limit?
  const levelOk = t => !t.levels||Boolean(state.me?.faceit&&state.me.faceit.level>=t.levels.min&&state.me.faceit.level<=t.levels.max);
  const lvlTag = level => el("span",level,"lvl"+(level>=8?" high":level>=4?" mid":""));
  const modeName = (kind,format) => kind==="spin"?"SpinCounter"+(format==="1v1"?"":" "+state.formats[format].label):state.formats[format]?.label||format;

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

  /* ---------- table colours ---------- */
  // The colour list comes from the server (prize-colors.mjs); the shades live in the stylesheet.
  const colorLabel=key=>state.colors.find(c=>c.key===key)?.label||key;
  // A swatch with its name, so a colour never has to be told apart by eye alone.
  function prizeTag(key,big){
    const n=el("span",undefined,"prize-tag"+(big?" big":""));
    n.dataset.color=key;n.append(el("i"),el("span",colorLabel(key)));
    return n;
  }
  function setTag(id,key,big){
    const box=by(id);
    if(box.dataset.color===key&&box.firstChild)return;
    box.dataset.color=key;box.replaceChildren(prizeTag(key,big));
  }
  let legendKey="";
  function renderLegend(){
    const key=JSON.stringify(state.colors);if(key===legendKey)return;legendKey=key;
    by("colorLegend").replaceChildren(...state.colors.map(c=>{
      const li=el("li");li.append(prizeTag(c.key),el("span",c.times+"× the entry ("+money(c.times*10)+" on a "+money(10)+" entry)"));
      return li;
    }));
  }

  /* ---------- game setup: mode cards, entry chips and the Play button ---------- */
  const isBracket = (kind,format) => (state.kinds[kind].bracket||[]).includes(format);
  const seatCount = (kind,format) => isBracket(kind,format)?4:state.formats[format].size*2;
  const isFive = () => pick.kind==="classic"&&pick.format==="5v5";
  const modeIndex = () => MODES.findIndex(([k,f])=>k===pick.kind&&f===pick.format);
  const modeOn = i => Boolean(MODES[i]&&state.kinds[MODES[i][0]]?.formats.includes(MODES[i][1]));
  const fiveMaps = () => (state.maps?.["5v5"]||[]).map(m=>m.name);
  const playName = (kind,format) => kind==="classic"&&format==="1v1"?"Find opponent":"Play";
  let mapsKey="";
  function renderPlay(){
    if(!modeOn(modeIndex()))[pick.kind,pick.format]=MODES[MODES.findIndex((m,i)=>modeOn(i))];
    const mi=modeIndex();
    // the mode cards here and the mode links in the menu
    for(const b of document.querySelectorAll("[data-mode],[data-side-mode]")){
      const i=Number(b.dataset.mode??b.dataset.sideMode);
      b.hidden=!modeOn(i);b.setAttribute("aria-pressed",String(i===mi));
    }
    for(const b of document.querySelectorAll("[data-pts]"))b.setAttribute("aria-pressed",String(Number(b.dataset.pts)===pick.stake));
    // only 5v5 has a map to choose: the host's map for a new match
    show("mapPick",isFive());
    if(isFive()){
      const names=fiveMaps(),box=by("mapPick");
      if(!names.includes(pick.map))pick.map=names[0]||"";
      if(mapsKey!==names.join("|")){
        mapsKey=names.join("|");box.style.setProperty("--maps",String(Math.max(names.length,1)));
        box.querySelectorAll("button").forEach(b=>b.remove());
        for(const n of names){
          const b=el("button",n);b.type="button";b.dataset.map=n;
          if(PHOTO[n])b.style.setProperty("--photo","url(/assets/maps/"+PHOTO[n]+".jpg)");
          box.append(b);
        }
      }
      for(const b of box.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.map===pick.map));
    }
    const name=playName(pick.kind,pick.format);
    by("qPlay").closest(".layout").dataset.kind=String(mi);
    set("qPlayName",name);set("qPlayPts",money(pick.stake));
    by("qPlay").setAttribute("aria-label",name+" for "+money(pick.stake));
  }

  /* ---------- review: what you put in and what you can win, before you sit down ---------- */
  const reviewBox=by("review");
  let review=null;
  // The prize from the server's own numbers: a SpinCounter colour pays its multiple, 1v1 the pot, 5v5 an equal share.
  function prizeOf(kind,format,stake,color){
    if(kind==="spin"){const c=state.colors.find(x=>x.key===color);return {label:"Prize",color,amount:c?stake*c.times:null};}
    const size=state.formats[format].size;
    return size>1?{label:"Prize per winner",amount:stake*2}:{label:"Winner takes",amount:stake*2};
  }
  // Quick play joins the fullest open match. A level limit, a region, an operator colour or
  // (in 5v5) a map that differs from the open match's opens a new match instead.
  function playPlan(){
    const me=state.me,spin=pick.kind==="spin",five=isFive();
    const found=state.lobby.quick[pick.kind+"|"+pick.format+"|"+pick.stake];
    const custom=Boolean(pickedLevels()||pick.region||(spin&&me?.host&&pick.color));
    const join=Boolean(found&&!custom&&(!five||found.map===pick.map));
    return {found:join?found:null,quick:five?join:!custom,
     color:spin?((me?.host&&pick.color)||(join?found.color:state.nextColor)):null,
     map:five?(join?found.map:pick.map):pick.kind==="classic"?(state.maps?.[pick.format]?.[0]?.name||null):null};
  }
  function renderReview(){
    if(!review||!state)return;
    const me=state.me,t=review.table&&((state.tables||[]).find(x=>x.id===review.table.id)||review.table);
    const kind=t?t.kind:pick.kind,format=t?t.format:pick.format,stake=t?t.stake:pick.stake;
    const plan=t?null:playPlan(),color=t?t.color:plan.color,map=t?t.map:plan.map;
    set("rvTitle",t?cardTitle(t)+(t.no?" #"+t.no:""):modeName(kind,format));
    const seats=seatCount(kind,format);
    if(t)set("rvSub",t.taken+" of "+t.total+" seats taken. The match starts when every seat is taken and everyone is ready.");
    else if(plan.found)set("rvSub",plan.found.taken+(plan.found.taken===1?" player is":" players are")+" waiting. You join their match; "+(plan.found.total-plan.found.taken-1||"no")+" more needed after you.");
    else set("rvSub","Opens a new match. It starts when all "+seats+" players are in and ready.");
    set("rvEntry",money(stake));set("rvLoss",money(stake));
    const prize=prizeOf(kind,format,stake,color);
    set("rvPrizeLabel",prize.label);
    const pd=by("rvPrize");pd.replaceChildren();
    if(prize.color)pd.append(prizeTag(prize.color));
    pd.append(prize.amount===null?"—":money(prize.amount));
    show("rvMapRow",Boolean(map));set("rvMap",map||"");
    set("rvSeats",t?t.taken+" of "+t.total:isBracket(kind,format)?"4 · 2 semifinals and a final":seats+" · "+state.formats[format].size+" per team");
    // level, region and the operator's colour only matter to a match you open
    const spin=kind==="spin";
    show("levelField",!t&&Boolean(me&&state.faceit));show("regionField",!t&&Boolean(me)&&state.regions.length>1);show("colorField",!t&&spin&&Boolean(me?.host));
    if(!t&&me){
      choices("levelPick",LEVELS,pick.levels,v=>{pick.levels=v;});
      if(pick.region&&!state.regions.includes(pick.region))pick.region="";
      choices("regionPick",[["","Any region"],...state.regions.map(code=>[code,regionName(code)])],pick.region,v=>{pick.region=v;});
      if(spin&&me?.host)choices("colorPick",[["","Scheduled: "+colorLabel(state.nextColor)],...state.colors.map(c=>[c.key,c.label])],pick.color,v=>{pick.color=v;});
    }
    show("rvGo",Boolean(me));show("rvLogin",!me);
    if(!me)return;
    const range=t?t.levels:pickedLevels(),outside=Boolean(range&&!levelOk({levels:range}));
    const poor=me.balance<stake,full=Boolean(t&&t.taken>=t.total);
    by("rvGo").disabled=busy||Boolean(state.table)||poor||outside||full;
    set("rvGo",state.table?"Finish your current match first":poor?"Not enough balance":full?"This match is full":outside?(me.faceit?"Your FACEIT level is "+me.faceit.level:"No FACEIT profile found"):(t?"Join":playName(kind,format))+" · "+money(stake));
  }
  function openReview(r){
    if(!state)return;
    review=r;set("rvError","");show("rvError",false);
    renderReview();
    if(!reviewBox.open)reviewBox.showModal();
  }
  reviewBox.addEventListener("close",()=>{review=null;});
  reviewBox.addEventListener("click",e=>{if(e.target===reviewBox)reviewBox.close();});
  by("rvGo").addEventListener("click",async()=>{
    if(!review||!state)return;
    const t=review.table;
    if(t)await act("join",{tableId:t.id});
    else{
      const plan=playPlan(),range=pickedLevels();
      if(plan.quick)await act("play",{kind:pick.kind,format:pick.format,stake:pick.stake});
      else await act("tables",{kind:pick.kind,format:pick.format,stake:pick.stake,map:isFive()&&pick.map?pick.map:undefined,minLevel:range?.min,maxLevel:range?.max,region:pick.region||undefined,color:pick.kind==="spin"&&state.me?.host&&pick.color?pick.color:undefined});
    }
    if(state?.table){if(reviewBox.open)reviewBox.close();}
    else if(actionError){set("rvError",actionError);show("rvError",true);}
  });

  /* ---------- recent results ---------- */
  function ago(at){
    const s=Math.max(0,(Date.now()-at)/1000);
    return s<60?"just now":s<3600?Math.floor(s/60)+" min ago":s<86400?Math.floor(s/3600)+" h ago":Math.floor(s/86400)+" d ago";
  }
  let feedKey="";
  function renderFeed(){
    const list=state.recent||[];
    show("recentSec",list.length>0);
    // redrawn once a minute at most, so "4 min ago" stays right without rebuilding every poll
    const key=JSON.stringify(list)+Math.floor(Date.now()/60000);
    if(key===feedKey)return;feedKey=key;
    by("feed").replaceChildren(...list.map((r,i)=>{
      const li=el("li",undefined,"win-card"+(i===0?" newest":""));
      const who=r.winners[0]||{name:"Player"};
      const faces=el("span",undefined,"faces");
      for(const w of r.winners.slice(0,2))faces.append(avatarNode(w.name,w.avatar));
      const body=el("div",undefined,"win-body");
      body.append(el("strong",r.winners.map(w=>w.name).join(" & "),"win-name"));
      const meta=el("span",undefined,"win-meta");
      meta.append(el("span",modeName(r.kind,r.format),"chip"),el("span",ago(r.at),"win-time"+(Date.now()-r.at<600000?" fresh":"")));
      body.append(meta);
      const amount=el("div",undefined,"win-amt");
      // a SpinCounter win shows its colour, never the amount
      if(r.kind==="spin"){amount.append(el("small","Won the")); if(r.color)amount.append(prizeTag(r.color,true));else amount.append(el("b","prize"));}
      else amount.append(el("b","+"+money(r.each)),el("small",money(r.stake)+" entry"+(r.winners.length>1?", each":"")));
      li.append(faces,body,amount);
      return li;
    }));
  }

  /* ---------- profile and matches ---------- */
  const routeName=()=>({"#/leaderboard":"leaderboard","#/matches":"matches","#/profile":"profile"})[location.hash]||"play";
  // A table has its own link, #/table/<id>, so it can be shared and the back button means "back to tables".
  const hashTable=()=>location.hash.match(/^#\/table\/([\w-]{8,64})$/)?.[1]||null;
  let seatedIn=null;
  function syncTableHash(t,route){
    if(route!=="play"||busy)return;
    const h=hashTable();
    if(t){
      // a new seat during this visit adds a history step; a reload or a shared link only rewrites the address
      if(h!==t.id)history[seatedIn===null&&!firstRender&&!h?"pushState":"replaceState"](null,"","#/table/"+t.id);
      seatedIn=t.id;
    }else{
      if(seatedIn&&h===seatedIn)history.replaceState(null,"","#/");
      seatedIn=null;
    }
  }
  let invite={id:null,at:0,data:undefined,loading:false};
  async function loadInvite(id){
    if(invite.loading||(invite.id===id&&Date.now()-invite.at<4000))return;
    invite={id,at:Date.now(),data:invite.id===id?invite.data:undefined,loading:true};
    try{const r=await fetch("/api/table/"+encodeURIComponent(id),{credentials:"same-origin",cache:"no-store"});invite.data=r.ok?(await r.json()).table:null;}
    catch{invite.data=invite.data??null;}
    finally{invite.loading=false;render();}
  }
  function renderInvite(t){
    const id=!t&&hashTable();
    show("invite",Boolean(id));
    if(!id)return;
    loadInvite(id);
    const box=by("inviteRows");
    if(invite.id!==id||invite.data===undefined){box.replaceChildren(el("li","Loading the match…","empty"));return;}
    if(!invite.data){
      const li=el("li",undefined,"empty");li.append(el("span","This match has started or no longer exists. "));
      const go=el("a","See open matches","link");go.href="#/";li.append(go);
      box.replaceChildren(li);return;
    }
    box.replaceChildren(tableRow(invite.data));
  }
  let profile=null,profileAt=0,profileLoading=false;
  async function loadProfile(force){
    if(!state?.me||profileLoading||(!force&&Date.now()-profileAt<20000))return;
    // stamped before the request, so a failure waits 20 s like a success instead of retrying at once
    profileLoading=true;profileAt=Date.now();
    try{const r=await fetch("/api/profile",{credentials:"same-origin",cache:"no-store"});if(r.ok)profile=await r.json();}
    catch{}finally{profileLoading=false;render();}
  }
  /* ---------- leaderboard ---------- */
  // Fetched when the page is open, at most every 30 s per period and mode; anyone can see it.
  const lb={period:"week",mode:"all"},lbData={},lbAt={};let lbLoading=false,lbKey="";
  async function loadLeaderboard(){
    const key=lb.period+"|"+lb.mode;
    if(lbLoading||Date.now()-(lbAt[key]||0)<30000)return;
    lbLoading=true;lbAt[key]=Date.now();
    try{const r=await fetch("/api/leaderboard?period="+lb.period+"&mode="+lb.mode,{credentials:"same-origin",cache:"no-store"});if(r.ok)lbData[key]=await r.json();}
    catch{}finally{lbLoading=false;render();}
  }
  function lbName(x){
    const who=el("span",undefined,"lb-who");
    who.append(avatarNode(x.name,x.avatar),el("b",x.name+(x.me?" (you)":"")));
    return who;
  }
  function renderLeaderboard(){
    choices("lbPeriod",[["week","This week"],["all","All time"]],lb.period,v=>{lb.period=v;});
    choices("lbMode",[["all","All"],["spin","SpinCounter"],["1v1","1v1"],["5v5","5v5"]],lb.mode,v=>{lb.mode=v;});
    const data=lbData[lb.period+"|"+lb.mode],key=JSON.stringify([lb,data]);
    if(key===lbKey)return;lbKey=key;
    set("lbNote",(lb.period==="week"?"The last 7 days":"All time")+" · ranked by points won in finished matches");
    if(!data){by("lbPodium").replaceChildren();by("lbList").replaceChildren(el("li","Loading…","empty"));return;}
    const rows=data.rows;
    by("lbPodium").replaceChildren(...rows.slice(0,3).map(x=>{
      const li=el("li",undefined,"podium-card r"+x.rank+(x.me?" me":""));
      li.append(el("span","#"+x.rank,"podium-rank"),lbName(x),el("strong",signed(x.net),"lb-net"+(x.net>0?" pos":x.net<0?" neg":"")),el("small",x.wins+" wins · "+x.played+" matches"));
      return li;
    }));
    const rest=rows.slice(3);
    by("lbList").replaceChildren(...(!rows.length?[el("li",lb.period==="week"?"No finished matches this week yet.":"No finished matches yet.","empty")]:rest.length?[(()=>{const head=el("li",undefined,"lb-row lb-headrow");head.append(el("span","#"),el("span","Player"),el("span","Matches"),el("span","Wins"),el("span","Win rate"),el("span","Points"));return head;})(),...rest.map(x=>{
      const li=el("li",undefined,"lb-row"+(x.me?" me":""));
      li.append(el("span",x.rank,"lb-rank"),lbName(x),el("span",x.played),el("span",x.wins),el("span",Math.round(100*x.wins/x.played)+"%"),el("span",signed(x.net),"lb-net"+(x.net>0?" pos":x.net<0?" neg":"")));
      return li;
    })]:[]));
    show("lbList",rows.length===0||rest.length>0);
  }
  const signed=n=>(n>0?"+":n<0?"−":"")+money(Math.abs(n));
  const when=at=>new Date(at).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
  function historyRow(m){
    const li=el("li",undefined,"hist");
    li.append(el("span",m.won?"Won":"Lost","badge "+(m.won?"ok":"")));
    const mid=el("div",undefined,"hist-mid");
    mid.append(el("strong",modeName(m.kind,m.format)),el("small",[when(m.at),m.score&&"Score "+m.score].filter(Boolean).join(", ")));
    li.append(mid,el("span",money(m.stake)+" entry","hist-entry"),el("b",signed(m.delta),"delta "+(m.delta>0?"pos":m.delta<0?"neg":"")));
    return li;
  }
  function historyList(id,matches,emptyText){
    const box=by(id);
    if(!matches.length){
      const li=el("li",undefined,"empty");li.append(el("span",emptyText+" "));
      const go=el("a","Find a match","link");go.href="#/";li.append(go);
      box.replaceChildren(li);return;
    }
    box.replaceChildren(...matches.map(historyRow));
  }
  function renderAccount(route){
    const me=state.me;
    if(route==="matches"){
      const list=profile?.matches||[];
      set("matchesSummary",profile?profile.stats.played+(profile.stats.played===1?" match, ":" matches, ")+profile.stats.wins+" won":"Loading…");
      if(profile)historyList("historyList",list,"No finished matches yet.");
      return;
    }
    by("pfAvatar").replaceWith(Object.assign(avatarNode(me.name||"Player",me.avatar),{id:"pfAvatar",className:"avatar xl"}));
    set("pfName",me.name||"Player");
    show("pfLevel",Boolean(me.faceit));if(me.faceit)set("pfLevel","FACEIT level "+me.faceit.level);
    by("pfSteam").href="https://steamcommunity.com/profiles/"+me.id;
    set("pfBalance",money(me.balance));
    const st=profile?.stats;
    set("pfPlayed",st?st.played:"—");
    set("pfWins",st?st.wins+(st.played?" ("+Math.round(st.wins/st.played*100)+"%)":""):"—");
    set("pfNet",st?signed(st.net):"—");
    by("pfNet").className=st&&st.net>0?"pos":st&&st.net<0?"neg":"";
    if(profile)historyList("pfHistory",profile.matches.slice(0,5),"No finished matches yet.");
  }

  /* ---------- open matches: cards ---------- */
  const cardTitle = t => t.kind==="spin"?modeName(t.kind,t.format):state.formats[t.format].label+(t.map?" · "+t.map:"");
  function joinButton(t){
    const b=el("button","Join");b.type="button";
    if(state.me){
      const poor=state.me.balance<t.stake,outside=!levelOk(t);
      b.disabled=busy||Boolean(state.table)||t.taken>=t.total||poor||outside;
      if(poor)b.textContent="Low balance";
      else if(outside)b.textContent="Level "+(t.levels.min===t.levels.max?t.levels.min:t.levels.min+"–"+t.levels.max);
    }
    b.setAttribute("aria-label",b.textContent+": "+cardTitle(t)+", "+money(t.stake));
    // signed out too: the review then offers Steam sign-in
    b.addEventListener("click",()=>openReview({table:t}));
    return b;
  }
  // The picture on top of a match card: the map photo; for SpinCounter the mark and its colour; for 1v1 the two players' initials.
  function ticketArt(t){
    const spin=t.kind==="spin",photo=!spin&&PHOTO[t.map],duel=!spin&&!photo&&t.format==="1v1";
    const art=el("div",undefined,"art "+(spin?"spin":duel?"duel":"map"));
    art.setAttribute("aria-hidden","true");
    if(photo)art.style.backgroundImage="url(/assets/maps/"+photo+".jpg)";
    if(t.no)art.append(el("b","#"+t.no));
    if(spin){art.append(el("i",undefined,"mark"));if(t.color)art.append(prizeTag(t.color));}
    else if(duel){
      const seated=(t.teams||[]).map(team=>team[0]?.label||"");
      const initials=n=>String(n).trim().split(/[\s._-]+/).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase()||"?";
      const [a,b]=seated.length===2?seated.map(initials):["1","1"];
      art.append(el("span",a),el("span",b));
    }
    return art;
  }
  function tableRow(t){
    const li=el("li",undefined,"mcard"+(t.mine?" mine":""));
    if(t.kind==="spin"&&t.color){li.dataset.color=t.color;li.title=colorLabel(t.color)+" match";}
    const body=el("div",undefined,"cardbody"),line=el("div",undefined,"line");
    line.append(el("h3",cardTitle(t)),el("span",money(t.stake),"price"));
    const progress=el("div",undefined,"progress"),bar=el("div"),fill=el("i");
    fill.style.width=Math.round(100*t.taken/t.total)+"%";bar.append(fill);
    progress.append(t.taken+"/"+t.total+" seats",bar);
    body.append(line,progress,joinButton(t));
    li.append(ticketArt(t),body);
    return li;
  }
  const searchTerm = () => by("search").value.toLowerCase().trim();
  const matchesSearch = (t,term) => !term||["#"+t.no,cardTitle(t),money(t.stake),t.kind==="spin"&&t.color?colorLabel(t.color):""].join(" ").toLowerCase().includes(term);
  let rowsKey="",filtersBuilt=false;
  function renderLists(){
    const all=state.tables||[],term=searchTerm();
    const box=by("kindFilter");
    if(!filtersBuilt){filtersBuilt=true;box.replaceChildren(...LOBBY_TABS.map(([v,label])=>{const b=el("button",label);b.type="button";b.dataset.filter=v;return b;}));}
    for(const b of box.children)b.setAttribute("aria-pressed",String(b.dataset.filter===kindFilter));
    const total=state.lobby.tables;
    set("tablesCount",total);show("tablesCount",total>0);
    // closest to starting first
    const list=all.filter(t=>inTab(t,kindFilter)&&matchesSearch(t,term)).sort((a,b)=>(a.total-a.taken)-(b.total-b.taken));
    const key=JSON.stringify([kindFilter,term,list,all.length,total,state.me&&[state.me.balance,state.me.faceit?.level],Boolean(state.table),busy]);
    if(key===rowsKey)return;rowsKey=key;
    if(list.length){by("rows").replaceChildren(...list.map(tableRow));}
    else{
      const li=el("li",undefined,"noresults");
      if(term||kindFilter!=="all"){
        li.append(term?"No matches found for “"+by("search").value.trim()+"”.":"No "+LOBBY_TABS.find(([v])=>v===kindFilter)[1]+" matches are open right now.");
        const clear=el("button","Clear filters");clear.type="button";clear.dataset.action="reset";li.append(clear);
      }else li.append("No one is waiting right now. Press Play to open a match.");
      by("rows").replaceChildren(li);
    }
    if(total>all.length)by("rows").append(el("li","Showing the "+all.length+" matches closest to starting. Play above searches all "+total+".","noresults"));
  }
  function pickedLevels(){
    if(!state.faceit||!pick.levels)return null;
    const [min,max]=pick.levels.split("-").map(Number);return {min,max};
  }

  /* ---------- table view ---------- */
  function rosterSeat(s,t){
    if(!s){
      if(!t?.canAddBot)return el("div","Open seat","rseat open");
      const add=el("button","+ Add bot","rseat open add-bot");add.type="button";add.disabled=busy;
      add.addEventListener("click",()=>act("add-bot"));return add;
    }
    const n=el("div",undefined,"rseat"+(s.me?" me":"")+(s.bot?" bot":""));
    if(s.bot&&t?.canRemoveBot){
      const x=el("button","×","bot-remove");x.type="button";x.disabled=busy;x.setAttribute("aria-label","Remove "+s.label);
      x.addEventListener("click",()=>act("remove-bot",{botId:s.bot}));
      n.append(avatarNode(s.label,null),el("strong",s.label,"rname"),x);return n;
    }
    n.append(avatarNode(s.label,s.avatar));
    const name=el("strong",s.label,"rname");if(s.me)name.append(el("span","YOU","you"));
    if(s.level)n.append(lvlTag(s.level));
    n.append(name,el("span",s.ready?"Ready":"Waiting","rstate"+(s.ready?" ready":"")));
    return n;
  }
  function renderTable(t){
    const fmt=state.formats[t.format].label;
    set("tvLabel",modeName(t.kind,t.format));
    show("shareTable",t.phase==="open");if(t.phase!=="open")set("shareFeedback","");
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
    // the waiting panel and the result card say it themselves
    if(t.phase==="open"||t.phase==="complete")status="";
    set("rosterTitleA",t.bracket?"Semifinal A":"Team A");set("rosterTitleB",t.bracket?"Semifinal B":"Team B");
    renderBracket(t);
    set("tvStatus",status);by("tvStatus").classList.toggle("bad",t.phase==="error");
    for(const side of [0,1])by(side?"rosterB":"rosterA").replaceChildren(...Array.from({length:t.size},(_,i)=>rosterSeat(t.teams[side][i],t)));
    if(t.kind==="spin"){
      set("potLabel","Prize");setTag("potValue",t.color,true);by("potCard").dataset.color=t.color;
      set("potNote","Fixed when the match opened. The winner of the final takes it.");
    }else{set("potLabel","Pot");by("potValue").dataset.color="";set("potValue",money(t.pot));delete by("potCard").dataset.color;set("potNote","Split by the winning team");}
    const seat=t.teams.flat().find(s=>s.me),seated=t.teams.flat(),readyN=seated.filter(s=>s.ready).length;
    show("waitPanel",t.phase==="open");
    if(t.phase==="open"){
      const missing=t.total-t.taken;
      set("waitTitle",missing?"Waiting for players":"Waiting for everyone to be ready");
      set("readyCount",(missing?t.taken+" of "+t.total+" seats taken. "+missing+(missing===1?" more player":" more players")+" needed. ":"")+readyN+" of "+t.total+" ready.");
    }
    show("ready",t.phase==="open"&&seat&&!seat.ready);
    show("leave",t.phase==="open");
    // where the match is, for the step bar and the badge
    const step=t.phase==="open"?"lobby":["complete","error"].includes(t.phase)?"result":"match";
    const order=["lobby","match","result"];
    for(const li of by("steps").children){
      const s=li.dataset.step;
      li.classList.toggle("current",s===step);li.classList.toggle("done",order.indexOf(s)<order.indexOf(step)||(step==="result"&&s==="result"&&t.phase==="complete"));
    }
    const badge={open:["Waiting",""],waiting:["In queue",""],playing:["Live","live"],complete:["Finished","ok"],error:["Stopped","bad"]}[t.phase]||["",""];
    // while seats fill, the step bar and the panel heading already say "waiting"
    set("tvBadge",badge[0]);by("tvBadge").className="badge "+badge[1];show("tvBadge",t.phase!=="open");
    by("ready").disabled=by("leave").disabled=busy;
    const active=["waiting","playing","complete","error"].includes(t.phase);
    show("matchBox",active);
    // in a one-server bracket everyone joins the same server right away (spectators watch until their match)
    const address=cur?.address||t.server?.address,connectable=t.phase==="playing"&&validAddress(address);
    show("connection",connectable);
    if(connectable){
      set("ip","connect "+address);
      if(state.mode==="mock"){by("connect").href="#";set("connect","Connect (demo)");}
      else{by("connect").href="steam://connect/"+address;set("connect","Connect with Steam");}
    }else set("copyFeedback","");
    show("resultBox",t.phase==="complete"&&Boolean(t.result));
    if(t.phase==="complete"&&t.result){
      const r=t.result,won=r.won;
      by("resultBox").className="card panel result"+(won?" win":"");
      set("resultBadge",won?"You won":"Match finished");by("resultBadge").className="badge "+(won?"ok":"");
      set("resultTitle",won?"You won the "+(t.bracket?"tournament":"match"):r.winners.join(", ")+" won");
      set("resultAmount",won?(t.kind==="spin"?"The "+colorLabel(t.color).toLowerCase()+" prize was added to your balance":"+"+money(r.each)+" added to your balance"):seat?"Your "+money(t.stake)+" entry went to the winner":"");
      set("resultScore",r.score||"—");
      set("resultFormat",modeName(t.kind,t.format));
      set("resultRef",t.id.slice(0,8).toUpperCase());
    }
    show("dismiss",["complete","error"].includes(t.phase));
    show("cancel",Boolean(t.canCancel));
    by("dismiss").disabled=by("cancel").disabled=busy;
    show("sim",state.mode==="mock"&&cur?.state==="live");
    by("sim").querySelectorAll("button").forEach(b=>{
      b.disabled=busy;
      const side=cur?.teams?.[Number(b.dataset.team)];
      b.textContent=(side?side.map(p=>p.label).join(" + "):"Side")+" wins";
    });
  }
  const MATCH_STATE={queued:"In queue",waiting:"Waiting",starting:"Starting",live:"Live",done:"Finished"};
  function renderBracket(t){
    const list=t.matches||[];
    show("bracketCard",t.bracket&&list.length>0);
    if(!t.bracket)return;
    const rows=list.map(m=>{
      const li=el("li",undefined,"bm"+(m.mine?" mine":"")+" "+m.state);
      li.append(el("span",m.label,"bm-label"));
      const vs=el("span",undefined,"bm-vs");
      m.teams.forEach((side,i)=>{
        if(i)vs.append(el("span","vs","bm-x"));
        vs.append(el("span",side.map(p=>p.label).join(" + "),"bm-side"+(m.winnerTeam===i?" won":"")+(side.some(p=>p.me)?" me":"")));
      });
      li.append(vs,el("span",(m.state==="queued"&&m.queuePos?"Queue "+m.queuePos:MATCH_STATE[m.state])+(m.score?", "+m.score:""),"bm-state"));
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
  let firstRender=true,lastPhase=null;
  function render(){
    if(!state){set("error",pollError);show("error",Boolean(pollError));return;}
    const me=state.me;
    set("mode",state.wallet?(state.wallet.testnet?"Testnet USDC":"Real money"):state.mode==="mock"?"Simulation":"Test points");show("account",Boolean(me));
    show("walletLink",Boolean(me&&state.wallet));show("deposit",Boolean(me));
    show("faceitBox",Boolean(me&&state.faceit&&me.faceitStatus));
    if(me&&state.faceit)set("faceitValue",me.faceit?"Level "+me.faceit.level:"Not linked");
    show("balanceBox",Boolean(me));show("loginTop",!me);if(!me)closeMenu();
    if(me){set("balance",money(me.balance));set("meName",me.name||"Player");by("meAvatar").replaceWith(Object.assign(avatarNode(me.name||"S",me.avatar),{id:"meAvatar"}));}
    const t=state.table,route=routeName();
    syncTableHash(t,route);
    for(const link of document.querySelectorAll("[data-route]")){
      if(link.dataset.route===route)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
      if(link.closest("#menu"))link.classList.toggle("selected",link.dataset.route===route);
    }
    const play=route==="play";
    show("home",play&&!t);show("tableView",play&&Boolean(t));
    show("matchesView",Boolean(me)&&route==="matches");show("profileView",Boolean(me)&&route==="profile");show("signinView",!me&&!play&&route!=="leaderboard");show("leaderboardView",route==="leaderboard");
    if(play){
      renderLegend();
      if(t)renderTable(t);else{renderInvite(t);renderPlay();renderLists();renderFeed();}
      if(reviewBox.open)renderReview();
    }else if(route==="leaderboard"){renderLeaderboard();loadLeaderboard();
    }else if(me){renderAccount(route);loadProfile();}
    // a match that just ended changes the profile
    if(t?.phase==="complete"&&lastPhase!=="complete")profileAt=0;
    lastPhase=t?.phase;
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

  by("ready").addEventListener("click",()=>act("ready"));
  by("leave").addEventListener("click",()=>act("leave"));
  function backToTables(){
    const t=state?.table;if(!t)return;
    if(t.phase==="open")act("leave");
    else if(["complete","error"].includes(t.phase))act("dismiss");
    else{
      // a running match cannot be left: put the table back in the address bar
      if(hashTable()!==t.id)history.pushState(null,"","#/table/"+t.id);
      actionError="The match is in progress. You can return to the list when it ends.";render();
    }
  }
  by("back").addEventListener("click",backToTables);
  by("shareTable").addEventListener("click",async()=>{
    const t=state?.table;if(!t)return;
    const link=location.origin+"/#/table/"+t.id;
    try{await navigator.clipboard.writeText(link);set("shareFeedback","Link copied. Anyone with it can join this match.");}
    catch{set("shareFeedback",link);}
  });
  by("dismiss").addEventListener("click",()=>act("dismiss"));
  by("cancel").addEventListener("click",()=>{if(confirm("Cancel the match? The server stops and everyone gets their entry back."))act("cancel");});
  by("logout").addEventListener("click",()=>act("logout"));
  by("sim").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>act("mock-result",{team:Number(b.dataset.team)})));
  by("connect").addEventListener("click",e=>{if(state?.mode!=="mock")return;e.preventDefault();set("copyFeedback","Simulation: Steam was not opened.");});
  by("copy").addEventListener("click",async()=>{
    const a=state?.table?.current?.address||state?.table?.server?.address;if(!validAddress(a))return;
    try{await navigator.clipboard.writeText("connect "+a);set("copyFeedback","Copied: connect "+a+". Open the console (~) in CS2 and paste it.");}catch{set("copyFeedback","Could not copy. Select the text and copy it yourself.");}
  });
  by("pfLogout").addEventListener("click",async()=>{await act("logout");profile=null;location.hash="#/";});
  window.addEventListener("hashchange",e=>{
    // Back (or Play) from a table returns to the tables. A seat is only given up after a yes.
    const t=state?.table,from=new URL(e.oldURL).hash;
    if(t&&routeName()==="play"&&hashTable()!==t.id&&from==="#/table/"+t.id){
      if(t.phase==="open"&&!confirm("Leave this match? Your entry comes back."))history.pushState(null,"","#/table/"+t.id);
      else backToTables();
      return;
    }
    window.scrollTo(0,0);render();
  });
  /* ---------- the shell: menu, account bar, search and short notes ---------- */
  const body=document.body,phone=matchMedia("(max-width:900px)");
  const ICONS={
    tables:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    promo:"M3 10l17-6v16L3 14z M6 15l2 6h4l-2-5 M15 6v12",
    cup:"M6 3h12v6a6 6 0 01-12 0z M6 5H2v2q0 5 5 5 M18 5h4v2q0 5-5 5 M12 15v5 M7 21h10",
    gift:"M4 12v9h16v-9 M2 8h20v4H2z M12 8v13 M12 8Q11 2 7 2C3 2 4 8 9 8 M12 8q1-6 5-6c4 0 3 6-2 6",
    spin:"M12 3a9 9 0 110 18 9 9 0 010-18z M12 0v7m0 10v7M0 12h7m10 0h7M11 12h2",
    duel:"M3 3l4 1 12 12-3 3L4 7z M14 21l7-7m-3 4 4 4 M14 8l4-4 4-1-1 4-4 4 M3 14l7 7m-4-3-4 4m4-6 3-3",
    team:"M12 5a3 3 0 110 6 3 3 0 010-6M6 20v-2a6 4 0 0112 0v2 M5 5a3 3 0 000 6m14-6a3 3 0 010 6 M5 14q-4 0-4 5m18-5q4 0 4 5",
    help:"M12 2a10 10 0 110 20 10 10 0 010-20 M9 9a3 3 0 116 0c0 3-3 2-3 5 M12 17v.3",
    shield:"M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 11l3 3 5-5",
    fold:"M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3",hamb:"M3 5h18M3 12h18M3 19h18",plus:"M4 12h16M12 4v16"
  };
  for(const n of document.querySelectorAll("[data-icon]"))n.insertAdjacentHTML("afterbegin",'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+ICONS[n.dataset.icon]+'"/></svg>');
  // A note that needs no page of its own.
  const infoBox=by("info");
  function info(title,text){set("infoTitle",title);set("infoText",text);infoBox.showModal();}
  by("infoClose").addEventListener("click",()=>infoBox.close());
  infoBox.addEventListener("click",e=>{if(e.target===infoBox)infoBox.close();});
  // Phones and tablets: the menu slides in over the page.
  function drawer(on){
    body.classList.toggle("drawer",on);show("shade",on);
    by("canvas").inert=on;
    document.querySelector(".hamb").setAttribute("aria-expanded",String(on));
    if(on)document.querySelector("#menu .fold").focus();
  }
  // Desktop: the menu folds to icons, and stays folded on the next visit.
  function updateFold(){
    const label=phone.matches?"Close menu":body.classList.contains("compact")?"Expand menu":"Collapse menu";
    const fold=document.querySelector("#menu .fold");
    fold.querySelector("span").textContent=phone.matches?"Close menu":"Collapse menu";
    fold.setAttribute("aria-label",label);fold.title=label;
  }
  try{body.classList.toggle("compact",localStorage.getItem("menu")==="compact");}catch{}
  updateFold();
  document.querySelector("#menu .fold").addEventListener("click",()=>{
    if(phone.matches){drawer(false);document.querySelector(".hamb").focus();return;}
    const compact=body.classList.toggle("compact");
    try{localStorage.setItem("menu",compact?"compact":"open");}catch{}
    updateFold();
  });
  document.querySelector(".hamb").addEventListener("click",()=>drawer(true));
  by("shade").addEventListener("click",()=>drawer(false));
  phone.addEventListener("change",()=>{drawer(false);updateFold();});
  // The account menu under the avatar.
  function closeMenu(){if(by("meMenu").hidden)return;show("meMenu",false);by("meBtn").setAttribute("aria-expanded","false");}
  by("meBtn").addEventListener("click",e=>{e.stopPropagation();const open=by("meMenu").hidden;show("meMenu",open);by("meBtn").setAttribute("aria-expanded",String(open));});
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape")return;
    if(!by("meMenu").hidden){closeMenu();by("meBtn").focus();}
    if(body.classList.contains("drawer")){drawer(false);document.querySelector(".hamb").focus();}
  });
  by("logout").addEventListener("click",()=>{closeMenu();act("logout");});
  // Deposits open with the wallet; until then the button says so.
  by("deposit").addEventListener("click",e=>{
    if(state?.wallet)return;
    e.preventDefault();
    info("Deposit","Deposits are not open yet. SpinCounter runs on test points for now, and test points have no cash value.");
  });
  // Go to the lobby (from any page), then do something there once it is drawn.
  function toLobby(then){
    if(routeName()!=="play"||hashTable()){location.hash="#/";setTimeout(then,60);}else then();
  }
  const ACTIONS={
    promo(){toLobby(()=>{by("banner").scrollIntoView({block:"nearest",behavior:"smooth"});window.spinPromo?.details();});},
    gift(){info("Gift","There are no gifts right now. Gifts and bonuses will show up here once they start.");},
    help(){toLobby(()=>by("faq").scrollIntoView({behavior:"smooth"}));},
    safer(){info("Responsible play","18+ only. Set a time and a spending limit before you play, and never chase losses.\n\nSpinCounter runs on test points, which have no cash value.");},
    reset(){by("search").value="";kindFilter="all";render();}
  };
  document.addEventListener("click",e=>{
    if(!by("meMenu").hidden&&!e.target.closest("#meMenu"))closeMenu();
    const n=e.target.closest("button,a");if(!n)return;
    const d=n.dataset;
    if(n.closest("#menu")&&!n.matches(".fold")&&phone.matches)drawer(false);
    if(n.closest("#meMenu")&&n.tagName==="A")closeMenu();
    if(d.action&&ACTIONS[d.action]){ACTIONS[d.action]();return;}
    if(!state)return;
    if(d.mode!==undefined&&n.closest("#config")){const i=Number(d.mode);if(modeOn(i)){[pick.kind,pick.format]=MODES[i];render();}return;}
    if(d.sideMode!==undefined){
      // a mode in the menu: choose it and show only its matches
      const i=Number(d.sideMode);if(!modeOn(i))return;
      [pick.kind,pick.format]=MODES[i];kindFilter=MODE_TAB[i];
      toLobby(()=>{render();by("config").scrollIntoView({block:"nearest",behavior:"smooth"});});
      return;
    }
    if(d.pts!==undefined){pick.stake=Number(d.pts);render();return;}
    if(d.map!==undefined&&n.closest("#mapPick")){pick.map=d.map;render();return;}
    if(d.filter!==undefined){kindFilter=d.filter;render();}
  });
  by("qPlay").addEventListener("click",()=>openReview({play:true}));
  // Search narrows the open matches; Enter jumps to them.
  by("search").addEventListener("input",()=>{if(routeName()==="play"&&!state?.table)renderLists();});
  by("search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();toLobby(()=>{render();by("matches").scrollIntoView({behavior:"smooth"});});}});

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
