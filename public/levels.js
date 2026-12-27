// FACEIT's skill level badge: a black dial whose arc fills with the level, and the number in the middle.
// faceitLevel(7) → an <svg>. Its size comes from the CSS around it. Load it before the page's own scripts.
(()=>{
 "use strict";
 const NS="http://www.w3.org/2000/svg";
 // where each level's arc ends, in degrees; every arc starts at 130 (lower left) and the dial closes at 410
 const END=[147,160,180,225,270,302,325,360,385,410];
 const COLOR=n=>n>=10?"#e80029":n>=8?"#ff6c20":n>=4?"#ffcd25":n>=2?"#47e36e":"#ddd";
 // the digits as strokes in a 4.6 × 7.1 box
 const DIGIT={
  0:"M1.2 0H3.4Q4.6 0 4.6 1.2V5.9Q4.6 7.1 3.4 7.1H1.2Q0 7.1 0 5.9V1.2Q0 0 1.2 0Z",
  1:"M1 1.5L3 .2V8",
  2:"M.1 0H3.2Q4.5 0 4.5 1.3V2Q4.5 2.9 3.7 3.6L.7 6.2V7.1H4.9",
  3:"M0 0H3.3Q4.5 0 4.5 1.2V2.4Q4.5 3.5 3.4 3.5H1M3.4 3.5Q4.6 3.5 4.6 4.7V5.9Q4.6 7.1 3.4 7.1H0",
  4:"M2.5 -.7L.2 5.1H5.4M3.9 2.5V8",
  5:"M4.6 0H.5V3.1H3.3Q4.5 3.1 4.5 4.3V5.9Q4.5 7.1 3.3 7.1H0",
  6:"M4.2 0H2.2Q0 0 0 2.2V5.9Q0 7.1 1.2 7.1H3.4Q4.6 7.1 4.6 5.9V4.4Q4.6 3.2 3.4 3.2H0",
  7:"M-.2 0H4.4L1.5 8",
  8:"M1.4 0H3.2Q4.4 0 4.4 1.2V2.3Q4.4 3.4 3.3 3.4H1.3Q.2 3.4 .2 2.3V1.2Q.2 0 1.4 0ZM1.3 3.4Q0 3.4 0 4.7V5.9Q0 7.1 1.2 7.1H3.4Q4.6 7.1 4.6 5.9V4.7Q4.6 3.4 3.3 3.4",
  9:"M.4 7.1H2.4Q4.6 7.1 4.6 4.9V1.2Q4.6 0 3.4 0H1.2Q0 0 0 1.2V2.7Q0 3.9 1.2 3.9H4.6"};
 const at=deg=>{const a=deg*Math.PI/180;return (19+13.2*Math.cos(a)).toFixed(2)+" "+(19+13.2*Math.sin(a)).toFixed(2);};
 const arc=end=>"M"+at(130)+"A13.2 13.2 0 "+(end-130>180?1:0)+" 1 "+at(end);
 window.faceitLevel=n=>{
  const svg=document.createElementNS(NS,"svg"),color=COLOR(n);
  svg.setAttribute("viewBox","0 0 38 38");svg.setAttribute("class","fc-lvl");svg.setAttribute("role","img");svg.setAttribute("aria-label","FACEIT level "+n);
  const add=(tag,attrs)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);svg.append(e);};
  const line=(d,stroke,width,move)=>add("path",{d,stroke,"stroke-width":width,fill:"none",...(move&&{transform:move})});
  add("circle",{cx:19,cy:19,r:19,fill:"#131213"});
  line(arc(410),"#242324",4.1);line(arc(END[n-1]),color,4.1);
  const digits=[...String(n)],step=6.7,left=19-(digits.length*step-2.1)/2;
  digits.forEach((d,i)=>line(DIGIT[d],color,1.8,"translate("+(left+i*step-(n===1?.4:0)).toFixed(2)+" 15.2)"));
  return svg;
 };
})();
