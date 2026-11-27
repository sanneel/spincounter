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
    actionError = loginState==="denied" ? "Steam შესვლა გაუქმდა." : loginState==="failed" ? "Steam-ით ვერ შეხვედი. სცადე ისევ." : "", pollError = "", refreshing = false;
  const wheelNode = by("wheel");
  prizes.forEach((n,i) => {
    const label = document.createElement("span");
    label.style.left = 50 + 34*Math.sin(i*Math.PI/3) + "%";
    label.style.top = 50 - 34*Math.cos(i*Math.PI/3) + "%";
    label.textContent = n;
    wheelNode.append(label);
  });

  function set(id,text){by(id).textContent = text;}
  function show(id,visible){by(id).hidden = !visible;}
  function element(tag,content,className){
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (content !== undefined) n.textContent = String(content);
    return n;
  }
  function renderSeats(seats,limit=4){
    const nodes = [];
    for(let i=0;i<limit;i++){
      const seat = seats[i], n=element("article",undefined,"seat"+(seat?" occupied":"")+(seat?.ready?" ready":""));
      n.append(element("span",String(i+1).padStart(2,"0"),"slot"));
      const m = element("div");
      m.append(element("strong",seat ? (seat.label || labels[i]) : "თავისუფალი ადგილი"));
      m.append(element("small",seat ? (seat.ready ? "მზად არის" : "ელოდება მზადყოფნას") : "ელოდება მოთამაშეს"));
      n.append(m); nodes.push(n);
    }
    by("seats").replaceChildren(...nodes);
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
    set("count",occupied+" / "+limit);
    set("heroCopy",limit===2?"ორი ადგილი, ერთი 1v1 სატესტო მატჩი.":"ოთხი ადგილი, ერთი სპინი, ერთი გამარჯვებული.");
    set("lobbyCopy",limit===2?"ორივე მოთამაშემ დაადასტუროს მზადყოფნა.":"შეავსეთ ოთხივე ადგილი და ყველა მოთამაშემ დაადასტუროს მზადყოფნა.");
    renderSeats(currentSeats,limit);
    show("logout",Boolean(me));
    show("reset",Boolean(me&&state.canReset));
    set("mode",state.mode==="mock"?"SIMULATION":"TEST ENVIRONMENT");
    show("login",!me);
    show("join",Boolean(me&&!joined&&phase==="open"&&occupied<limit));
    show("ready",Boolean(me&&joined&&!me.ready&&phase==="open"));
    for(const id of ["join","ready","logout","reset"])by(id).disabled=busy;
    set("lobbyStatus",!me?"შესასვლელად გამოიყენე Steam.":phase==="open"?(!joined?(occupied===limit?"მაგიდა სავსეა.":"დაჯექი მაგიდასთან."):me.ready?(allReady?"ყველა მზად არის.":"მზად ხარ. ელოდები დანარჩენ მოთამაშეებს."):"დაადასტურე მზადყოფნა."):"ამ მაგიდაზე ახალი ადგილი აღარ არის.");
    set("phase",phases[phase]||"მოლოდინი");
    if(phase==="open" && prize==null){
      if(wheel.prize!==null){
        clearTimeout(wheel.timeout);wheel={generation:wheel.generation+1,rotated:0,prize:null,timeout:null};
        wheelNode.style.transform="rotate(0deg)";
      }
      set("prize","—");
      set("wheelStatus","ყველა მოთამაშის მზადყოფნის შემდეგ.");
    }else if(typeof prize==="number" && wheel.prize!==prize){
      const pos=prizes.indexOf(prize), reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      wheel.prize=prize; wheel.rotated=1440+(pos<0?0:((360-pos*60)%360));
      wheelNode.style.transform="rotate("+wheel.rotated+"deg)";
      set("wheelStatus","ბორბალი ტრიალებს…");
      const generation=wheel.generation;
      show("connection",false);
      wheel.timeout=setTimeout(() => {
        if(generation!==wheel.generation)return;
        wheel.timeout=null;set("prize",prize);set("wheelStatus","დადასტურებული სატესტო პრიზი");render();
      },reduced?20:1050);
    }else if(prize==null){
      set("prize","—");set("wheelStatus",phase==="provisioning"?"ბორბალი მზადდება…":"სატესტო შედეგის მოლოდინი.");
    }
    set("matchLabel",match?.label||"მატჩის სერვერი");
    const addressOk=validAddress(match?.address);
    const connectable=Boolean(me&&joined&&phase==="playing"&&addressOk&&!wheel.timeout);
    show("connection",connectable);
    if(connectable){
      set("ip",match.address);
      if(state.mode==="mock"){by("connect").href="#connection";set("connect","Connect to IP · DEMO");}
      else{by("connect").href="steam://connect/"+match.address;set("connect","Connect to IP ↗");}
    }else{
      by("connect").removeAttribute("href");
      set("copyFeedback","");
    }
    set("matchStatus",
      phase==="playing"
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
