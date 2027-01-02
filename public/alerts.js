"use strict";
// Sound, browser notifications and the tab title while the viewer sits at a table.
// app.js calls update() with every new state.
(() => {
  const by = id => document.getElementById(id);
  const BASE = document.title;
  const REMIND_MS = 15000, JOIN_GAP_MS = 20000, LAST_MINUTE = 60;
  const canNotify = "Notification" in window;
  const saved = key => {try{return localStorage.getItem(key);}catch{return null;}};
  const save = (key,value) => {try{localStorage.setItem(key,value);}catch{}};
  let sound = saved("alertSound")!=="off", notes = saved("alertNotes")!=="off", asked = saved("alertAsk")==="no";
  let audio = null, last = null, done = new Set(), called = new Set(), remindAt = 0, joinAt = 0;

  /* ---------- sound ---------- */
  // Browsers allow sound only after the first click or key press.
  function unlock(){
    if(!sound)return;
    try{audio??=new AudioContext();if(audio.state==="suspended")audio.resume().catch(()=>{});}catch{}
  }
  addEventListener("pointerdown",unlock,{passive:true});
  addEventListener("keydown",unlock);
  // [frequency, start, length, volume] of each note
  const TUNES = {
    ready:[[660,0,.14],[880,.16,.14],[660,.42,.14],[880,.58,.2]],
    join:[[523,0,.14],[659,.15,.14],[784,.3,.3]],
    won:[[523,0,.12],[659,.12,.12],[784,.24,.12],[1047,.36,.4]],
    end:[[523,0,.18],[392,.2,.3]],
    tick:[[1250,0,.035,.07]]
  };
  function play(name){
    if(!name||!sound||audio?.state!=="running")return;
    for(const [hz,at,len,vol=.22] of TUNES[name]){
      const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+at;
      o.type="triangle";o.frequency.value=hz;
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(vol,t+Math.min(.015,len/4));g.gain.exponentialRampToValueAtTime(.001,t+len);
      o.connect(g).connect(audio.destination);o.start(t);o.stop(t+len+.02);
    }
  }

  /* ---------- notifications ---------- */
  const notesOn = () => canNotify&&notes&&Notification.permission==="granted";
  function notify(title,body){
    if(!notesOn()||(!document.hidden&&document.hasFocus()))return;
    // Chrome on Android has the class but refuses to construct it
    try{
      const n=new Notification(title,{body,tag:"spincounter",renotify:true});
      n.onclick=()=>{window.focus();n.close();};
    }catch{}
  }
  function tell(tune,title,body){play(tune);notify(title,body);}

  /* ---------- what to alert about ---------- */
  const clock = s => Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
  function look(state){
    const t=state?.table;if(!t)return null;
    const seat=t.teams?.flat().find(s=>s.me),cur=t.current;
    return {t,cur,
      ready:t.phase==="open"&&t.readyLeft!==null&&Boolean(seat&&!seat.ready),
      join:t.phase==="playing"&&!t.out&&Boolean(cur&&!cur.on&&(cur.address||t.server?.address))};
  }
  const once = key => !done.has(key)&&Boolean(done.add(key));
  // own: the viewer has just clicked something that explains the change
  function update(state,own){
    const now=look(state),was=last,first=!was;
    last={now,me:state?.me?.id??null};
    title(now,state);renderSettings();renderAsk(now,state);
    cupAlerts(state?.cup);
    for(const c of state?.challenges||[])if(!called.has(c.id)){called.add(c.id);tell("join","1v1 challenge",c.from.name+" challenges you for "+c.stake+" SD.");}
    if(!now||now.t.id!==was?.now?.t.id){done=new Set();remindAt=joinAt=0;}
    if(!now){
      const old=was?.now?.t;
      if(!old||old.phase!=="open"||own||!state?.me||was.me!==state.me.id)return null;
      const text=was.now.ready?"You did not press Ready in time, so you lost your seat. Your entry came back.":"Your match was closed. Your entry came back.";
      tell("end","You left the table",text);return text;
    }
    const {t,cur}=now,at=Date.now();
    if(t.private&&t.phase==="open"&&t.notice&&t.notice!==was?.now?.t.notice&&!first)tell("end","Your challenge",t.notice);
    if(now.ready){
      if(!remindAt&&own&&!was?.now&&!document.hidden)remindAt=at;
      if(at-remindAt>=REMIND_MS){remindAt=at;tell("ready","Press Ready","Your table is full. "+t.readyLeft+" s left to press Ready.");}
    }else remindAt=0;
    if(now.join){
      const left=cur.joinLeft;
      const isNew=once("server "+cur.label)|(left!==null&&once("timer "+cur.label));
      if(isNew&&at-joinAt>JOIN_GAP_MS){joinAt=at;tell("join","Join the server",cur.label+(left!==null?": you have "+clock(left)+" to join or you forfeit.":": the server is ready."));}
      else if(left!==null&&left<=LAST_MINUTE&&left>0&&once("late "+cur.label)&&at-joinAt>JOIN_GAP_MS)tell("join",left+" seconds left to join",cur.label+": a player who is not on the server forfeits.");
    }
    if(["complete","error"].includes(t.phase)&&once("over")&&!first){
      if(t.phase==="error")tell("end","Match stopped",t.error||"Entries were refunded.");
      else if(t.result?.won)tell("won","You won",t.result.each+" SD added to your balance.");
      else tell("end","Match finished",t.result?.winners?.length&&!t.result.split?t.result.winners.join(", ")+" won.":"The prize was split.");
    }
    return null;
  }
  // A cup: check-in opens, is about to close, and every match that has a server.
  const cupSaid=new Set(),sayOnce=(key,...words)=>{if(cupSaid.has(key))return;cupSaid.add(key);tell(...words);};
  function cupAlerts(c){
    if(!c)return;
    const m=c.match,left=m?.joinLeft??null;
    if(c.checkin){
      const min=Math.ceil((c.closes-Date.now())/60e3);
      sayOnce("in "+c.code+c.closes,"ready","Cup check-in is open",c.name+": check in within "+min+" min or you lose your seat.");
      if(min<=3)sayOnce("late "+c.code+c.closes,"ready","Check in now",c.name+": "+min+" min left.");
    }else if(m?.state==="joining"&&m.address){
      sayOnce("join "+c.code+m.key,"join","Join the server",c.name+", "+m.label+(m.opponent?" against "+m.opponent.name:"")+(left!==null?": you have "+clock(left)+" to join.":"."));
      if(left!==null&&left<=LAST_MINUTE&&left>0)sayOnce("last "+c.code+m.key,"join",left+" seconds left to join",c.name+": a player who is not on the server loses the match.");
    }
  }
  function title(now,state){
    const call=state?.challenges?.[0];
    let text=call?call.from.name+" challenges you":state?.cup?.checkin?"Check in":state?.cup?.match?.state==="joining"&&state.cup.match.address?"Join the server":state?.cup?.match?.live?.join(" : ")||"";
    if(now){
      const {t,cur}=now,live=cur?.live||t.matches?.find(m=>m.live&&m.state==="live")?.live;
      if(now.ready)text="Press Ready, "+t.readyLeft+" s";
      else if(now.join)text="Join the server"+(cur.joinLeft!==null?", "+clock(cur.joinLeft):"");
      else if(t.phase==="open")text=t.taken+"/"+t.total+" players";
      else if(live)text=live.join(" : ");
      else if(t.phase==="complete")text=t.result?.won?"You won":"Match finished";
    }
    const full=(text?text+" · ":"")+BASE;
    if(document.title!==full)document.title=full;
  }

  /* ---------- settings ---------- */
  function renderSettings(){
    by("setSound").textContent=sound?"On":"Off";by("setSound").setAttribute("aria-pressed",String(sound));
    const n=by("setNotes"),blocked=canNotify&&Notification.permission==="denied";
    n.disabled=!canNotify||blocked;
    n.textContent=!canNotify?"Not supported here":blocked?"Blocked in your browser":notesOn()?"On":"Off";
    n.setAttribute("aria-pressed",String(notesOn()));
  }
  function renderAsk(now,state){
    by("alertAsk").hidden=!(now&&state.me&&canNotify&&!asked&&Notification.permission==="default"&&["open","waiting","playing"].includes(now.t.phase));
  }
  async function allow(){
    notes=true;save("alertNotes","on");
    try{if(canNotify&&Notification.permission==="default")await Notification.requestPermission();}catch{}
    renderSettings();
  }
  function hideAsk(){asked=true;save("alertAsk","no");by("alertAsk").hidden=true;}
  by("setSound").addEventListener("click",()=>{sound=!sound;save("alertSound",sound?"on":"off");renderSettings();if(sound){unlock();setTimeout(()=>play("join"),150);}});
  by("setNotes").addEventListener("click",()=>{if(notesOn()){notes=false;save("alertNotes","off");renderSettings();}else allow();});
  by("alertAskYes").addEventListener("click",async()=>{await allow();hideAsk();});
  by("alertAskNo").addEventListener("click",hideAsk);
  renderSettings();

  // Calls beat() about twice a second, in a hidden tab too.
  function ticker(beat){
    const plain=()=>setInterval(beat,500);
    try{const w=new Worker("/ticker.js");w.onmessage=beat;w.onerror=()=>{w.terminate();plain();};}catch{plain();}
  }
  window.spinAlerts={update,tell,play,ticker,wanted:()=>sound||notesOn()};
})();
