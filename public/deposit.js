// The top up window. Any link to /wallet opens it, except the menu's own Wallet link.
// Without NOWPayments (/api/deposits answers 404) the link goes to the wallet page as before.
(()=>{
 "use strict";
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,cls,click)=>{const b=el("button",text,cls);b.type="button";b.onclick=click;return b;};
 // "$10" is SD and gets the coin icon (coin.js); real dollars are "USD", or a $ on its own next to the number
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const dollars=n=>{const f=document.createDocumentFragment();f.append(el("i","$"),Number(n).toLocaleString("en-US"));return f;};
 const usd=n=>Number(n).toLocaleString("en-US",{maximumFractionDigits:2})+" USD";
 const QUICK=[25,50,100,250];
 const STATUS={waiting:"Waiting for your payment",confirming:"Payment seen, waiting for confirmations",confirmed:"Confirmed, finishing up",sending:"Almost done",finished:"Added to your balance",
  partially_paid:"Less than the full amount arrived. We are checking it by hand",failed:"Failed",expired:"Expired. Do not send to this address",refunded:"Refunded"};
 const STEP={waiting:0,confirming:1,confirmed:1,sending:1,finished:3};
 const STEPS=["Send the coins","Network confirms","Added to your balance"];
 const MARK={
  btc:'<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#f7931a"/><path d="M19 14v20M16 14h10.5a4.8 4.8 0 0 1 0 9.6H19M27.5 23.6a5.2 5.2 0 0 1 0 10.4H16M21.500 10v4M26 10v4M21.500 34v4M26 34v4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  ltc:'<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#345d9d"/><path d="M24 11 18.500 34H33M15 27.500l14-5" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  usdttrc20:'<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#26a17b"/><path d="M14 14.500h20M24 14.500V36" fill="none" stroke="#fff" stroke-width="4.500" stroke-linecap="round"/><ellipse cx="24" cy="23.500" rx="12" ry="3.600" fill="none" stroke="#fff" stroke-width="2.200"/><circle cx="37" cy="37" r="11" fill="#1f1f1f"/><circle cx="37" cy="37" r="9" fill="#e5302a"/><path d="m32.500 33.500 9-1-4 9.500z" fill="#fff"/></svg>',
  usdtbsc:'<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#26a17b"/><path d="M14 14.500h20M24 14.500V36" fill="none" stroke="#fff" stroke-width="4.500" stroke-linecap="round"/><ellipse cx="24" cy="23.500" rx="12" ry="3.600" fill="none" stroke="#fff" stroke-width="2.200"/><circle cx="37" cy="37" r="11" fill="#1f1f1f"/><circle cx="37" cy="37" r="9" fill="#f0b90b"/><path d="m37 31.500 5.500 5.500-5.500 5.500-5.500-5.500z" fill="#15100e"/></svg>',
 };
 const mark=key=>{const i=el("i","","dp-mark");i.innerHTML=MARK[key]||"";return i;};
 // d.left is the server's count: this computer's clock may be wrong
 const timed=list=>{for(const d of list)d.ends=Date.now()+d.left;return list;};
 const payable=d=>d.status==="waiting"&&d.ends>Date.now();
 async function get(path){const r=await fetch(path,{headers:{accept:"application/json"}});const b=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(b.error||"HTTP "+r.status),{status:r.status});return b;}
 async function post(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}

 let np=null,promo=null,coin=null,amount="50",openId=null,busy=false,timer=null,clock=null;

 // An empty window in this style. The withdraw window (lobby-wallet.js) is one too.
 function frame(id,goBack){
  const dlg=el("dialog","","dp-dialog"),title=el("h2"),main=el("div","","dp-main"),err=el("p","","dp-error"),head=el("div","","dp-head");
  title.id=id;dlg.setAttribute("aria-labelledby",id);
  const back=button("","dp-back",goBack);back.setAttribute("aria-label","Back");
  back.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
  const close=button("×","dp-close",()=>dlg.close());close.setAttribute("aria-label","Close");
  err.setAttribute("role","alert");err.hidden=true;
  head.append(back,title,close);dlg.append(head,main,err);
  dlg.addEventListener("click",e=>{if(e.target===dlg)dlg.close();});
  // the phone's back button leaves the window together with the page under it
  window.addEventListener("hashchange",()=>dlg.close());
  // the font loads together with the data, so the window does not open in another one
  const font=()=>document.fonts.load('600 15px "Exo 2"').catch(()=>{});
  return {dlg,title,back,main,font,say:msg=>{err.textContent=msg||"";err.hidden=!msg;}};
 }
 const {dlg,title,back,main,font,say}=frame("dpTitle",()=>{openId=null;draw();});
 const test=el("p","Test mode. Send test coins only, never real ones: real funds sent here are lost.","dp-test");
 test.hidden=true;main.before(test);
 dlg.addEventListener("close",()=>{clearInterval(timer);clearInterval(clock);timer=clock=null;});

 const valid=()=>/^\d+$/.test(amount)&&Number(amount)>=np.min&&Number(amount)<=np.max;
 // about what the payment service adds for n dollars; without a payment in that coin yet only the least is known
 const feeUsd=(c,n)=>n*np.serviceFee/100+(c.net||0);
 const feeText=(c,n)=>(c.net===null?"from ":"")+(feeUsd(c,n)/n*100).toFixed(1)+"%";
 const bonusOf=n=>{const f=promo?.firstDeposit;return f?.available&&f.optedIn?Math.min(f.cap,Math.floor(n*f.percent/100)):0;};

 function coinPick(change){
  const box=el("div","","dp-coins");box.setAttribute("role","radiogroup");box.setAttribute("aria-label","Coin and network");
  for(const c of np.coins){
   const label=el("label","","dp-coin"),input=el("input"),name=el("span");
   input.type="radio";input.name="dpCoin";input.value=c.key;input.checked=c.key===coin;input.onchange=()=>{coin=c.key;change();};
   name.append(mark(c.key),el("b",c.symbol));const fee=el("em","");fee.dataset.key=c.key;label.append(input,name,el("small",c.network),fee);box.append(label);
  }
  return box;
 }
 function bonusBox(change){
  const f=promo?.firstDeposit;if(!f?.available)return null;
  const box=el("div","","dp-bonus"),label=el("label"),input=el("input"),text=el("span"),more=el("details"),list=el("ul"),art=el("i","","dp-ticket");
  art.innerHTML='<svg viewBox="0 0 120 76" aria-hidden="true"><g transform="rotate(-14 60 38)"><path d="M10 14h100v16a8 8 0 0 0 0 16v16H10V46a8 8 0 0 0 0-16z" fill="#ff7029"/><path d="M78 16v44" stroke="#15100e" stroke-width="3" stroke-dasharray="5 5"/><path d="M28 48 54 26M31 30h.1M51 45h.1" stroke="#15100e" stroke-width="7" stroke-linecap="round"/></g></svg>';
  input.type="checkbox";input.checked=f.optedIn;input.setAttribute("role","switch");
  input.onchange=async()=>{input.disabled=true;try{promo=await post("/api/promo/optin",{offer:"first-deposit",on:input.checked});say("");}catch(e){input.checked=!input.checked;say(e.message);}input.disabled=false;change();};
  text.append(el("b","+"+f.percent+"% on your first top-up"),el("small","Up to "+money(f.cap)+" bonus"));label.append(input,text);
  list.append(...window.promoTerms(promo,money).bonus.map(t=>el("li",t)));more.append(el("summary","Bonus terms"),list);
  box.append(art,label,more);return box;
 }

 function drawForm(){
  title.textContent="Top up balance";back.hidden=true;
  const form=el("form","","dp-grid"),left=el("div","","dp-side"),right=el("div","","dp-pay"),bar=el("div","","dp-bar"),card=el("div","","dp-card");
  const field=el("label","","dp-amount"),input=el("input"),quick=el("div","","dp-quick"),total=el("div","","dp-total"),get=el("div","","dp-get"),go=el("button","","dp-go");
  bar.append(el("span","Payment methods"),el("b","Crypto"));
  input.inputMode="numeric";input.autocomplete="off";input.value=amount;input.setAttribute("aria-label","Top up amount in USD");
  field.append(el("i","$"),input,el("small","Min. "+np.min+" USD"));go.type="submit";
  const chips=QUICK.filter(n=>n>=np.min&&n<=np.max).map(n=>{const b=button("","",()=>{amount=input.value=String(n);update();});b.append(dollars(n));b.dataset.n=n;return b;});
  quick.append(...chips);
  function update(){
   const ok=valid(),n=ok?Number(amount):0,bonus=bonusOf(n),c=np.coins.find(x=>x.key===coin),per=n||50;
   for(const e of form.querySelectorAll(".dp-coin em"))e.textContent="Fee "+feeText(np.coins.find(x=>x.key===e.dataset.key),per);
   for(const b of chips)b.setAttribute("aria-pressed",String(b.dataset.n===amount));
   field.classList.toggle("bad",amount!==""&&!ok);
   const text=el("span"),sum=el("span");
   text.append(el("b","You will receive"),el("small",ok?"Fee "+(c.net===null?"from ":"about ")+feeUsd(c,n).toFixed(2)+" USD ("+feeText(c,n)+")":c.symbol+" on "+c.network));sum.append(el("strong",money(n)));
   if(bonus)sum.append(el("small","+"+money(bonus)+" bonus"));
   get.replaceChildren(text,sum);
   go.disabled=!ok||busy;
   if(ok&&!busy)go.replaceChildren("Pay ",dollars(n)," + fee");
   else go.textContent=busy?"One moment":/[.,]/.test(amount)?"Whole dollars only":"From "+np.min+" to "+usd(np.max);
  }
  // a decimal stays as typed and is refused: dropping the point would turn 12.5 into 125
  input.oninput=()=>{amount=input.value=input.value.replace(/[^\d.,]/g,"").replace(/^0+(?=\d)/,"");update();};
  const waiting=np.deposits.filter(payable),bonus=bonusBox(update);
  left.append(bar,coinPick(update));
  if(waiting.length){
   const list=el("div","","dp-open");list.append(el("h3","Waiting for payment"));
   for(const d of waiting.slice(0,3)){const b=button("","",()=>{openId=d.id;draw();});b.append(mark(d.currency),el("span",usd(d.usd)+" in "+d.symbol),el("b","Show"));list.append(b);}
   left.append(list);
  }
  card.append(el("h3","Top up amount"),field,quick);right.append(card);if(bonus)right.append(bonus);
  total.append(get,go);right.append(total);form.append(left,right);
  form.onsubmit=async e=>{
   e.preventDefault();if(!valid()||busy)return;
   busy=true;say("");update();
   try{const r=await post("/api/deposits/create",{amount:Number(amount),currency:coin});np.deposits.unshift(...timed([r.deposit]));openId=r.deposit.id;busy=false;draw();changed();}
   catch(x){busy=false;update();say(x.message);}
  };
  update();main.replaceChildren(form);
 }

 function copyRow(label,text){
  const box=el("div","","dp-copy"),code=el("code",text);
  const row=el("div");row.append(code,copyButton(label,text,code));box.append(el("small",label),row);return box;
 }
 function copyButton(label,text,code){
  const b=button("Copy","",async()=>{
   try{await navigator.clipboard.writeText(text);b.textContent="Copied";b.classList.add("done");}
   // no clipboard access: select it, so the player can copy by hand
   catch{getSelection().selectAllChildren(code);b.textContent="Selected";}
   setTimeout(()=>{b.textContent="Copy";b.classList.remove("done");},1800);
  });
  b.setAttribute("aria-label","Copy: "+label);return b;
 }
 // the code holds the plain address: wallets disagree on links that also carry the amount
 function scan(label,address){
  const box=el("div","","dp-scan"),side=el("div"),code=el("code",address);
  side.append(el("b","Scan to pay"),el("small",label),code,copyButton(label,address,code));
  box.append(window.spinQr.draw(address),side);return box;
 }
 function steps(d){
  return stepList(STEPS,STEP[d.status]);
 }
 function stepList(names,at){
  const list=el("ol","","dp-steps");
  names.forEach((s,i)=>{const li=el("li",s,i<at?"done":i===at?"now":"");if(i===at)li.setAttribute("aria-current","step");list.append(li);});
  return list;
 }
 const minutes=ms=>{const s=Math.max(0,Math.ceil(ms/1000));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");};
 // what is on screen, so that polling redraws only when something changed
 const shownKey=d=>d.id+d.status+payable(d);
 function drawPay(d){
  title.textContent="Top up "+usd(d.usd);back.hidden=false;
  const wrap=el("div","","dp-order"),top=el("div","","dp-coinline"),name=el("span"),where=d.symbol+" on "+d.network;
  name.append(el("b",d.symbol),el("small",d.network));top.append(mark(d.currency),name);wrap.append(top);
  const late=d.status==="waiting"&&!payable(d);
  if(payable(d))wrap.append(el("p","Send only "+where+". Coins sent on any other network are lost.","dp-warn"),
   copyRow("Amount that must arrive, "+(d.fee===null?"payment fee included":"with the "+(d.fee/d.usd*100).toFixed(1)+"% fee ("+d.fee.toFixed(2)+" USD)"),d.amount),scan("Address ("+where+")",d.address),el("p","If less arrives, it is not added until we check it by hand.","dp-fine"));
  if(d.status in STEP)wrap.append(steps(d));
  if(late)wrap.append(el("p","The time to pay is up. Do not send coins now: start a new top-up. If you already sent them, keep this open and they will show up here.","dp-fine"));
  const status=el("p","","dp-status"+(d.status==="finished"?" good":d.status in STEP?"":" bad")),now=el("span",late?"Time is up":STATUS[d.status]);
  now.setAttribute("role","status");status.append(now);wrap.append(status);
  // outside the status text: a screen reader would read every second aloud
  if(payable(d)){const left=el("span",minutes(d.ends-Date.now()),"dp-left");left.setAttribute("role","timer");status.append(left);}
  if(late||d.status==="expired")wrap.append(button("New top-up","dp-go",()=>{openId=null;draw();}));
  if(d.status==="finished")wrap.append(el("p","+"+money(d.usd),"dp-won"),...(d.bonus>0?[el("p","+"+money(d.bonus)+" bonus for SpinCounter entries","dp-extra")]:[]),button("Done","dp-go",()=>dlg.close()));
  main.replaceChildren(wrap);main.dataset.shown=shownKey(d);
 }
 // every second: the time left, and a redraw when it runs out
 function tick(){
  const d=openId&&np.deposits.find(x=>x.id===openId);if(!d)return;
  if(main.dataset.shown!==shownKey(d))drawPay(d);
  const left=main.querySelector(".dp-left");if(left)left.textContent=minutes(d.ends-Date.now());
 }
 function draw(){
  const d=np.deposits.find(x=>x.id===openId);main.dataset.shown="";say("");
  test.hidden=!np.sandbox;if(d)drawPay(d);else drawForm();dlg.scrollTop=0;
 }
 // tells the wallet to reload its list
 const changed=()=>document.dispatchEvent(new CustomEvent("deposit:changed"));
 async function poll(){
  if(!openId||document.visibilityState!=="visible")return;
  try{np=await get("/api/deposits?watch="+openId);}catch{return;}
  timed(np.deposits);
  const d=np.deposits.find(x=>x.id===openId);
  if(d&&dlg.open&&main.dataset.shown!==shownKey(d)){drawPay(d);changed();}
 }

 async function open(id=null){
  font();
  try{[np,promo]=await Promise.all([get("/api/deposits"),get("/api/promo").catch(()=>null)]);}
  catch(e){location.href=e.status===401?"/auth/steam":"/wallet";return;}
  timed(np.deposits);
  if(!np.coins.some(c=>c.key===coin))coin=np.coins.reduce((a,c)=>c.net!==null&&(a.net===null||c.net<a.net)?c:a).key; // the lowest known fee
  if(!dlg.isConnected)document.body.append(dlg);
  openId=id;draw();if(!dlg.open)dlg.showModal();
  timer??=setInterval(poll,5000);clock??=setInterval(tick,1000);
 }
 window.spinDeposit={open,STATUS,kit:{el,button,money,mark,get,post,frame,stepList}};

 // back from the wallet app: look at once
 document.addEventListener("visibilitychange",()=>{if(timer)poll();});
 document.addEventListener("click",e=>{
  const a=e.target.closest?.('a[href="/wallet"]');
  if(!a||a.id==="walletLink"||e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey)return;
  e.preventDefault();open();
 });
})();
