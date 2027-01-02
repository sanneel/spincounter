"use strict";
// The partner program page: banner previews, and the buttons that lead to the dashboard.
(()=>{
 const all=sel=>[...document.querySelectorAll(sel)];
 const still=matchMedia("(prefers-reduced-motion: reduce)").matches;
 const play=v=>{v.play().catch(()=>{});};

 // Previews play only while they are on screen, and not at all for visitors who asked for less motion.
 if(!still&&"IntersectionObserver" in window){
  const seen=new IntersectionObserver(list=>{for(const x of list)x.isIntersecting?play(x.target):x.target.pause();},{threshold:.25});
  all("[data-play]").forEach(v=>seen.observe(v));
 }
 // Sound: one banner at a time, from its first frame.
 const sounds=all(".sound").map(b=>({b,v:b.closest("[data-banner]").querySelector("video")}));
 function mute(x){x.v.muted=true;x.b.setAttribute("aria-pressed","false");x.b.textContent="Sound";if(still)x.v.pause();}
 for(const x of sounds)x.b.onclick=()=>{
  if(!x.v.muted)return mute(x);
  sounds.forEach(mute);x.v.muted=false;x.v.currentTime=0;x.b.setAttribute("aria-pressed","true");x.b.textContent="Mute";play(x.v);
 };

 const login=new URLSearchParams(location.search).get("login");
 if(login){const e=document.getElementById("error");e.textContent=login==="denied"?"This Steam account can’t sign in here yet.":"Steam sign-in did not work. Try again.";e.hidden=false;history.replaceState(null,"",location.pathname);}

 const size=n=>n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+" MB":Math.round(n/1e3)+" KB";
 fetch("/api/partners",{headers:{accept:"application/json"}}).then(r=>r.ok?r.json():null).then(d=>{
  if(!d)return;
  for(const b of d.banners)for(const kind of ["mov","mp4"]){const a=document.querySelector('[data-banner="'+b.id+'"] [data-file="'+kind+'"]');if(!a)continue;if(!b[kind]){a.hidden=true;continue;}const s=document.createElement("small");s.textContent=size(b[kind].size);a.append(s);}
  all("[data-share]").forEach(n=>{n.textContent=d.program.share;});
  all("[data-player-bonus]").forEach(n=>{n.textContent=d.playerBonus;});
  all("[data-min-payout]").forEach(n=>{n.textContent=(d.program.minPayout/100).toLocaleString("en-US",{maximumFractionDigits:2});});
  if(!d.me)return;
  all("[data-enter],[data-apply]").forEach(a=>{a.href="/partners/dashboard";});
  all("[data-enter]").forEach(a=>{a.textContent="Dashboard";});
  all("[data-apply]").forEach(a=>{a.textContent=d.me.status&&d.me.status!=="declined"?"Open dashboard":"Apply";});
 }).catch(()=>{});
})();
