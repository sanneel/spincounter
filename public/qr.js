// QR codes for payment addresses (deposit.js). Drawn here, so no address is sent to another site.
// Byte mode, error correction M, versions 1 to 5: up to 84 characters.
(()=>{
 "use strict";
 // per version: data bytes, correction bytes per block, blocks
 const SIZES=[[16,10,1],[28,16,1],[44,26,1],[64,18,2],[86,24,2]];
 const MASKS=[(x,y)=>(x+y)%2,(x,y)=>y%2,x=>x%3,(x,y)=>(x+y)%3,(x,y)=>((x/3|0)+(y/2|0))%2,(x,y)=>x*y%2+x*y%3,(x,y)=>(x*y%2+x*y%3)%2,(x,y)=>((x+y)%2+x*y%3)%2];
 const EXP=[],LOG=[];for(let i=0,x=1;i<255;i++){EXP[i]=x;LOG[x]=i;x<<=1;if(x>255)x^=0x11d;}
 const mul=(a,b)=>a&&b?EXP[(LOG[a]+LOG[b])%255]:0;
 function correction(data,n){
  let gen=[1];
  for(let i=0;i<n;i++){const next=[...gen,0];gen.forEach((g,j)=>{next[j+1]^=mul(g,EXP[i]);});gen=next;}
  const rest=[...data,...Array(n).fill(0)];
  for(let i=0;i<data.length;i++){const k=rest[i];if(k)gen.forEach((g,j)=>{rest[i+j]^=mul(g,k);});}
  return rest.slice(data.length);
 }
 function words(bytes,[room,ec,blocks]){
  const n=bytes.length,all=[0x40|n>>4];
  for(let i=0;i<=n;i++)all.push(((i?bytes[i-1]:n)&15)<<4|(i<n?bytes[i]>>4:0));
  for(let i=0;all.length<room;i++)all.push(i%2?17:236);
  const len=room/blocks,parts=Array.from({length:blocks},(_,i)=>all.slice(i*len,i*len+len)),extra=parts.map(p=>correction(p,ec)),out=[];
  for(let i=0;i<len;i++)for(const p of parts)out.push(p[i]);
  for(let i=0;i<ec;i++)for(const p of extra)out.push(p[i]);
  return out;
 }
 // fewer long runs and solid squares are easier to scan
 function noise(m){
  const n=m.length;let score=0;
  for(const at of [(a,b)=>m[a][b],(a,b)=>m[b][a]])for(let a=0;a<n;a++)for(let b=1,run=1;b<=n;b++){if(b<n&&at(a,b)===at(a,b-1))run++;else{if(run>4)score+=run-2;run=1;}}
  for(let y=1;y<n;y++)for(let x=1;x<n;x++)if(m[y][x]===m[y-1][x]&&m[y][x]===m[y][x-1]&&m[y][x]===m[y-1][x-1])score+=3;
  return score;
 }
 // rows of 0 and 1
 function cells(text){
  const bytes=[...new TextEncoder().encode(text)],v=SIZES.findIndex(s=>bytes.length+2<=s[0]);
  if(v<0)throw new Error("Too long for a QR code");
  const n=21+4*v,m=Array.from({length:n},()=>Array(n).fill(null)),set=(x,y,on)=>{if(x>=0&&y>=0&&x<n&&y<n)m[y][x]=on?1:0;};
  const square=(cx,cy,r,rings)=>{for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)set(cx+x,cy+y,rings.includes(Math.max(Math.abs(x),Math.abs(y))));};
  for(let i=8;i<n-8;i++){set(i,6,i%2===0);set(6,i,i%2===0);}
  for(const [x,y] of [[3,3],[n-4,3],[3,n-4]])square(x,y,4,[0,1,3]);
  if(v)square(n-7,n-7,2,[0,2]);
  // the mask number, written twice
  const format=mask=>{
   let r=mask<<10;for(let i=14;i>9;i--)if(r>>i&1)r^=0x537<<i-10;
   const bits=(mask<<10|r)^0x5412,bit=i=>bits>>i&1;
   for(let i=0;i<15;i++){
    if(i<8){set(8,i<6?i:i+1,bit(i));set(n-1-i,8,bit(i));}
    else{set(i===8?7:14-i,8,bit(i));set(8,n-15+i,bit(i));}
   }
   set(8,n-8,1);
  };
  format(0);
  const data=words(bytes,SIZES[v]),free=[];
  for(let right=n-1,up=true;right>0;right-=2,up=!up){
   if(right===6)right--;
   for(let i=0;i<n;i++)for(const x of [right,right-1]){const y=up?n-1-i:i;if(m[y][x]===null)free.push([x,y]);}
  }
  let best=null,low=Infinity;
  MASKS.forEach((flip,mask)=>{
   format(mask);
   free.forEach(([x,y],i)=>{m[y][x]=(data[i>>3]>>7-i%8&1)^(flip(x,y)?0:1);});
   const score=noise(m);if(score<low){low=score;best=m.map(r=>[...r]);}
  });
  return best;
 }
 // four empty cells around the code belong to it: scanners need them
 function draw(text){
  const rows=cells(text),n=rows.length+8,make=(tag,o)=>{const e=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const k in o)e.setAttribute(k,o[k]);return e;};
  const svg=make("svg",{viewBox:`0 0 ${n} ${n}`,"shape-rendering":"crispEdges",role:"img","aria-label":"QR code with the address"});
  svg.append(make("path",{fill:"#fff",d:`M0 0h${n}v${n}H0z`}),make("path",{fill:"#000",d:rows.map((r,y)=>r.map((c,x)=>c?`M${x+4} ${y+4}h1v1h-1z`:"").join("")).join("")}));
  return svg;
 }
 window.spinQr={cells,draw};
})();
