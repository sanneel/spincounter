// The wallet page of the lobby (#/wallet): balance, bonus and every top-up and withdrawal.
// Also the withdraw window, a sister of the top up window (deposit.js draws both frames).
(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 const {el,button,money,mark,get,post,frame,stepList}=window.spinDeposit.kit;
 const when=at=>new Date(at).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
 const amountOf=n=>Number(n.toFixed(n<1?6:2)).toLocaleString("en-US",{maximumFractionDigits:6});

 /* ---------- the withdraw window ---------- */
 const STATUS={requested:"Waiting for approval",approved:"Approved, being sent",paid:"Sent",rejected:"Rejected",cancelled:"Cancelled"};
 const STEP={requested:1,approved:2,paid:3};
 const STEPS=["Request received","Approval","Sent to your wallet"];
 const QUICK=[10,50,100];
 let out=null,openId=null,address="",units="",busy=false,timer=null;
 const {dlg,title,back,main,font,say}=frame("wdTitle",()=>{openId=null;draw();});
 dlg.addEventListener("close",()=>{clearInterval(timer);timer=null;});

 // the address alone says which coin it is
 const coinOf=a=>out.coins.find(c=>c.key===(/^0x/i.test(a)?"usdtbsc":/^T/.test(a)?"usdttrc20":/^(ltc1|[LM])/i.test(a)?"ltc":/^(bc1|[13])/i.test(a)?"btc":""));
 const most=()=>Math.min(out.max,Math.floor(out.balance));
 // one at a time: while it is on its way, the window shows it instead of the form
 const moving=w=>w.status==="requested"||w.status==="approved";
 const isWhole=()=>/^\d+$/.test(units)&&Number(units)>=out.min&&Number(units)<=most();

 function drawForm(){
  title.textContent="Withdraw";back.hidden=true;
  const form=el("form","","dp-grid"),left=el("div","","dp-side"),right=el("div","","dp-pay"),card=el("div","","dp-card"),where=el("div");
  const toBox=el("label","","dp-amount dp-to"),to=el("input"),hint=el("p","","dp-fine"),coins=el("div","","dp-coins");
  const field=el("label","","dp-amount"),input=el("input"),quick=el("div","","dp-quick"),total=el("div","","dp-total"),sums=el("div","","dp-get"),go=el("button","","dp-go");
  to.value=address;to.placeholder="Paste your address";to.autocomplete="off";to.spellcheck=false;to.setAttribute("aria-label","Your wallet address");
  toBox.append(to);
  if(navigator.clipboard?.readText){
   const paste=button("Paste","",async()=>{try{address=to.value=(await navigator.clipboard.readText()).trim();update();}catch{to.focus();}});toBox.append(paste);
  }
  hint.setAttribute("role","status");
  coins.append(...out.coins.map(c=>{const box=el("div","","dp-coin"),name=el("span");box.dataset.key=c.key;name.append(mark(c.key),el("b",c.symbol));box.append(name,el("small",c.network));return box;}));
  where.append(el("h3","Your wallet address"),toBox,hint);left.append(where,coins);
  input.inputMode="numeric";input.autocomplete="off";input.value=units;input.placeholder="0";input.setAttribute("aria-label","Amount in SD");
  field.append(input,el("small","Balance "+money(out.balance)));go.type="submit";
  const chips=[...QUICK.filter(n=>n>=out.min&&n<most()),...(most()>=out.min?[most()]:[])].map((n,i,all)=>{
   const b=button("","",()=>{units=input.value=String(n);update();});b.append(i===all.length-1?"Max":money(n));b.dataset.n=n;return b;});
  quick.append(...chips);
  function update(){
   const a=address.trim(),c=a?coinOf(a):null,n=isWhole()?Number(units):0;
   const gross=c&&n&&c.perUsd!==null?n*c.perUsd:null,net=gross!==null&&c.fee!==null?gross-c.fee:null,small=net!==null&&(net<=0||gross<c.min);
   for(const box of coins.children)box.classList.toggle("on",box.dataset.key===c?.key);
   toBox.classList.toggle("bad",Boolean(a&&!c));
   hint.textContent=a&&!c?"This address is not for USDT on BSC or Tron, LTC or BTC.":c?c.symbol+" on "+c.network:"The address decides the coin and the network.";
   for(const b of chips)b.setAttribute("aria-pressed",String(b.dataset.n===units));
   field.classList.toggle("bad",units!==""&&!isWhole());
   const text=el("span"),sum=el("span");
   text.append(el("b","You will receive"),el("small",c&&c.fee!==null?"Network fee "+amountOf(c.fee)+" "+c.symbol:"After the network fee"));
   sum.append(el("strong",net!==null&&!small?"≈ "+amountOf(net)+" "+c.symbol:"—"));
   sums.replaceChildren(text,sum);
   go.disabled=!c||!n||small||busy;
   go.textContent=busy?"One moment":most()<out.min?"You need "+out.min+" SD":units!==""&&!n?"From "+out.min+" to "+most():small?"Too small for the network fee":n?"Withdraw "+n+" SD":"Withdraw";
  }
  to.oninput=()=>{address=to.value;update();};
  input.oninput=()=>{units=input.value=input.value.replace(/\D/g,"").replace(/^0+(?=\d)/,"");update();};
  card.append(el("h3","Amount in SD"),field,quick);total.append(sums,go);right.append(card,total);form.append(left,right);
  form.onsubmit=async e=>{
   e.preventDefault();if(go.disabled)return;
   busy=true;say("");update();
   try{const r=await post("/api/withdraw",{address:address.trim(),units:Number(units)});openId=r.withdrawal.id;units="";await refresh();}
   catch(x){busy=false;update();say(x.message);return;}
   busy=false;draw();
  };
  update();main.replaceChildren(form);
 }
 function drawOne(w){
  title.textContent="Withdraw "+w.units+" SD";back.hidden=moving(w);
  const wrap=el("div","","dp-order"),top=el("div","","dp-coinline"),name=el("span"),to=el("div","","dp-copy"),code=el("div");
  name.append(el("b",w.symbol),el("small",w.network));top.append(mark(w.currency),name,el("strong",money(w.units)));
  code.append(el("code",w.address));to.append(el("small","Goes to"),code);wrap.append(top,to);
  if(STEP[w.status])wrap.append(stepList(STEPS,STEP[w.status]));
  const status=el("p",STATUS[w.status],"dp-status"+(w.status==="paid"?" good":STEP[w.status]?"":" bad"));status.setAttribute("role","status");wrap.append(status);
  if(w.txid){const tx=el("div","","dp-copy"),row=el("div");row.append(el("code",w.txid));tx.append(el("small","Transaction"),row);wrap.append(tx);}
  if(w.note)wrap.append(el("p",w.note,"dp-fine"));
  const done=button("Done","dp-go",()=>dlg.close());wrap.append(done);
  if(w.status==="requested")wrap.append(button("Cancel and get "+money(w.units)+" back","dp-quiet",async e=>{
   e.currentTarget.disabled=true;
   try{await post("/api/withdraw/cancel",{id:w.id});await refresh();draw();}catch(x){await refresh();draw();say(x.message);}
  }));
  main.replaceChildren(wrap);main.dataset.shown=w.id+w.status+w.txid;
 }
 function draw(){
  const w=out.withdrawals.find(x=>x.id===openId);main.dataset.shown="";say("");
  if(w)drawOne(w);else drawForm();dlg.scrollTop=0;
 }
 async function refresh(){out=await get("/api/withdrawals");load();window.spinRefresh?.();}
 async function poll(){
  if(!openId||document.visibilityState!=="visible")return;
  try{out=await get("/api/withdrawals");}catch{return;}
  const w=out.withdrawals.find(x=>x.id===openId);
  if(w&&dlg.open&&main.dataset.shown!==w.id+w.status+w.txid){drawOne(w);load();}
 }
 async function withdraw(id=null){
  font();
  try{out=await get("/api/withdrawals");}catch(e){if(e.status===401)location.href="/auth/steam";else location.hash="#/wallet";return;}
  if(!dlg.isConnected)document.body.append(dlg);
  openId=id||out.withdrawals.find(moving)?.id;draw();if(!dlg.open)dlg.showModal();
  timer??=setInterval(poll,5000);
 }

 /* ---------- the wallet page ---------- */
 let on=false,filter="all",rows=[],promo=null,loadedAt=0,loading=false;
 const TONE={finished:"ok",completed:"ok",paid:"ok",failed:"bad",rejected:"bad",partially_paid:"bad"};
 function row(x){
  const li=el("li","","hist cash"),mid=el("div","","hist-mid"),side=el("div","","cash-side");
  mid.append(el("strong",x.name),el("small",x.symbol+" on "+x.network+", "+when(x.at)));
  side.append(el("b",(x.units>0?"+":"−")+money(Math.abs(x.units)),x.gone?"gone":x.units>0&&x.tone==="ok"?"pos":""),el("small",x.status,x.tone||""));
  const act=x.open?button(x.more,"btn sm",x.open):el("i");
  li.append(mark(x.currency),mid,act,side);return li;
 }
 function drawView(){
  for(const b of by("wlFilter").children)b.setAttribute("aria-pressed",String(b.dataset.show===filter));
  const list=rows.filter(x=>filter==="all"||(filter==="in")===(x.units>0));
  by("wlRows").replaceChildren(...(list.length?list.map(row):[el("li",loadedAt?"Nothing here yet.":"Loading…","empty")]));
  const o=promo?.bonus?.offer;by("wlOffer").hidden=!o;
  if(o){
   by("wlBar").style.width=Math.round(100*(o.wagerTotal-o.wagerLeft)/o.wagerTotal)+"%";
   by("wlLeft").textContent=money(o.wagerLeft)+" of SpinCounter entries left by "+new Date(o.expires).toLocaleDateString("en-GB",{day:"numeric",month:"short"})+". Then up to "+money(o.cashCap)+" becomes cash.";
   by("wlTerms").replaceChildren(...window.promoTerms(promo,money).running.map(t=>el("li",t)));
  }
 }
 async function load(){
  if(!on||loading)return;loading=true;
  const [np,wd,p]=await Promise.all(["/api/deposits","/api/withdrawals","/api/promo"].map(path=>get(path).catch(()=>null)));
  loading=false;loadedAt=Date.now();promo=p;
  const over=d=>d.status==="waiting"&&d.left<=0;
  rows=[
   ...(np?.deposits||[]).map(d=>({at:d.at,name:"Top-up",units:d.units??d.usd,currency:d.currency,symbol:d.symbol,network:d.network,tone:TONE[d.status],gone:over(d)||["expired","failed","refunded","cancelled"].includes(d.status),
    status:over(d)||d.status==="expired"?"Not paid":d.holdUntil&&d.status==="received"?"On hold until "+new Date(d.holdUntil).toLocaleDateString("en-GB",{day:"numeric",month:"short"}):window.spinDeposit.STATUS[d.status],...((d.status==="waiting"&&!over(d))||d.kind==="skins"?{more:d.kind==="skins"?"Details":"Show address",open:()=>window.spinDeposit.open(d.id)}:{})})),
   ...(wd?.withdrawals||[]).map(w=>({at:w.at,name:"Withdrawal",units:-w.units,currency:w.currency,symbol:w.symbol,network:w.network,tone:TONE[w.status],gone:["rejected","cancelled"].includes(w.status),
    status:STATUS[w.status],more:"Details",open:()=>withdraw(w.id)})),
  ].sort((a,b)=>b.at-a.at);
  drawView();
 }
 // app.js calls this on every redraw, with the signed-in player while the page is open
 function show(me,canWithdraw){
  const first=me&&!on;on=Boolean(me);if(!me)return;
  by("wlBalance").textContent=money(me.balance);
  by("wlBonus").hidden=!(me.bonus>0);by("wlBonus").textContent="+"+money(me.bonus||0)+" bonus";
  by("wlOut").hidden=!canWithdraw;
  if(first)drawView();
  if(first||Date.now()-loadedAt>10000)load();
 }
 for(const [key,label] of [["all","All"],["in","Top-ups"],["out","Withdrawals"]]){const b=button(label,"",()=>{filter=key;drawView();});b.dataset.show=key;by("wlFilter").append(b);}
 by("wlOut").onclick=()=>withdraw();
 by("withdrawLink").addEventListener("click",()=>withdraw());
 document.addEventListener("deposit:changed",load);
 window.spinWallet={show};
})();
