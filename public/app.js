"use strict";
(() => {
  const by = id => document.getElementById(id);
  const phases = {
    open: "მოლოდინი", provisioning: "სერვერი მზადდება", playing: "მატჩი მზადაა",
    complete: "დასრულდა", error: "შეფერხება"
  };
  const prizes = [25,40,50,60,75,100];
  const labels = ["მოთამაშე 1","მოთამაშე 2","მოთამაშე 3","მოთამაშე 4"];
  const loginState = new URLSearchParams(location.search).get("login");
  let state = null, busy = false, wheel = {generation:0, rotated:0, prize:null, timeout:null},
    actionError = loginState==="denied" ? "ამ ანგარიშს მაგიდასთან დაშვება არ აქვს." : loginState==="failed" ? "შესვლა ვერ მოხერხდა. სცადე ისევ." : "", pollError = "", refreshing = false;
  const wheelNode = by("wheel");
  const SEG_COLORS = ["#d23b3b","#edeef0","#d23b3b","#edeef0","#d23b3b","#edeef0"];
  const SEG_TEXT = ["#ffffff","#b02828","#ffffff","#b02828","#ffffff","#b02828"];
  const NS = "http://www.w3.org/2000/svg";
  const segNodes = [];
  function svg(tag,attrs,parent){const n=document.createElementNS(NS,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);if(parent)parent.append(n);return n;}
  function pt(r,deg){const a=deg*Math.PI/180;return [(r*Math.sin(a)).toFixed(2),(-r*Math.cos(a)).toFixed(2)];}
  (function buildWheel(){
    const root=svg("svg",{viewBox:"-120 -120 240 240"});
    const defs=svg("defs",{},root);
    const shade=svg("radialGradient",{id:"shade",cx:"0",cy:"0",r:"102",gradientUnits:"userSpaceOnUse"},defs);
    svg("stop",{offset:".55","stop-color":"#000","stop-opacity":"0"},shade);svg("stop",{offset:"1","stop-color":"#000","stop-opacity":".18"},shade);
    svg("circle",{r:"117",fill:"#17181c",stroke:"#26292f","stroke-width":"1"},root);
    svg("circle",{r:"104",fill:"#17181c"},root);
    prizes.forEach((n,i)=>{
      const a0=i*60-30,a1=i*60+30,[x0,y0]=pt(102,a0),[x1,y1]=pt(102,a1);
      const g=svg("g",{class:"seg"},root);
      svg("path",{d:`M0 0 L${x0} ${y0} A102 102 0 0 1 ${x1} ${y1} Z`,fill:SEG_COLORS[i],stroke:"#17181c","stroke-width":"1.5"},g);
      const t=svg("text",{class:"num",x:"0",y:"-70","text-anchor":"middle","dominant-baseline":"middle",fill:SEG_TEXT[i],transform:`rotate(${i*60})`},g);
      t.textContent=n+"ლ";
      segNodes.push(g);
    });
    svg("circle",{r:"102",fill:"url(#shade)","pointer-events":"none"},root);
    for(let k=0;k<24;k++){const [x,y]=pt(110.5,k*15);svg("circle",{cx:x,cy:y,r:"2.4",fill:"#e8450a"},root);}
    svg("circle",{r:"33",fill:"#0b0c0e",stroke:"#e8450a","stroke-width":"2.5"},root);
    wheelNode.append(root);
  })();
  const pointerNode = document.querySelector(".pointer");
  let tickRaf = 0, lastSeg = null;
  function currentAngle(){
    const m=getComputedStyle(wheelNode).transform;
    if(!m||m==="none")return 0;
    const v=m.match(/matrix\(([^)]+)\)/);if(!v)return 0;
    const [a,b]=v[1].split(",").map(Number);return (Math.atan2(b,a)*180/Math.PI+360)%360;
  }
  function tickLoop(){
    const seg=Math.floor(((currentAngle()+30)%360)/60);
    if(lastSeg!==null&&seg!==lastSeg){pointerNode.classList.remove("tick");void pointerNode.getBoundingClientRect();pointerNode.classList.add("tick");}
    lastSeg=seg;tickRaf=requestAnimationFrame(tickLoop);
  }
  function resetWheel(){
    cancelAnimationFrame(tickRaf);
    wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
    wheelNode.style.transition="none";wheelNode.style.transform="rotate(0deg)";
    void wheelNode.getBoundingClientRect();wheelNode.style.transition="";
  }
  let firstState = true;

  function set(id,text){by(id).textContent = text;}
  function show(id,visible){by(id).hidden = !visible;}
  function element(tag,content,className){
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (content !== undefined) n.textContent = String(content);
    return n;
  }
  function avatarNode(name,url,cls){
    const a=element("span",undefined,"avatar"+(cls?" "+cls:""));
    if(typeof url==="string"&&/^https:\/\/avatars\.[a-z.]*steamstatic\.com\//.test(url)){
      const img=document.createElement("img");img.alt="";img.src=url;img.referrerPolicy="no-referrer";a.append(img);
    }else a.textContent=name?String(name).trim().charAt(0).toUpperCase():"";
    return a;
  }
  function renderSeats(seats,limit=4){
    const nodes = [];
    for(let i=0;i<limit;i++){
      const seat = seats[i], n=element("li",undefined,"seat"+(seat?"":" empty"));
      const name = seat ? (seat.label || labels[i]) : "თავისუფალი ადგილი";
      n.append(avatarNode(seat?name:"",seat?.avatar));
      const who=element("div",undefined,"who"), strong=element("strong",name);
      if(seat?.me)strong.append(element("span","შენ","you"));
      who.append(strong);
      n.append(who);
      n.append(element("span",seat?(seat.ready?"მზადაა":"ელოდება"):"ცარიელი","pill"+(seat?.ready?" ready":"")));
      nodes.push(n);
    }
    by("seats").replaceChildren(...nodes);
  }
  function rosterSeat(seat){
    if(!seat)return element("div","თავისუფალი ადგილი","rseat open");
    const n=element("div",undefined,"rseat"+(seat.me?" me":""));
    n.append(avatarNode(seat.label,seat.avatar));
    const who=element("div",undefined,"rname"),name=element("strong",seat.label||"მოთამაშე");
    if(seat.me)name.append(element("span","შენ","you"));
    who.append(name);n.append(who);
    n.append(element("span",seat.ready?"მზადაა":"ელოდება","rstate"+(seat.ready?" ready":"")));
    return n;
  }
  function renderRosters(seats,limit){
    const per=limit/2;
    set("rosterTitleA",limit===2?"მხარე A":"ნახევარფინალი A");
    set("rosterTitleB",limit===2?"მხარე B":"ნახევარფინალი B");
    by("rosterA").replaceChildren(...Array.from({length:per},(_,i)=>rosterSeat(seats[i])));
    by("rosterB").replaceChildren(...Array.from({length:per},(_,i)=>rosterSeat(seats[per+i])));
  }
  function validAddress(address){
    return typeof address === "string" && /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?|\[[a-fA-F0-9:]+\]):\d{1,5}$/.test(address) &&
      Number(address.slice(address.lastIndexOf(":")+1))>=1 && Number(address.slice(address.lastIndexOf(":")+1))<=65535;
  }
  function renderSimulation(){
    const on=state?.mode==="mock"&&Boolean(state.canSimulate);
    show("adminSim",on);
    if(!on){by("simulationRows").replaceChildren();return;}
    const matches=Array.isArray(state.simMatches)?state.simMatches:[];
    by("simulationRows").replaceChildren(...matches.map(match=>{
      const row=element("div",undefined,"sim-row");
      row.append(element("strong",match.label,"sim-label"));
      if(match.done){row.append(element("span","ჩაიწერა"));return row;}
      for(const side of [1,2]){
        const b=element("button","მხარე "+side+" იგებს","subtle");b.type="button";b.disabled=busy||!match.ready;
        b.addEventListener("click",()=>act("mock-result",{label:match.label,side}));
        row.append(b);
      }
      return row;
    }));
  }
  function render(){
    if(!state){set("error",pollError);show("error",Boolean(pollError));return;}
    const {me,phase,seats=[],prize,match}=state;
    const currentSeats = Array.isArray(seats)?seats:[];
    const limit=state.requiredSeats===2?2:4;
    const occupied=currentSeats.filter(Boolean).length;
    const joined=Boolean(me && (me.seat !== null && me.seat !== undefined && me.seat !== false));
    const allReady=occupied===limit && currentSeats.every(s=>s?.ready);
    set("balance",me ? (me.balance ?? "—") : "—");
    show("meChip",Boolean(me));
    if(me){set("meName",me.name||"მოთამაშე");by("meAvatar").replaceWith(Object.assign(avatarNode(me.name||"S",me.avatar,"sm"),{id:"meAvatar"}));}
    set("count",occupied+" / "+limit);
    const started=phase!=="open", readyCount=currentSeats.filter(s=>s?.ready).length;
    show("matchSec",started&&Boolean(me));
    const wasHidden=by("stage").hidden;show("stage",started&&Boolean(me));
    if(started&&wasHidden)void wheelNode.getBoundingClientRect();
    renderRosters(currentSeats,limit);
    renderSeats(currentSeats,limit);
    show("logout",Boolean(me));
    show("reset",Boolean(me&&state.canReset));
    show("cancel",Boolean(me&&state.canCancel));
    show("leave",Boolean(me&&joined&&phase==="open"));
    set("mode",state.mode==="mock"?"სიმულაცია":"სატესტო");
    show("hero",!me);show("tableSec",Boolean(me)&&!started);
    show("join",Boolean(me&&!joined&&phase==="open"&&occupied<limit));
    show("ready",Boolean(me&&joined&&!me.ready&&phase==="open"));
    for(const id of ["join","ready","leave","logout","reset","cancel"])by(id).disabled=busy;
    set("lobbyStatus",!me||started?"":!joined?(occupied===limit?"მაგიდა სავსეა":""):me.ready?(allReady?"":"მზად ხარ. მზადაა "+readyCount+" / "+limit):"");
    set("phase",phases[phase]||"მოლოდინი");
    if(phase==="open" && prize==null){
      if(wheel.prize!==null){
        clearTimeout(wheel.timeout);wheel={generation:wheel.generation+1,rotated:0,prize:null,timeout:null};
        resetWheel();
      }
      set("prize","");
      set("wheelStatus","");
    }else if(typeof prize==="number" && wheel.prize!==prize){
      const pos=Math.max(0,prizes.indexOf(prize)), reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const instant=reduced||(firstState&&phase!=="provisioning");
      const base=wheel.rotated, target=((360-pos*60)%360), jitter=Math.random()*36-18;
      wheel.prize=prize;
      wheel.rotated=base+(instant?0:360*7)+((target-(base%360))+360)%360+jitter;
      if(instant){wheelNode.style.transition="none";}
      wheelNode.classList.remove("landed");segNodes.forEach(g=>g.classList.remove("win"));
      wheelNode.style.transform="rotate("+wheel.rotated+"deg)";
      set("prize","?");
      set("wheelStatus","ბორბალი ტრიალებს…");
      const generation=wheel.generation;
      show("connection",false);
      if(!instant){lastSeg=null;cancelAnimationFrame(tickRaf);tickRaf=requestAnimationFrame(tickLoop);}
      wheel.timeout=setTimeout(() => {
        cancelAnimationFrame(tickRaf);
        if(instant){void wheelNode.getBoundingClientRect();wheelNode.style.transition="";}
        if(generation!==wheel.generation)return;
        wheel.timeout=null;
        wheelNode.classList.add("landed");segNodes[pos].classList.add("win");
        set("prize",prize+"ლ");set("wheelStatus","სატესტო პრიზი დადასტურდა");render();
      },instant?30:5700);
    }else if(prize==null){
      set("prize","");set("wheelStatus",phase==="provisioning"?"ბორბალი მზადდება…":"სატესტო შედეგის მოლოდინი.");
    }
    firstState=false;
    set("matchLabel",match?.label||"მატჩი");
    const addressOk=validAddress(match?.address);
    const connectable=Boolean(me&&joined&&phase==="playing"&&addressOk&&!wheel.timeout);
    show("connection",connectable);
    if(connectable){
      set("ip",match.address);
      if(state.mode==="mock"){by("connect").href="#connection";set("connect","დაკავშირება (დემო)");}
      else{by("connect").href="steam://connect/"+match.address;set("connect","Steam-ით დაკავშირება");}
    }else{
      by("connect").removeAttribute("href");
      set("copyFeedback","");
    }
    set("matchStatus",
      match?.done&&match.won===false&&phase!=="complete"?"შენი მატჩი დასრულდა. ტურნირი გრძელდება."
      : match?.done&&match.won&&phase!=="complete"?"მოიგე! ფინალი დაიწყება, როცა მეორე მატჩიც დასრულდება."
      : match?.queued&&["playing","provisioning"].includes(phase)?"შენი მატჩი რიგშია: დაიწყება წინა მატჩის დასრულების შემდეგ."
      : phase==="playing"
        ? (connectable?(state.mode==="mock"?"სიმულაცია: IP მხოლოდ მაგალითია და Steam-ს არ გახსნის.":"გახსენით Steam-ის კავშირი ან დააკოპირეთ მისამართი."):joined?"ელოდები სერვერის მისამართს.":"კავშირი მხოლოდ მაგიდის მოთამაშეებისთვისაა.")
        : phase==="provisioning"?"სერვერი მზადდება. გვერდი ავტომატურად განახლდება."
        : phase==="complete"?"მატჩი დასრულდა. შედეგი ქვემოთაა."
        : "Connect ღილაკი ხელმისაწვდომი გახდება, როცა სერვერის მისამართი დადასტურდება.");
    show("score",match?.score != null);
    if (match?.score != null) set("score","ანგარიში: "+match.score);
    renderSimulation();
    const err=actionError||state.error||pollError;show("error",Boolean(err));if(err)set("error",err);
  }
  async function read(){
    if(refreshing)return;
    refreshing=true;
    try{
      const response=await fetch("/api/state",{credentials:"same-origin",cache:"no-store"});
      if(!response.ok)throw new Error("მაგიდის მონაცემები ვერ მივიღე.");
      const data=await response.json(); if(!data || !(data.phase in phases)) throw new Error("სერვერის პასუხი ვერ წავიკითხე.");
      state=data; pollError="";
    }catch(e){pollError=state?"კავშირი შეფერხდა. ხელახლა ვცდილობ…":"სერვერს ვერ დავუკავშირდი. ხელახლა ვცდილობ…";}
    finally{refreshing=false;render();}
  }
  async function act(route,payload){
    if(busy)return;
    busy=true;actionError="";render();
    try{
      const options={method:"POST",credentials:"same-origin",headers:{"X-Spin-Action":"1"}};
      if(payload!==undefined){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(payload);}
      const response=await fetch("/api/"+route,options);
      if(!response.ok){
        const data=await response.json().catch(()=>null);
        if(response.status===401)throw new Error("გთხოვ, თავიდან შეხვიდე Steam-ით.");
        if(typeof data?.error==="string"&&data.error.length<160)throw new Error(data.error);
        throw new Error("მოქმედება ვერ შესრულდა. სცადე თავიდან.");
      }
      if(route==="logout")state=null;
    }catch(e){actionError=e.message;}
    finally{busy=false;await read();render();}
  }
  by("join").addEventListener("click",()=>act("join"));
  by("ready").addEventListener("click",()=>act("ready"));
  by("logout").addEventListener("click",()=>act("logout"));
  by("reset").addEventListener("click",()=>act("reset"));
  by("leave").addEventListener("click",()=>act("leave"));
  by("cancel").addEventListener("click",()=>{if(confirm("გავაუქმოთ მიმდინარე მატჩი? სერვერი გაჩერდება და შენატანები დაბრუნდება."))act("cancel");});
  by("connect").addEventListener("click",event=>{
    if(state?.mode!=="mock")return;
    event.preventDefault();set("copyFeedback","სატესტო კავშირი: Steam არ გახსნილა.");
  });
  by("copy").addEventListener("click",async()=>{
    const address=state?.match?.address;
    if(!validAddress(address))return;
    try{await navigator.clipboard.writeText(address);set("copyFeedback","IP დაკოპირდა.");}
    catch{set("copyFeedback","IP ვერ დაკოპირდა. მონიშნე მისამართი და ხელით დააკოპირე.");}
  });
  renderSeats([]);read();setInterval(read,1500);
})();
