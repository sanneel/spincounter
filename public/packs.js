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
 const skinArt=s=>{const f=el("span",null,"sk-art r-"+s.rarity.toLowerCase().replace(/\W+/g,"-")),i=el("img");i.src=s.image;i.alt="";i.loading="lazy";f.append(i);return f;};
 const names=n=>{const m=n.match(/^(★ )?(.*?) \| (.*) \((.*?)\)$/);return m?{gun:m[2],skin:m[3],wear:m[4]}:{gun:n,skin:n,wear:""};};

 function card(p){
  const a=link(undefined,"pk-card pk-"+p.id,"#/packs/"+p.id),i=el("img",undefined,"pk-img"),t=el("span",undefined,"pk-tag");
  i.src="/assets/packs/"+p.id+".webp";i.alt="";t.append(el("b",p.name),el("span",money(p.price)));a.append(i,t);
  a.setAttribute("aria-label",p.name+" pack, "+p.price+" SD");return a;
 }
 let homeKey="";
 function home(){
  const key=JSON.stringify(data?.packs.map(p=>[p.id,p.price])??[]);
  by("packsHome").hidden=!data?.packs.length;
  if(key===homeKey)return;homeKey=key;
  by("packGrid").replaceChildren(...(data?.packs||[]).map(card));
 }

 function chances(p){
  const ul=el("ul",undefined,"sk-list");
  for(const s of p.skins){
   const li=el("li"),n=names(s.name),box=el("span",undefined,"sk-name");
   box.append(el("b",n.skin),el("small",n.gun+", "+n.wear));
   const right=el("span",undefined,"sk-num");right.append(el("b",money(s.value)),el("small",pct(s.chance)));
   li.append(skinArt(s),box,right);ul.append(li);
  }
  return ul;
 }
 function fairness(p){
  const d=el("details",undefined,"pk-fair");d.append(el("summary","Is it fair?"));
  d.append(el("p","The pack is decided by a secret number we lock in before you open it. Below is its fingerprint (SHA-256). After opening you see the number itself. The skin is HMAC-SHA256(number, \""+p.id+"\"): the first 6 bytes, modulo 100,000, counted down the list from the top."));
  if(data.next)d.append(el("small","Next fingerprint"),el("code",data.next));
  if(stage.proof)d.append(el("small","Your last pack"),el("code",stage.proof.seed),el("small","Its result, 0 to 99,999"),el("code",String(stage.proof.roll)));
  return d;
 }
 function side(p){
  const box=el("div",undefined,"pk-side"),s=stage.win;
  if(stage.step==="open"&&s){
   const n=names(s.name);
   box.classList.add("won");box.append(el("h1",n.skin,"pk-won"),el("p",n.gun+", "+n.wear,"pk-gun"));
   if(stage.note)box.append(el("p",stage.note,"pk-note"));
   if(stage.sold||stage.kept){
    const go=link("Play CS2 with it","pk-go","#/");go.onclick=()=>setTimeout(()=>by("config").scrollIntoView({block:"center"}),150);
    box.append(go,again(p,"pk-ghost"));
    if(stage.kept)box.append(link("My skins","pk-ghost","#/skins"));
   }else box.append(button("Sell for "+money(s.value),"pk-go",()=>sell(s)),button("Keep it","pk-ghost",()=>{stage.kept=true;stage.note="Saved in My skins.";draw();}),again(p,"pk-ghost"));
   return box;
  }
  const head=el("div",undefined,"pk-head");head.append(el("h1",p.name+" pack"),el("b",money(p.price)));
  box.append(head);
  if(stage.note)box.append(el("p",stage.note,"pk-note bad"));
  box.append(data.balance===null?link("Sign in with Steam","pk-go","/auth/steam"):again(p,"pk-go",true),chances(p),el("p",money(Math.round(p.average*100)/100)+" back on average. Most packs give less than they cost. 18+","pk-fine"),fairness(p));
  return box;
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
  const box=el("div",undefined,"pk-box"),st=el("div",undefined,"pk-stage pk-"+p.id+" "+stage.step),src="url(/assets/packs/"+p.id+".webp)";
  const bag=button(undefined,"pk-bag",()=>{if(!busy&&stage.step==="shut"&&data.balance>=p.price)open(p.id);});bag.setAttribute("aria-label","Open the "+p.name+" pack");
  bag.disabled=busy||stage.step!=="shut"||!(data.balance>=p.price);
  for(const c of ["pk-body","pk-top"]){const i=el("span",undefined,c);i.style.backgroundImage=src;bag.append(i);}
  if(stage.win){const w=skinArt(stage.win);w.classList.add("pk-win");w.querySelector("img").alt=stage.win.name;w.querySelector("img").loading="eager";st.append(w);}
  st.append(bag);box.append(st,side(p));
  const others=el("div",undefined,"pk-more");others.append(...data.packs.filter(x=>x.id!==id).map(card));
  const bar=el("div",undefined,"pk-bar");bar.append(link("All packs","pk-back","#/"));if(data.balance!==null)bar.append(el("span","You have "+money(data.balance)));
  view.replaceChildren(bar,box,others);
 }
 async function open(id){
  if(busy)return;busy=true;
  const p=data.packs.find(x=>x.id===id);stage={pack:id,step:"shut",win:null,note:"",proof:null};draw();
  const st=document.querySelector(".pk-stage");st?.classList.add("shake");
  if(st&&(st.getBoundingClientRect().top<0||st.getBoundingClientRect().bottom>innerHeight))st.scrollIntoView({block:"center",behavior:still.matches?"auto":"smooth"});
  try{
   const [r]=await Promise.all([post("open",{pack:id,rev:p.rev,next:data.next}),wait(still.matches?0:650)]);
   const pic=new Image();pic.src=r.skin.image;await Promise.race([pic.decode().catch(()=>{}),wait(2500)]);
   stage.win=r.skin;stage.proof=r.proof;
   if(st?.isConnected&&!still.matches){
    const w=skinArt(r.skin);w.classList.add("pk-win");st.prepend(w);st.classList.remove("shake");void st.offsetWidth;st.classList.add("tear");await wait(850);
   }
   stage.step="open";
  }catch(e){await load();stage.note=e.message;}
  finally{busy=false;draw();by("packSay").textContent=stage.win?"You got "+stage.win.name+", worth "+stage.win.value+" SD":stage.note;}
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
  const ul=el("ul",undefined,"sk-grid");
  for(const s of list){
   const li=el("li"),n=names(s.name),row=el("div",undefined,"sk-row"),box=el("span",undefined,"sk-name");
   box.append(el("b",n.skin),el("small",n.gun+", "+n.wear));row.append(box,el("b",money(s.value)));li.append(skinArt(s),row);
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
