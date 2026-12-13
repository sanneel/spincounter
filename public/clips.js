"use strict";
// Active banners loop automatically. Cards play on interaction (see CLIPS.md).
// The picture stays until a clip file exists and has started to play.
// Mouse: plays while the pointer or keyboard focus is on the card, rewinds when it leaves.
// Touch: plays while the card is well inside the screen. Reduced motion: never plays.
(()=>{
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const mouse=matchMedia("(hover: hover) and (pointer: fine)");
  let have=null;
  const hosts=new Set(), byTrigger=new WeakMap();
  const seen=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
    for(const e of entries){const host=byTrigger.get(e.target);if(!host||!hosts.has(host))continue;
      if(e.isIntersecting&&(host._banner||e.intersectionRatio>=.6))play(host);else stop(host);}
  },{threshold:[0,.6]}):null;

  function video(host){
    const name=host.dataset.clip,ext=have&&have[name];
    if(!ext)return null;
    let v=host.querySelector(":scope>video.clip");
    if(!v){
      v=document.createElement("video");
      v.className="clip";v.muted=true;v.defaultMuted=true;v.loop=true;v.playsInline=true;v.preload="none";
      v.disablePictureInPicture=true;v.setAttribute("aria-hidden","true");v.setAttribute("tabindex","-1");
      v.src="/assets/clips/"+name+"."+ext+(name==="banner-ignition"?"?v=loop-3":"");
      v.addEventListener("playing",()=>{if(host._clipWanted)host.classList.add("clip-on");});
      v.addEventListener("error",()=>{host.classList.remove("clip-on");v.remove();delete have[name];});
      host.prepend(v);
    }
    return v;
  }
  function play(host){
    // hidden banner slides and a page under the open menu are inert: they never play
    if(document.hidden||reduce.matches||!host.isConnected||host.closest("[inert]"))return;
    const v=video(host);if(!v)return;
    host._clipWanted=true;
    v.play().catch(()=>{});
  }
  function stop(host){
    host._clipWanted=false;host.classList.remove("clip-on");
    const v=host.querySelector(":scope>video.clip");
    if(v&&!v.paused){v.pause();}
    if(v&&v.readyState)v.currentTime=0;
  }
  // host: the picture the clip covers; trigger: what is hovered (the whole card)
  function attach(host,name,trigger=host){
    if(!name)return;
    // forget cards that left the page (a new card is built before it is placed, so give it a moment)
    const now=Date.now();
    for(const h of hosts)if(!h.isConnected&&now-h._clipAt>2000){hosts.delete(h);if(seen)seen.unobserve(h._clipTrigger);}
    host.dataset.clip=name;host._clipTrigger=trigger;host._clipAt=now;hosts.add(host);
    host._banner=name.startsWith("banner-");
    byTrigger.set(trigger,host);
    if(host._banner){recheck(trigger);return;}
    trigger.addEventListener("pointerenter",e=>{if(e.pointerType==="mouse")play(host);});
    trigger.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse")stop(host);});
    trigger.addEventListener("focusin",()=>play(host));
    trigger.addEventListener("focusout",e=>{if(!trigger.contains(e.relatedTarget))stop(host);});
    if(seen&&!mouse.matches)seen.observe(trigger);
  }
  // the server's list of clips: {name: "mp4" | "webm"}
  function set(list){
    if(have)return;
    have={...(list||{})};
    for(const h of hosts)recheck(h._clipTrigger);
  }
  // Reobserve after changing slides, the menu, or motion preferences.
  function recheck(trigger){
    const host=byTrigger.get(trigger);
    if(!host)return;
    seen?.unobserve(trigger);
    if(document.hidden||reduce.matches||trigger.closest("[inert]")){stop(host);return;}
    if(host._banner||!mouse.matches){
      if(seen)seen.observe(trigger);
      else if(host._banner)play(host);
    }
  }
  function refresh(){for(const h of hosts)if(h.isConnected)recheck(h._clipTrigger);}
  reduce.addEventListener("change",refresh);
  document.addEventListener("visibilitychange",refresh);
  window.spinClips={attach,set,stop,recheck,refresh};
})();
