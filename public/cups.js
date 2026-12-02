"use strict";
// ---- SHA-256 (works from a local file too) ----
function sha256(text){
 const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
 const bytes=[...new TextEncoder().encode(text)],len=bytes.length*8;
 bytes.push(0x80);while(bytes.length%64!==56)bytes.push(0);
 for(let i=7;i>=0;i--)bytes.push(Math.floor(len/2**(i*8))&255);
 let h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
 const r=(x,n)=>(x>>>n)|(x<<(32-n));
 for(let o=0;o<bytes.length;o+=64){
  const w=new Array(64);
  for(let i=0;i<16;i++)w[i]=(bytes[o+i*4]<<24)|(bytes[o+i*4+1]<<16)|(bytes[o+i*4+2]<<8)|bytes[o+i*4+3];
  for(let i=16;i<64;i++){const s0=r(w[i-15],7)^r(w[i-15],18)^(w[i-15]>>>3),s1=r(w[i-2],17)^r(w[i-2],19)^(w[i-2]>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)|0;}
  let [a,b,c,d,e,f,g,k]=h;
  for(let i=0;i<64;i++){
   const t1=(k+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+K[i]+w[i])|0,t2=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))|0;
   k=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;
  }
  h=h.map((v,i)=>(v+[a,b,c,d,e,f,g,k][i])|0);
 }
 return h.map(v=>(v>>>0).toString(16).padStart(8,"0")).join("");
}

// ---- the game ----
// What the six cups hold, as multiples of the entry: 300, 300, 300, 300, 400, 500 at the 100 entry.
const TIMES=[3,3,3,3,4,5];
const ENTRIES=[10,50,100];
let entry=100,seed="",commit="",arrangement=[],slotOf=[],picked=null,phase="ready"; // ready -> shuffling -> pick -> confirm -> revealed
const $=id=>document.getElementById(id);
const money=n=>Math.floor(n)+" ₾";

// Which slot holds which prize: a fair shuffle driven by the secret.
function arrange(secret){
 const cups=[...TIMES];let n=0,pool=[];
 const next=()=>{if(!pool.length){const hex=sha256(secret+":"+n++);for(let i=0;i<64;i+=8)pool.push(parseInt(hex.slice(i,i+8),16));}return pool.shift();};
 for(let i=cups.length-1;i>0;i--){
  const range=i+1,limit=Math.floor(0x100000000/range)*range;let x;
  do x=next();while(x>=limit);
  const j=x%range;[cups[i],cups[j]]=[cups[j],cups[i]];
 }
 return cups;
}
function newRound(){
 const b=new Uint8Array(32);crypto.getRandomValues(b);
 seed=[...b].map(x=>x.toString(16).padStart(2,"0")).join("");
 commit=sha256(seed);arrangement=arrange(seed);
 slotOf=[0,1,2,3,4,5];picked=null;phase="ready";
 $("commit").textContent=commit;$("seed").textContent="გაიხსნება არჩევის შემდეგ";
 buildTable();render();
}

const CUP='<svg viewBox="0 0 80 100" aria-hidden="true">'+
 '<ellipse class="shadow" cx="40" cy="92" rx="36" ry="6" fill="url(#cupShade)"/>'+
 '<g class="shell">'+
 '<path d="M21 14 L59 14 L71 80 A31 7 0 0 1 9 80 Z" fill="url(#cupBody)"/>'+
 '<path d="M11 70 L69 70 L71 80 A31 7 0 0 1 9 80 Z" fill="url(#cupRim)"/>'+
 '<path d="M12.6 62 A28 5 0 0 0 67.4 62" fill="none" stroke="#000" stroke-opacity=".22" stroke-width="1.2"/>'+
 '<path d="M15.5 44 A25 4.5 0 0 0 64.5 44" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="1.1"/>'+
 '<path d="M31 18 L26 66" stroke="#fff" stroke-opacity=".38" stroke-width="3.5" stroke-linecap="round"/>'+
 '<ellipse cx="40" cy="14" rx="19" ry="4.2" fill="url(#cupTop)"/>'+
 '<ellipse cx="40" cy="14" rx="19" ry="4.2" fill="none" stroke="#000" stroke-opacity=".25"/></g></svg>';

let cupEls=[];
function buildTable(){
 const box=$("slots");box.replaceChildren();
 for(let s=0;s<6;s++){
  const slot=document.createElement("div");slot.className="slot";
  const no=document.createElement("span");no.className="no";no.textContent=s+1;slot.append(no);
  box.append(slot);
 }
 cupEls=[0,1,2,3,4,5].map(c=>{
  const b=document.createElement("button");b.type="button";b.className="cup";b.innerHTML=CUP;
  b.addEventListener("click",()=>choose(slotOf[c]));
  box.append(b);return b;
 });
 place();
}
// Put every cup over its slot.
function place(){
 const box=$("slots"),base=box.getBoundingClientRect(),slots=box.querySelectorAll(".slot");
 cupEls.forEach((b,c)=>{
  const r=slots[slotOf[c]].getBoundingClientRect();
  b.style.setProperty("--w",r.width+"px");
  b.style.transform="translate("+(r.left-base.left)+"px,"+(r.top-base.top)+"px)";
 });
}
new ResizeObserver(()=>place()).observe(document.getElementById("slots"));

const wait=ms=>new Promise(r=>setTimeout(r,matchMedia("(prefers-reduced-motion:reduce)").matches?0:ms));
// A show only: the contents were sealed before the first move.
async function shuffle(){
 phase="shuffling";render();
 for(let k=0;k<12;k++){
  const a=Math.floor(Math.random()*6);let b=Math.floor(Math.random()*5);if(b>=a)b++;
  [slotOf[a],slotOf[b]]=[slotOf[b],slotOf[a]];place();await wait(190);
 }
 phase="pick";render();
}
function choose(slot){
 if(phase!=="pick"&&phase!=="confirm")return;
 picked=slot;phase="confirm";render();
}
async function reveal(){
 phase="revealed";$("seed").textContent=seed;
 const box=$("slots"),slots=box.querySelectorAll(".slot");
 slots.forEach((el,s)=>{
  const chip=document.createElement("span");chip.className="chip"+(arrangement[s]===Math.max(...TIMES)?" top":"");
  chip.textContent=money(entry*arrangement[s]);el.append(chip);
 });
 render();
 for(let s=0;s<6;s++){const c=slotOf.indexOf(s);cupEls[c].classList.add("lift");await wait(140);}
}

function render(){
 $("entry").replaceChildren(...ENTRIES.map(n=>{
  const b=document.createElement("button");b.type="button";b.textContent=n+" ₾";
  b.setAttribute("aria-pressed",String(n===entry));b.disabled=phase!=="ready";
  b.addEventListener("click",()=>{entry=n;render();});return b;
 }));
 $("prizes").replaceChildren(...TIMES.map(t=>{const s=document.createElement("span");s.className="prize"+(t===Math.max(...TIMES)?" top":"");s.textContent=money(entry*t);return s;}));
 cupEls.forEach((b,c)=>{
  const s=slotOf[c];
  b.disabled=!(phase==="pick"||phase==="confirm");
  b.classList.toggle("picked",picked===s);
  b.setAttribute("aria-label","ჭიქა "+(s+1)+(picked===s?", შენი არჩევანი":""));
 });
 const acts=[];
 const btn=(text,fn,primary)=>{const b=document.createElement("button");b.type="button";b.className="btn"+(primary?" primary":"");b.textContent=text;b.addEventListener("click",fn);acts.push(b);return b;};
 const st=$("status");st.className="status";
 if(phase==="ready"){st.textContent="ჭიქებში დევს: "+TIMES.map(t=>money(entry*t)).join(", ")+". დააჭირე „არევა“.";btn("არევა",shuffle,true);}
 else if(phase==="shuffling"){st.textContent="ჭიქები ირევა…";btn("არევა",()=>{},true).disabled=true;}
 else if(phase==="pick"){st.textContent="აირჩიე ერთი ჭიქა.";}
 else if(phase==="confirm"){st.textContent="დარწმუნებული ხარ? ჭიქა "+(picked+1)+".";btn("კი, Ready",reveal,true);btn("შევცვლი",()=>{picked=null;phase="pick";render();});}
 else{
  const prize=entry*arrangement[picked];
  st.textContent="შენს ჭიქაში ("+(picked+1)+") იყო "+money(prize)+". თუ ფინალს მოიგებ, ეს არის შენი პრიზი.";
  if(arrangement[picked]===Math.max(...TIMES))st.classList.add("win");
  btn("ახალი რაუნდი",newRound,true);
 }
 $("actions").replaceChildren(...acts);
}
newRound();
