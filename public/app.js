"use strict";
(() => {
  const by = id => document.getElementById(id);
  const loginState = new URLSearchParams(location.search).get("login");
  const STAKES = [5,10,25,50,100];
  const FILTERS = [["all","ყველა"],["1v1","1v1"],["2v2","2v2"],["5v5","5v5"],["1v1awp","1v1 AWP"]];
  const KIND_TEXT = {spin:"Spin Counter",classic:"მაგიდა"};
  const PHASE_TEXT = {open:"ელოდება მოთამაშეებს",waiting:"რიგშია, სერვერს ელოდება",provisioning:"სერვერი მზადდება…",playing:"მატჩი მიმდინარეობს",complete:"მატჩი დასრულდა",error:"მატჩი შეწყდა"};
  let state = null, busy = false, pollError = "", refreshing = false, filter = "all";
  let actionError = loginState==="denied" ? "ამ ანგარიშს დაშვება არ აქვს." : loginState==="failed" ? "შესვლა ვერ მოხერხდა. სცადე ისევ." : "";
  const pick = {kind:"spin", format:"1v1", stake:10, custom:"", map:null, mapCustom:""};

  const set = (id,text) => { by(id).textContent = text; };
  const show = (id,visible) => { by(id).hidden = !visible; };
  function el(tag,content,className){
    const n=document.createElement(tag);
    if(className)n.className=className;
    if(content!==undefined&&content!==null)n.textContent=String(content);
    return n;
  }
  const money = n => (Math.round(n*100)/100)+"ლ";
  function avatarNode(name,url){
    const a=el("span",undefined,"avatar");
    if(typeof url==="string"&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(url)){
      const img=document.createElement("img");img.alt="";img.src=url;img.referrerPolicy="no-referrer";a.append(img);
    }else a.textContent=name?String(name).trim().charAt(0).toUpperCase():"";
    return a;
  }

  /* ---------- wheel (Spin Counter) ---------- */
  const wheelNode = by("wheel"), pointerNode = document.querySelector(".pointer");
  const NS = "http://www.w3.org/2000/svg";
  let segNodes = [], wheelFor = null, wheel = {rotated:0, landedFor:null, timeout:null}, tickRaf = 0, lastSeg = null;
  function svg(tag,attrs,parent){const n=document.createElementNS(NS,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);if(parent)parent.append(n);return n;}
  function pt(r,deg){const a=deg*Math.PI/180;return [(r*Math.sin(a)).toFixed(2),(-r*Math.cos(a)).toFixed(2)];}
  function buildWheel(values){
    const key=values.join(",");if(wheelFor===key)return;wheelFor=key;
    const root=svg("svg",{viewBox:"-120 -120 240 240"}),defs=svg("defs",{},root);
    const shade=svg("radialGradient",{id:"shade",cx:"0",cy:"0",r:"102",gradientUnits:"userSpaceOnUse"},defs);
    svg("stop",{offset:".55","stop-color":"#000","stop-opacity":"0"},shade);svg("stop",{offset:"1","stop-color":"#000","stop-opacity":".18"},shade);
    svg("circle",{r:"117",fill:"#17181c",stroke:"#26292f","stroke-width":"1"},root);
    svg("circle",{r:"104",fill:"#17181c"},root);
    const step=360/values.length;segNodes=[];
    values.forEach((n,i)=>{
      const [x0,y0]=pt(102,i*step-step/2),[x1,y1]=pt(102,i*step+step/2),g=svg("g",{class:"seg"},root);
      svg("path",{d:`M0 0 L${x0} ${y0} A102 102 0 0 1 ${x1} ${y1} Z`,fill:i%2?"#edeef0":"#d23b3b",stroke:"#17181c","stroke-width":"1.5"},g);
      const t=svg("text",{class:"num",x:"0",y:"-70","text-anchor":"middle","dominant-baseline":"middle",fill:i%2?"#b02828":"#ffffff",transform:`rotate(${i*step})`},g);
      t.textContent=n>=1000?Math.round(n/100)/10+"k":String(n);
      segNodes.push(g);
    });
    svg("circle",{r:"102",fill:"url(#shade)","pointer-events":"none"},root);
    for(let k=0;k<24;k++){const [x,y]=pt(110.5,k*15);svg("circle",{cx:x,cy:y,r:"2.4",fill:"#e8450a"},root);}
    svg("circle",{r:"33",fill:"#0b0c0e",stroke:"#e8450a","stroke-width":"2.5"},root);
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
    clearTimeout(wheel.timeout);cancelAnimationFrame(tickRaf);
    wheel={rotated:0,landedFor:null,timeout:null};
    wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
    wheelNode.style.transition="none";wheelNode.style.transform="rotate(0deg)";void wheelNode.getBoundingClientRect();wheelNode.style.transition="";
    set("prize","");
  }
  function spinTo(t,instant){
    const key=t.id+":"+t.prizeIndex;if(wheel.landedFor===key)return;
    wheel.landedFor=key;
    const step=360/t.wheel.length,target=(360-t.prizeIndex*step)%360,jitter=Math.random()*step*0.5-step*0.25;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;instant=instant||reduced;
    wheel.rotated=wheel.rotated+(instant?0:360*7)+((target-(wheel.rotated%360))+360)%360+jitter;
    if(instant)wheelNode.style.transition="none";
    wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
    wheelNode.style.transform="rotate("+wheel.rotated+"deg)";set("prize","?");
    if(!instant){lastSeg=null;cancelAnimationFrame(tickRaf);tickRaf=requestAnimationFrame(tickLoop);}
    wheel.timeout=setTimeout(()=>{
      cancelAnimationFrame(tickRaf);
      if(instant){void wheelNode.getBoundingClientRect();wheelNode.style.transition="";}
      wheel.timeout=null;wheelNode.classList.add("landed");segNodes[t.prizeIndex]?.classList.add("win");
      set("prize",money(t.prize));render();
    },instant?30:5700);
  }

  /* ---------- lobby ---------- */
  function sidePills(team,size){
    const box=el("div",undefined,"side");
    for(let i=0;i<size;i++){
      const s=team?.[i];
      box.append(s?el("span",s.label,"pill-name"+(s.me?" me":"")):el("span",undefined,"pill-empty"));
    }
    return box;
  }
  function tableRow(t){
    const row=el("div",undefined,"trow"+(t.mine?" mine":""));
    const top=el("div",undefined,"trow-top");
    top.append(el("div",t.kind==="spin"?"Spin "+state.formats[t.format].label:state.formats[t.format].label,"trow-fmt"));
    const money_=el("div",undefined,"trow-money");
    money_.append(el("div","შენატანი · "+(t.kind==="spin"?"ქოთანი ×10-მდე":"ქოთანი"),"trow-label"));
    const v=el("div",undefined,"trow-values");
    v.append(el("span",money(t.stake),"v-stake"),el("span","/","v-sep"),el("span",t.kind==="spin"?money(t.wheel[t.wheel.length-1]):money(t.pot),"v-pot"));
    money_.append(v);top.append(money_);
    if(t.map)top.append(el("div",t.map,"trow-map"));
    const right=el("div",undefined,"trow-right");
    right.append(el("span",(t.total-t.taken)+" / "+t.total+" თავისუფალი","trow-open"));
    let btn;
    if(!state.me){btn=el("a","შესვლა","btn primary sm");btn.href="/auth/steam";}
    else{
      btn=el("button",state.table?"დაკავებული ხარ":"შესვლა","btn primary sm");
      btn.disabled=busy||Boolean(state.table)||t.taken>=t.total||state.me.balance<t.stake;
      if(state.me.balance<t.stake&&!state.table)btn.textContent="ბალანსი არ კმარა";
      btn.addEventListener("click",()=>act("join",{tableId:t.id}));
    }
    right.append(btn);top.append(right);row.append(top);
    if(t.teams){
      const sides=el("div",undefined,"trow-sides");
      sides.append(sidePills(t.teams[0],t.size),el("span","vs","vs"),sidePills(t.teams[1],t.size));
      row.append(sides);
    }
    return row;
  }
  function emptyList(text){
    const n=el("div",undefined,"tempty");
    n.append(el("p",text),el("p","შექმენი მარჯვენა პანელიდან.","muted small"));
    return n;
  }
  function renderLists(){
    const all=state.tables||[];
    const spin=all.filter(t=>t.kind==="spin"),classic=all.filter(t=>t.kind==="classic"&&(filter==="all"||t.format===filter));
    by("spinList").replaceChildren(...(spin.length?spin.map(tableRow):[emptyList("Spin Counter მაგიდა ჯერ არავის გაუხსნია.")]));
    by("classicList").replaceChildren(...(classic.length?classic.map(tableRow):[emptyList(filter==="all"?"ღია მაგიდა ჯერ არ არის.":"ამ ფორმატის ღია მაგიდა არ არის.")]));
    by("filters").replaceChildren(...FILTERS.map(([key,label])=>{
      const b=el("button",label,"chip"+(filter===key?" on":""));b.type="button";
      b.addEventListener("click",()=>{filter=key;render();});return b;
    }));
  }
  function stakeValue(){
    if(pick.stake==="custom"){const n=Number(pick.custom);return Number.isInteger(n)&&n>=state.stake.min&&n<=state.stake.max?n:null;}
    return pick.stake;
  }
  function renderCreate(){
    const kinds=state.kinds,formats=state.formats;
    if(!kinds[pick.kind].formats.includes(pick.format))pick.format=kinds[pick.kind].formats[0];
    by("kindPick").replaceChildren(...Object.keys(kinds).map(k=>{
      const b=el("button",KIND_TEXT[k],"seg-btn"+(pick.kind===k?" on":""));b.type="button";
      b.addEventListener("click",()=>{pick.kind=k;render();});return b;
    }));
    by("formatPick").replaceChildren(...kinds[pick.kind].formats.map(f=>{
      const b=el("button",undefined,"fmt-btn"+(pick.format===f?" on":""));b.type="button";
      const br=(kinds[pick.kind].bracket||[]).includes(f);
      b.append(el("span",formats[f].label,"fmt-name"),el("span",br?"4 მოთამაშე, ფინალით":formats[f].size*2+" მოთამაშე","fmt-sub"));
      b.addEventListener("click",()=>{pick.format=f;render();});return b;
    }));
    const maps=state.maps?.[pick.format]||[];
    if(!pick.mapCustom&&!maps.some(m=>m.name===pick.map))pick.map=maps[0]?.name||null;
    by("mapPick").replaceChildren(...maps.map(m=>{
      const b=el("button",undefined,"map-btn"+(!pick.mapCustom&&pick.map===m.name?" on":""));b.type="button";
      b.append(el("span",m.name,"map-name"));if(m.workshop)b.append(el("span","Workshop","map-tag"));
      b.addEventListener("click",()=>{pick.map=m.name;pick.mapCustom="";by("mapCustom").value="";render();});return b;
    }));
    show("mapCustomBox",Boolean(state.allowCustomMap));
    by("mapCustomBox").classList.toggle("on",Boolean(pick.mapCustom));
    by("stakePick").replaceChildren(...STAKES.map(n=>{
      const b=el("button",money(n),"stake"+(pick.stake===n?" on":""));b.type="button";
      b.addEventListener("click",()=>{pick.stake=n;pick.custom="";by("stakeCustom").value="";render();});return b;
    }));
    by("stakeCustom").parentElement.classList.toggle("on",pick.stake==="custom");
    const bracket=(kinds[pick.kind].bracket||[]).includes(pick.format);
    const stake=stakeValue(),seats=bracket?4:formats[pick.format].size*2,pot=stake?stake*seats:null;
    set("sumSeats",bracket?"4 (2 ნახევარფინალი + ფინალი)":seats+" ("+formats[pick.format].size+" გუნდში)");
    set("sumPot",pot?money(pot):"—");
    set("winLabel",pick.kind==="spin"?(bracket?"ფინალის გამარჯვებული იღებს: ქოთანი ×1 … ×10":"ბორბალი წყვეტს: ქოთანი ×1 … ×10"):"გამარჯვებული გუნდი იღებს");
    set("winValue",pot?(pick.kind==="spin"?money(pot)+" – "+money(pot*10):money(pot)):"—");
    const me=state.me;
    show("createBtn",Boolean(me));show("createLogin",!me);
    by("createBtn").disabled=busy||!stake||Boolean(state.table)||(me&&me.balance<stake);
    set("createBtn",state.table?"ჯერ დაასრულე მიმდინარე მაგიდა":me&&stake&&me.balance<stake?"ბალანსი არ კმარა":"მაგიდის გახსნა");
  }

  /* ---------- table view ---------- */
  function rosterSeat(s){
    if(!s)return el("div","თავისუფალი ადგილი","rseat open");
    const n=el("div",undefined,"rseat"+(s.me?" me":""));
    n.append(avatarNode(s.label,s.avatar));
    const name=el("strong",s.label,"rname");if(s.me)name.append(el("span","შენ","you"));
    n.append(name,el("span",s.ready?"მზადაა":"ელოდება","rstate"+(s.ready?" ready":"")));
    return n;
  }
  function renderTable(t){
    const fmt=state.formats[t.format].label;
    set("tvLabel",(t.kind==="spin"?"Spin Counter ":"")+fmt);
    set("tvMeta",money(t.stake)+" შენატანი · "+t.taken+" / "+t.total+" მოთამაშე"+(t.map?" · რუკა: "+t.map:""));
    const cur=t.current;
    let status=PHASE_TEXT[t.phase]||"";
    if(["waiting","playing"].includes(t.phase)){
      if(t.out)status="გამოეთიშე. შეგიძლია ფინალს უყურო აქ.";
      else if(cur?.state==="queued")status=cur.label+": რიგშია ("+cur.queuePos+"). დაიწყება, როცა სერვერი გათავისუფლდება.";
      else if(cur?.state==="starting")status=cur.label+": "+(state.servers?.warm||state.servers?.busy?"მატჩი იტვირთება სერვერზე…":"სერვერი ირთვება, 1–2 წუთი…");
      else if(cur?.state==="live")status=cur.label+": დაუკავშირდი სერვერს.";
      else if(cur?.state==="waiting"&&t.server){
        const sv=t.server;
        status=sv.state==="queued"?"სერვერს ელოდება (რიგში "+sv.queuePos+").":sv.state==="starting"?"სერვერი ირთვება, 1–2 წუთი…":"შედი სერვერზე და დაელოდე: "+cur.label+" დაიწყება, როცა ორივე მოთამაშე შემოვა.";
      }
      else if(t.bracket)status="ელოდება მეორე ნახევარფინალს.";
    }
    if(t.phase==="error")status=t.error||status;
    set("rosterTitleA",t.bracket?"ნახევარფინალი A":"გუნდი A");set("rosterTitleB",t.bracket?"ნახევარფინალი B":"გუნდი B");
    renderBracket(t);
    set("tvStatus",status);by("tvStatus").classList.toggle("bad",t.phase==="error");
    for(const side of [0,1])by(side?"rosterB":"rosterA").replaceChildren(...Array.from({length:t.size},(_,i)=>rosterSeat(t.teams[side][i])));
    const spinning=Boolean(wheel.timeout);
    if(t.kind==="spin"){
      set("potLabel",t.prize!=null&&!spinning?"პრიზი":"ქოთანი ×1 … ×10");
      set("potValue",t.prize!=null&&!spinning?money(t.prize):money(t.pot)+"+");
      set("potNote",t.prize!=null?"ბორბალმა აირჩია":"ბორბალი დატრიალდება, როცა ყველა მზადაა");
    }else{set("potLabel","ქოთანი");set("potValue",money(t.pot));set("potNote","გამარჯვებული გუნდი ინაწილებს");}
    // wheel
    const started=t.prizeIndex!=null;
    // The wheel panel is hidden until the spin; force a layout after showing it, or the browser skips the spin transition.
    const wasHidden=by("stage").hidden;
    show("stage",t.kind==="spin"&&started);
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
      if(state.mode==="mock"){by("connect").href="#";set("connect","დაკავშირება (დემო)");}
      else{by("connect").href="steam://connect/"+address;set("connect","Steam-ით დაკავშირება");}
    }else set("copyFeedback","");
    show("resultBox",t.phase==="complete"&&Boolean(t.result));
    if(t.phase==="complete"&&t.result){
      const won=t.result.won;
      by("resultBox").className="result "+(won?"win":"loss");
      set("resultBox",(won?"მოიგე! +"+money(t.result.each):"მოიგო "+t.result.winners.join(", ")+".")+(t.result.score?" ანგარიში "+t.result.score:""));
    }
    show("dismiss",["complete","error"].includes(t.phase));
    show("cancel",Boolean(t.canCancel));
    by("dismiss").disabled=by("cancel").disabled=busy;
    show("sim",state.mode==="mock"&&cur?.state==="live"&&!spinning);
    by("sim").querySelectorAll("button").forEach(b=>{
      b.disabled=busy;
      const side=cur?.teams?.[Number(b.dataset.team)];
      b.textContent=(side?side.map(p=>p.label).join(" + "):"მხარე")+" იგებს";
    });
  }
  const MATCH_STATE={queued:"რიგშია",waiting:"ელოდება",starting:"იწყება",live:"მიმდინარეობს",done:"დასრულდა"};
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
      li.append(vs,el("span",(m.state==="queued"&&m.queuePos?"რიგში "+m.queuePos:MATCH_STATE[m.state])+(m.score?" · "+m.score:""),"bm-state"));
      return li;
    });
    if(!list.some(m=>m.label==="ფინალი")){
      const li=el("li",undefined,"bm pending");li.append(el("span","ფინალი","bm-label"),el("span","ნახევარფინალების გამარჯვებულები","bm-vs muted"),el("span","ელოდება","bm-state"));rows.push(li);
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
    set("mode",state.mode==="mock"?"სიმულაცია":"სატესტო");
    show("balanceBox",Boolean(me));show("meChip",Boolean(me));show("logout",Boolean(me));show("loginTop",!me);
    if(me){set("balance",money(me.balance));set("meName",me.name||"მოთამაშე");by("meAvatar").replaceWith(Object.assign(avatarNode(me.name||"S",me.avatar),{id:"meAvatar"}));}
    show("hero",!me);
    const t=state.table;
    show("lobby",!t);show("tableView",Boolean(t));
    if(t)renderTable(t);else{if(wheel.landedFor)resetWheel();renderLists();renderCreate();}
    firstRender=false;
    const err=actionError||pollError;show("error",Boolean(err));if(err)set("error",err);
  }
  async function read(){
    if(refreshing)return;refreshing=true;
    try{
      const r=await fetch("/api/state",{credentials:"same-origin",cache:"no-store"});
      if(!r.ok)throw new Error();
      const data=await r.json();if(!data||!Array.isArray(data.tables))throw new Error();
      state=data;pollError="";
    }catch{pollError=state?"კავშირი შეფერხდა. ხელახლა ვცდილობ…":"სერვერს ვერ დავუკავშირდი. ხელახლა ვცდილობ…";}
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
        if(r.status===401)throw new Error("გთხოვ, თავიდან შეხვიდე Steam-ით.");
        throw new Error(typeof data?.error==="string"&&data.error.length<200?data.error:"მოქმედება ვერ შესრულდა. სცადე თავიდან.");
      }
      if(route==="tables"||route==="join")window.scrollTo({top:0,behavior:"smooth"});
    }catch(e){actionError=e.message;}
    finally{busy=false;await read();}
  }

  const dialog=by("createDialog");
  by("openCreate").addEventListener("click",()=>{set("createError","");show("createError",false);renderCreate();dialog.showModal();});
  dialog.addEventListener("click",e=>{if(e.target===dialog)dialog.close();});
  by("createBtn").addEventListener("click",async()=>{
    const stake=stakeValue();if(!stake)return;
    await act("tables",pick.mapCustom?{kind:pick.kind,format:pick.format,stake,customMap:pick.mapCustom}:{kind:pick.kind,format:pick.format,stake,map:pick.map||undefined});
    if(state?.table)dialog.close();
    else if(actionError){set("createError",actionError);show("createError",true);}
  });
  by("mapCustom").addEventListener("input",e=>{pick.mapCustom=e.target.value.trim();renderCreate();});
  by("stakeCustom").addEventListener("input",e=>{pick.custom=e.target.value;pick.stake="custom";renderCreate();});
  by("stakeCustom").addEventListener("focus",()=>{pick.stake="custom";renderCreate();});
  by("ready").addEventListener("click",()=>act("ready"));
  by("leave").addEventListener("click",()=>act("leave"));
  by("back").addEventListener("click",()=>{const t=state?.table;if(!t)return;if(t.phase==="open")act("leave");else if(["complete","error"].includes(t.phase))act("dismiss");else actionError="მატჩი მიმდინარეობს. მაგიდებზე დაბრუნდები, როცა დასრულდება.",render();});
  by("dismiss").addEventListener("click",()=>act("dismiss"));
  by("cancel").addEventListener("click",()=>{if(confirm("გავაუქმოთ მატჩი? სერვერი გაჩერდება და ყველას შენატანი დაუბრუნდება."))act("cancel");});
  by("logout").addEventListener("click",()=>act("logout"));
  by("sim").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>act("mock-result",{team:Number(b.dataset.team)})));
  by("connect").addEventListener("click",e=>{if(state?.mode!=="mock")return;e.preventDefault();set("copyFeedback","სიმულაცია: Steam არ გაიხსნა.");});
  by("copy").addEventListener("click",async()=>{
    const a=state?.table?.current?.address||state?.table?.server?.address;if(!validAddress(a))return;
    try{await navigator.clipboard.writeText("connect "+a);set("copyFeedback","დაკოპირდა: connect "+a+". CS2-ში გახსენი კონსოლი (~) და ჩასვი.");}catch{set("copyFeedback","ვერ დაკოპირდა. მონიშნე და ხელით დააკოპირე.");}
  });
  read();setInterval(read,2000);
})();
