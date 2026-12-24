(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null){if(/\$\d/.test(text))n.append(window.coins(text));else n.textContent=text;}if(cls)n.className=cls;return n;};
 const button=(text,cls,onclick)=>{const b=el("button",text,cls);b.type="button";b.onclick=onclick;return b;};
 const link=(text,cls,href)=>{const a=el("a",text,cls);a.href=href;return a;};
 const money=n=>"$"+Number(n).toLocaleString("en-US",{maximumFractionDigits:2});
 const pct=c=>(c/1000).toFixed(c<1000?2:1)+"%";
 const still=matchMedia("(prefers-reduced-motion: reduce)");
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 let data=null,off=false,at=0,busy=false,stage={pack:null,step:"shut",win:null,note:"",proof:null},sending=null,skinsNote="";

 async function load(){
  if(off)return;
  try{const r=await fetch("/api/packs",{credentials:"same-origin",cache:"no-store"});if(r.status===404){off=true;data=null;}else if(r.ok){data=await r.json();at=Date.now();}}catch{}
  document.documentElement.classList.toggle("has-packs",Boolean(data?.packs.length));
 }
 async function post(path,body){
  const r=await fetch("/api/packs/"+path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});
  const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);
  data=b.view;at=Date.now();window.spinRefresh?.();return b;
 }
 const tone=s=>"r-"+s.rarity.toLowerCase().replace(/\W+/g,"-");
 const pic=(src,cls,now)=>{const i=el("img",undefined,cls);i.src=src;i.alt="";if(!now)i.loading="lazy";return i;};
 const names=n=>{const m=n.match(/^(★ )?(.*?) \| (.*) \((.*?)\)$/);return m?{gun:m[2],skin:m[3].replace(/^[^\x00-\x7f]+ \((.*)\)$/,"$1"),wear:m[4]}:{gun:n,skin:n,wear:""};};
 function tile(s){
  const li=el("li",undefined,"sk-tile "+tone(s)),n=names(s.name),box=el("span",undefined,"sk-name");
  box.append(el("b",n.skin),el("small",n.gun+", "+n.wear));
  li.append(pic(s.image),box,el("b",money(s.value),"sk-value"));return li;
 }

 function card(p){
  const a=link(undefined,"pk-card pk-scene pk-"+p.id,"#/packs/"+p.id),best=p.skins[0],t=el("span",undefined,"pk-tag");
  t.append(el("b",p.name,"pk-name"),el("small","Best "+money(best.value)),el("span",money(p.price),"pk-price"));
  a.append(pic("/assets/packs/"+p.id+"-s.webp","pk-img"),pic(best.image,"pk-best"),t);
  a.setAttribute("aria-label",p.name+" pack, "+p.price+" SD, best skin "+best.value+" SD");return a;
 }
 let homeKey=by("packGrid").dataset.key||"";
 function home(){
  const key=JSON.stringify(data?.packs.map(p=>[p.id,p.price])??[]);
  by("packsHome").hidden=!data?.packs.length;
  if(key===homeKey)return;homeKey=key;
  by("packGrid").replaceChildren(...(data?.packs||[]).map(card));
 }

 function inside(p){
  const sec=el("section",undefined,"pk-inside"),head=el("div",undefined,"pk-head"),ul=el("ul",undefined,"sk-tiles");
  head.append(el("h2","Inside the "+p.name+" pack"));
  for(const s of p.skins){const li=tile(s);li.append(el("span",pct(s.chance),"sk-chance"));if(stage.win?.name===s.name)li.classList.add("got");ul.append(li);}
  sec.append(head,ul,el("p",money(Math.round(p.average*100)/100)+" back on average. Most packs give less than they cost. 18+","pk-fine"),fairness(p));return sec;
 }
 function fairness(p){
  const d=el("details",undefined,"pk-fair");d.append(el("summary","Is it fair?"));
  d.append(el("p","The pack is decided by a secret number we lock in before you open it. Below is its fingerprint (SHA-256). After opening you see the number itself. The skin is HMAC-SHA256(number, \""+p.id+"\"): the first 6 bytes, modulo 100,000, counted down the list from the top."));
  if(data.next)d.append(el("small","Next fingerprint"),el("code",data.next));
  if(stage.proof)d.append(el("small","Your last pack"),el("code",stage.proof.seed),el("small","Its result, 0 to 99,999"),el("code",String(stage.proof.roll)));
  return d;
 }
 function panel(p){
  const box=el("div",undefined,"pk-panel"),s=stage.win;
  if(stage.step!=="open"||!s){
   if(stage.note)box.append(el("p",stage.note,"pk-note"));
   box.append(data.balance===null?link("Sign in with Steam","pk-go","/auth/steam"):again(p,"pk-go",true));return box;
  }
  const n=names(s.name),acts=el("div",undefined,"pk-acts");
  box.append(el("h1",n.skin,"pk-won"),el("p",n.gun+", "+n.wear,"pk-gun"));
  if(stage.note)box.append(el("p",stage.note,"pk-note"));
  if(stage.sold||stage.kept){
   const go=link("Play CS2","pk-ghost","#/");go.onclick=()=>setTimeout(()=>by("config").scrollIntoView({block:"center"}),150);
   acts.append(again(p,"pk-go"),stage.kept?link("My skins","pk-ghost","#/skins"):go);
  }else acts.append(button("Sell for "+money(s.value),"pk-go",()=>sell(s)),button("Keep it","pk-ghost",()=>{stage.kept=true;stage.note="Saved in My skins.";draw();}));
  box.append(acts);return box;
 }
 function again(p,cls,first){
  if(data.balance<p.price)return data.wallet?link("Deposit to open","pk-go"===cls?cls:"pk-ghost","/wallet"):Object.assign(button("You need "+money(p.price)+" to open this",cls,()=>{}),{disabled:true});
  return Object.assign(button((first?"Open for ":"Open another for ")+money(p.price),cls,()=>open(p.id)),{disabled:busy});
 }
 function draw(){
  const view=by("packView"),id=location.hash.slice(8),p=data?.packs.find(x=>x.id===id);
  if(view.hidden)return;
  if(stage.pack!==id)stage={pack:id,step:"shut",win:null,note:"",proof:null};
  if(!p){view.replaceChildren(el("p",data||off?"That pack is not on sale right now.":"Loading the pack","muted"),link("All packs","pk-ghost","#/"));return;}
  const st=el("div",undefined,"pk-stage pk-scene pk-"+p.id+" "+stage.step),src="url(/assets/packs/"+p.id+".webp)",fair=view.querySelector(".pk-fair")?.open;
  if(stage.win){
   st.classList.add(tone(stage.win));const w=pic(stage.win.image,"pk-win",true);w.alt=stage.win.name;st.append(el("i",undefined,"pk-rays"),w);
  }else{
   const bag=button(undefined,"pk-bag",()=>{if(!busy&&data.balance>=p.price)open(p.id);});bag.setAttribute("aria-label","Open the "+p.name+" pack");
   bag.disabled=busy||!(data.balance>=p.price);
   for(const c of ["pk-body","pk-top"]){const i=el("span",undefined,c);i.style.backgroundImage=src;bag.append(i);}
   const out=el("div",undefined,"pk-burst");out.append(...p.skins.slice(0,4).map(s=>pic(s.image,"",true)));
   const word=el("h1",p.name,"pk-word");word.style.setProperty("--n",p.name.length);st.append(word,out,bag);
  }
  st.append(panel(p));
  const others=el("div",undefined,"pk-grid pk-others");others.append(...data.packs.filter(x=>x.id!==id).map(card));
  const bar=el("div",undefined,"pk-bar");bar.append(link("All packs","pk-back","#/"));if(data.balance!==null)bar.append(el("span","You have "+money(data.balance)));
  view.replaceChildren(bar,st,inside(p),others);if(fair)view.querySelector(".pk-fair").open=true;
 }
 // The skins rolling past are picked with the pack's real chances, so the reel does not promise more than the pack does.
 function reel(p,win){
  const any=()=>{let r=Math.random()*1e5;return p.skins.find(s=>(r-=s.chance)<0)||p.skins[0];},at=38;
  const box=el("div",undefined,"pk-reel"),row=el("div",undefined,"pk-row");
  for(let i=0;i<at+6;i++){const s=i===at?win:any(),c=el("span",undefined,"pk-cell "+tone(s));c.append(pic(s.image,"",true));row.append(c);}
  box.append(row);
  const run=()=>new Promise(done=>{
   const cell=row.children[at],x=box.clientWidth/2-cell.offsetLeft-cell.offsetWidth*(.2+Math.random()*.6);
   const a=row.animate([{transform:"translateX(0)"},{transform:"translateX("+x+"px)"}],{duration:4600,easing:"cubic-bezier(.08,.72,.12,1)",fill:"forwards"});
   a.onfinish=()=>{cell.classList.add("hit");setTimeout(done,550);};box.onclick=()=>a.finish();
  });
  return {box,run};
 }
 async function open(id){
  if(busy)return;busy=true;
  const p=data.packs.find(x=>x.id===id);stage={pack:id,step:"shut",win:null,note:"",proof:null};draw();
  const st=document.querySelector(".pk-stage"),box=st.getBoundingClientRect();st.classList.add("shake");
  if(box.top<0||box.bottom>innerHeight)st.scrollIntoView({block:"start",behavior:still.matches?"auto":"smooth"});
  let got=null;
  try{
   const [r]=await Promise.all([post("open",{pack:id,rev:p.rev,next:data.next}),wait(still.matches?0:700)]);got=r;
   await Promise.race([Promise.all([...new Set([r.skin.image,...p.skins.map(s=>s.image)])].map(u=>{const i=new Image();i.src=u;return i.decode().catch(()=>{});})),wait(2500)]);
   if(st.isConnected&&!still.matches){
    st.classList.replace("shake","tear");await wait(600);
    if(st.isConnected){const r2=reel(p,r.skin);st.append(r2.box);st.classList.add("rolling");await Promise.race([r2.run(),wait(6500)]);}
   }
  }catch(e){if(!got){await load();stage.note=e.message;}}
  finally{
   if(got&&stage.pack===id){stage.win=got.skin;stage.proof=got.proof;stage.step="open";}
   busy=false;draw();by("packSay").textContent=got?"You got "+got.skin.name+", worth "+got.skin.value+" SD":stage.note;
  }
 }
 async function sell(s){
  if(busy)return;busy=true;
  try{const r=await post("sell",{id:s.id});stage.sold=true;stage.note=money(r.value)+" added, you have "+money(data.balance);}catch(e){stage.note=e.message;}
  finally{busy=false;draw();}
 }

 const STATUS={asked:"Waiting for approval",sending:"On its way. Check your Steam trade offers."};
 async function skinAct(path,body,done){
  if(busy)return;busy=true;skinsNote="";
  try{const r=await post(path,body);skinsNote=done?done(r):"";sending=null;}catch(e){skinsNote=e.message;}
  finally{busy=false;skins();}
 }
 function skins(){
  const view=by("skinsView");if(view.hidden)return;
  if(sending&&view.contains(document.activeElement)&&document.activeElement.tagName==="INPUT"&&!busy&&!skinsNote)return;
  const list=data?.skins||[],head=el("div",undefined,"pk-head");
  head.append(el("h1","My skins"),el("b",list.length?money(list.reduce((n,s)=>n+s.value,0)):""));
  const out=[head];
  if(skinsNote)out.push(el("p",skinsNote,"pk-note"));
  if(!list.length)out.push(el("p","Skins you keep show up here.","muted"),link("Open a pack","pk-go short","#/"));
  const ul=el("ul",undefined,"sk-tiles mine");
  for(const s of list){
   const li=tile(s);
   if(s.note)li.append(el("p",s.note,"pk-note"));
   const acts=el("div",undefined,"sk-acts");
   if(s.status==="owned"){
    acts.append(button("Sell","pk-go",()=>skinAct("sell",{id:s.id},r=>money(r.value)+" added to your balance.")));
    if(data.delivery)acts.append(button("Send to Steam","pk-ghost",()=>{sending=sending===s.id?null:s.id;skinsNote="";skins();}));
   }else{
    acts.append(el("span",STATUS[s.status],"muted"));
    if(s.status==="asked")acts.append(button("Stop","pk-ghost",()=>skinAct("cancel",{id:s.id})));
   }
   li.append(acts);
   if(sending===s.id){
    const f=el("form",undefined,"sk-send"),l=el("label","Your Steam trade link"),i=el("input");i.type="url";i.required=true;i.value=data.tradeUrl||"";i.placeholder="https://steamcommunity.com/tradeoffer/new/?partner=";l.append(i);
    const a=link("Find it on Steam","sk-find","https://steamcommunity.com/my/tradeoffers/privacy");a.target="_blank";a.rel="noopener noreferrer";
    f.append(l,a,Object.assign(button("Send this skin","pk-go"),{type:"submit"}));
    f.onsubmit=e=>{e.preventDefault();skinAct("send",{id:s.id,tradeUrl:i.value},()=>"We check it, then the seller sends you a Steam trade offer.");};li.append(f);
   }
   ul.append(li);
  }
  if(list.length&&!data.delivery)out.push(el("p","Sending skins to Steam opens when SpinCounter leaves testing.","muted"));
  view.replaceChildren(...out,ul);
 }

 let shown="",who;
 window.spinPacks={
  async show(route,me){
   const key=route+location.hash,moved=key!==shown||me!==who;shown=key;who=me;
   if(moved){skinsNote="";sending=null;}
   if(!off&&(!data||moved||Date.now()-at>60e3)&&!busy){const first=!data;if(first)draw();await load();home();draw();skins();if(first)window.spinRefresh?.();}
  },
 };
})();
