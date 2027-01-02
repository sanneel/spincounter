// The top up window. Any link to /wallet opens it, except the menu's own Wallet link.
// It only gives the address. How the payment is doing is told by a card in the corner, on any page with this script.
// Without NOWPayments (/api/deposits answers 404) the link goes to the wallet page as before.
(()=>{
 "use strict";
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,cls,click)=>{const b=el("button",text,cls);b.type="button";b.onclick=click;return b;};
 // "$10" is SD and gets the coin icon (coin.js); real dollars are "USD", or a $ on its own next to the number
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const dollars=n=>{const f=document.createDocumentFragment();f.append(el("i","$"),Number(n).toLocaleString("en-US"));return f;};
 const usd=n=>Number(n).toLocaleString("en-US",{minimumFractionDigits:Number.isInteger(Number(n))?0:2,maximumFractionDigits:2})+" USD";
 const QUICK=[20,50,100,250];
 const STATUS={waiting:"Waiting for your payment",confirming:"Payment seen, waiting for confirmations",confirmed:"Confirmed, finishing up",sending:"Almost done",finished:"Added to your balance",
  partially_paid:"Less than the full amount arrived. We are checking it by hand",failed:"Failed",expired:"Expired. Do not send to this address",refunded:"Refunded",
  creating:"Preparing your trade offer",pending:"Preparing your trade offer",offer_sent:"Accept the trade offer in Steam",received:"Skins received, on hold",completed:"Added to your balance",cancelled:"No trade was made"};
 // what a card says; several statuses are one thing to the player
 const PHASE={waiting:"wait",confirming:"seen",confirmed:"seen",sending:"seen",finished:"done",partially_paid:"check",expired:"late",failed:"over",refunded:"over",
  creating:"offer",pending:"offer",offer_sent:"offer",received:"hold",completed:"done",cancelled:"over"};
 // The coins and networks, drawn on a 48 grid. A coin that lives on several networks wears the network as a badge.
 const disc=(fill,rest)=>'<circle cx="24" cy="24" r="24" fill="'+fill+'"/>'+rest,line=(d,w)=>'<path d="'+d+'" fill="none" stroke="#fff" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"/>',fill=(d,c="#fff")=>'<path d="'+d+'" fill="'+c+'"/>';
 const GLYPH={
  btc:disc("#f7931a",line("M19 14v20M16 14h10.5a4.8 4.8 0 0 1 0 9.6H19M27.5 23.6a5.2 5.2 0 0 1 0 10.4H16M21.5 10v4M26 10v4M21.5 34v4M26 34v4",3)),
  bch:disc("#0ac18e",'<g transform="rotate(-24 24 24)">'+line("M19 14v20M16 14h10.5a4.8 4.8 0 0 1 0 9.6H19M27.5 23.6a5.2 5.2 0 0 1 0 10.4H16M21.5 10v4M26 10v4M21.5 34v4M26 34v4",3)+"</g>"),
  ltc:disc("#345d9d",line("M24 11 18.5 34H33M15 27.5l14-5",4)),
  usdt:disc("#26a17b",line("M14 14.5h20M24 14.5V36",4.5)+'<ellipse cx="24" cy="23.5" rx="12" ry="3.6" fill="none" stroke="#fff" stroke-width="2.2"/>'),
  usdc:disc("#2775ca",line("M18.5 9.5a15.5 15.5 0 0 0 0 29M29.5 9.5a15.5 15.5 0 0 1 0 29",3)+line("M29 19.5c0-2.4-2.2-3.7-5-3.7s-5 1.3-5 3.9c0 5.4 10.2 2.8 10.2 8.4 0 2.7-2.3 4.1-5.2 4.1s-5.2-1.4-5.2-4M24 12.8v3M24 32.2v3",2.8)),
  eth:disc("#627eea",fill("M24 7v12.6l10.6 4.7z","#ffffffa0")+fill("M24 7 13.4 24.3 24 19.6z")+fill("M24 32.7V41l10.6-14.6z","#ffffffa0")+fill("M24 41v-8.3l-10.6-6.3z")+fill("m24 30.6 10.6-6.3L24 19.6z","#ffffff50")+fill("m13.4 24.3 10.6 6.3v-11z","#ffffffa0")),
  sol:disc("#17131f",fill("M17 13h20l-5.5 5.5h-20z","#19fb9b")+fill("M11.5 21.3h20l5.5 5.5H17z","#5a9bf0")+fill("M17 29.5h20L31.5 35h-20z","#b44bf5")),
  trx:disc("#e5302a",line("m12 13.5 20 3.5 5 5-14 15zM12 13.5l12 9.5 8-6M24 23l-1 14M24 23l13-1",2.4)),
  bnb:disc("#f0b90b",fill("m24 10 5.2 5.2L24 20.4l-5.2-5.2zM24 27.6l5.2 5.2L24 38l-5.2-5.2zM15.2 18.8l5.2 5.2-5.2 5.2L10 24zM32.8 18.8 38 24l-5.2 5.2-5.2-5.2zM24 20.9l3.1 3.1-3.1 3.1-3.1-3.1z")),
  ton:disc("#0098ea",line("M14.5 15h19c1.5 0 2.3 1.6 1.5 2.9L24 36 13 17.9c-.8-1.3 0-2.9 1.5-2.9zM24 15v20",3)),
  xrp:disc("#fff",'<path d="M13 13.5 18.5 19a7.8 7.8 0 0 0 11 0l5.5-5.5M13 34.5l5.5-5.5a7.8 7.8 0 0 1 11 0l5.5 5.5" fill="none" stroke="#15181b" stroke-width="4"/>'),
  doge:disc("#c2a633",line("M18.5 13.5v21M15 24h11M15.5 13.5H23c6.5 0 10.5 4.2 10.5 10.5S29.5 34.5 23 34.5h-7.5",4)),
  ada:disc("#0033ad",[[24,16.5,2.6],[24,31.5,2.6],[17.5,20.2,2.6],[30.5,20.2,2.6],[17.5,27.8,2.6],[30.5,27.8,2.6],[24,9.5,1.6],[24,38.5,1.6],[11.4,16.7,1.6],[36.6,16.7,1.6],[11.4,31.3,1.6],[36.6,31.3,1.6]].map(([x,y,r])=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#fff"/>').join("")),
  avax:disc("#e84142",fill("M23 11.5c.5-.9 1.7-.9 2.2 0l3 5.4c.5 1 .5 2.1 0 3.1L20.7 33.5c-.6 1-1.6 1.6-2.8 1.6H12c-1 0-1.6-1-1.1-1.9zM30.2 25.7c.5-.9 1.8-.9 2.3 0l4.3 7.5c.5.9-.1 1.9-1.1 1.9H27c-1 0-1.6-1-1.1-1.9z")),
  pol:disc("#8247e5",line("m17.5 16.5 5.5 3.2v6.6l-5.5 3.2-5.5-3.2v-6.6zM30.5 18.5l5.5 3.2v6.6l-5.5 3.2-5.5-3.2",3)),
  arb:disc("#213147",line("M13.5 34 23 13M22 34l5.5-12",4)+'<path d="M26 13.5 35 34" fill="none" stroke="#28a0f0" stroke-width="4.5" stroke-linecap="round"/>'),
  op:disc("#ff0420",'<ellipse cx="16" cy="24" rx="5" ry="6.5" fill="none" stroke="#fff" stroke-width="4"/>'+line("M27 31V17.5h5a4.3 4.3 0 0 1 0 8.6h-5",4)),
  base:disc("#0052ff",fill("M24 10a14 14 0 1 1-13.9 15.7H28v-3.4H10.1A14 14 0 0 1 24 10z")),
  skins:'<circle cx="24" cy="24" r="24" fill="#ff7029"/><path d="M36 11c-9 2-16 7-20 15l5 5C29 27 34 20 36 11z" fill="#15100e"/><path d="m12.5 27 8.5 8.5M16 31.5 11.5 36" fill="none" stroke="#15100e" stroke-width="4" stroke-linecap="round"/>',
 };
 // NOWPayments' code, where it is not the coin's own name: the coin and its network
 const DRAW={usdttrc20:"usdt trx",usdtbsc:"usdt bnb",usdtton:"usdt ton",usdterc20:"usdt eth",usdtmatic:"usdt pol",usdtsol:"usdt sol",usdtarb:"usdt arb",usdtop:"usdt op",
  usdc:"usdc eth",usdcsol:"usdc sol",usdcbase:"usdc base",usdcbsc:"usdc bnb",usdcmatic:"usdc pol",usdcarb:"usdc arb",usdcop:"usdc op",ethbase:"eth base",etharb:"eth arb",bnbbsc:"bnb",avaxc:"avax",maticmainnet:"pol"};
 function mark(key){
  const i=el("i","","dp-mark"),[coin,net]=(DRAW[key]||key).split(" ");
  if(GLYPH[coin])i.innerHTML='<svg viewBox="0 0 48 48" aria-hidden="true">'+GLYPH[coin]+(net?'<circle cx="37" cy="37" r="11" fill="#1f1f1f"/><g transform="translate(28 28) scale(.375)">'+GLYPH[net]+"</g>":"")+"</svg>";
  return i;
 }
 // the network, short, after the coin's name on a tile; its full name is on the line below
 const NET={usdttrc20:"TRC",usdtbsc:"BSC",usdtton:"TON",usdterc20:"ERC",usdtmatic:"POLY",usdtsol:"SOL",usdtarb:"ARB",usdtop:"OP",
  usdc:"ERC",usdcsol:"SOL",usdcbase:"BASE",usdcbsc:"BSC",usdcmatic:"POLY",usdcarb:"ARB",usdcop:"OP",ethbase:"BASE",etharb:"ARB"};
 // d.left is the server's count: this computer's clock may be wrong
 const timed=list=>{for(const d of list)d.ends=Date.now()+d.left;return list;};
 const payable=d=>d.status==="waiting"&&d.ends>Date.now();
 const phase=d=>d.status==="waiting"&&!payable(d)?"late":PHASE[d.status];
 async function get(path){const r=await fetch(path,{headers:{accept:"application/json"}});const b=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(b.error||"HTTP "+r.status),{status:r.status});return b;}
 async function post(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}

 let np=null,promo=null,coin=null,amount="50",openId=null,busy=false,clock=null,way="crypto";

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
  const font=()=>document.fonts.load('600 15px Club').catch(()=>{});
  return {dlg,title,back,main,font,say:msg=>{err.textContent=msg||"";err.hidden=!msg;}};
 }
 const {dlg,title,back,main,font,say}=frame("dpTitle",()=>{openId=null;draw();});
 const test=el("p","","dp-test");
 test.hidden=true;main.before(test);
 dlg.addEventListener("close",()=>drawCards());
 // the light under the pointer on tiles and buttons (--mx, --my in deposit.css)
 dlg.addEventListener("pointermove",e=>{
  const t=e.target.closest?.("label.dp-coin,.dp-quick button,.dp-code");if(!t)return;
  const r=t.getBoundingClientRect();t.style.setProperty("--mx",e.clientX-r.left+"px");t.style.setProperty("--my",e.clientY-r.top+"px");
 },{passive:true});

 const valid=()=>/^\d+$/.test(amount)&&Number(amount)>=np.min&&Number(amount)<=np.max;
 // about what the payment service adds for n dollars; without a payment in that coin yet only the least is known
 const feeUsd=(c,n)=>n*np.serviceFee/100+(c.net||0);
 const feeText=(c,n)=>(c.net===null?"from ":"")+(feeUsd(c,n)/n*100).toFixed(1)+"%";
 const bonusOf=n=>{
  const f=promo?.firstDeposit,c=promo?.creator;
  return (f?.available&&f.optedIn?Math.min(f.cap,Math.floor(n*f.percent/100)):0)+(c?.available&&c.code?Math.min(c.cap,n*c.percent/100):0);
 };
 const extra=n=>el("small","+"+(n%1?"$"+n.toFixed(2):money(n))+" bonus");
 // a creator's code, before the first top-up
 let codeOpen=false;
 function codeBox(change){
  const c=promo?.creator;if(!c?.on||!c.available)return null;
  const box=el("div","","dp-code"),input=el("input"),note=el("small"),more=el("details"),list=el("ul");
  list.append(...window.promoTerms(promo,money).code.map(t=>el("li",t)));more.append(el("summary","Code terms"),list);
  const draw=()=>{
   const left=el("div"),on=c.code&&!codeOpen;box.classList.toggle("on",Boolean(on));left.append(el("span","Promo code"));
   if(on){const line=el("p");line.append(el("b",c.code),el("em","+"+c.percent+"% bonus"));left.append(line,more);}else left.append(input,note);
   box.replaceChildren(left,on?button("Change","dp-apply",()=>{codeOpen=true;draw();input.focus();}):button("Apply","dp-apply",apply));
  };
  async function apply(){
   if(!input.value.trim())return input.focus();
   const go=box.querySelector("button");go.disabled=true;
   try{promo=await post("/api/promo/code",{code:input.value});Object.assign(c,promo.creator);codeOpen=false;draw();change();}
   catch(x){note.textContent=x.message;go.disabled=false;}
  }
  input.maxLength=12;input.placeholder="Enter promo code";input.autocomplete="off";input.spellcheck=false;input.setAttribute("aria-label","Promo code");input.value=c.code||"";
  input.oninput=()=>{note.textContent="";};note.setAttribute("role","alert");
  // Enter applies the code, not the top-up around it
  input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();void apply();}};
  draw();return box;
 }
 // what a top-up of n dollars earns on the top-up wheel
 function wheelNote(n){
  const w=promo?.depositWheel;if(!w?.on)return null;
  const best=Math.max(...w.prizes.map(p=>p.percent)),least=Math.min(...w.prizes.map(p=>p.percent));
  return el("p",n>=w.minDeposit?"Play it once on SpinCounter, then spin the wheel for "+least+"% to "+best+"% back.":"From "+w.minDeposit+" USD you also get a wheel spin.","dp-spin");
 }

 function coinPick(change){
  const box=el("div","","dp-bag dp-coins");box.setAttribute("role","radiogroup");box.setAttribute("aria-label","Coin and network");
  for(const c of np.coins){
   const label=el("label","","dp-coin"),input=el("input"),name=el("span");
   input.type="radio";input.name="dpCoin";input.value=c.key;input.checked=c.key===coin;input.onchange=()=>{coin=c.key;change();};
   name.append(mark(c.key),el("b",c.symbol+(NET[c.key]?" "+NET[c.key]:"")));const fee=el("em","");fee.dataset.key=c.key;label.append(input,name,el("small",c.network),fee);box.append(label);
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

 const ICON={crypto:'<path fill-rule="evenodd" d="M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22zM8 6h2V4.5h1.5V6H13V4.5h1.5v1.7c1.6.3 2.6 1.3 2.6 2.8 0 1.1-.5 1.9-1.4 2.4 1.2.4 2 1.4 2 2.8 0 1.9-1.3 3.1-3.2 3.3v2H13V18h-1.5v1.5H10V18H8v-2h1V8H8zm3.5 2v2.7h1.7c1 0 1.5-.5 1.5-1.4 0-.8-.5-1.3-1.5-1.3zm0 4.6V16h1.9c1.1 0 1.7-.6 1.7-1.7s-.6-1.7-1.7-1.7z"/>',
  skins:'<path fill-rule="evenodd" d="M2 5.5h18l.8 1H23v4h-8.5l-.8 3.2c-.2.8-.8 1.3-1.6 1.3H9.3L8 20H2.8l2.3-8.5L2 9.5zm8.2 5-.5 2.7h2l.7-2.7z"/>'};
 function icon(key){const i=el("i","","dp-ico");i.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">'+ICON[key]+"</svg>";return i;}
 // crypto or skins; without skins there is nothing to choose
 function payWays(bar){
  if(!np.skins){const b=el("b","Crypto");b.prepend(icon("crypto"));bar.append(el("span","Payment method"),b);return;}
  bar.classList.add("two");
  for(const [key,label] of [["crypto","Crypto"],["skins","Skins"]]){const b=button(label,"",()=>{if(way===key||busy)return;way=key;draw();});b.prepend(icon(key));b.setAttribute("aria-pressed",String(way===key));bar.append(b);}
 }
 function drawForm(){
  title.textContent="Top up balance";back.hidden=true;
  const form=el("form","","dp-grid dp-long"),left=el("div","","dp-side"),right=el("div","","dp-pay"),bar=el("div","","dp-bar"),card=el("div","","dp-card");
  const field=el("label","","dp-amount"),input=el("input"),quick=el("div","","dp-quick"),total=el("div","","dp-total"),get=el("div","","dp-get"),go=el("button","","dp-go"),spin=el("div");
  payWays(bar);
  input.inputMode="numeric";input.autocomplete="off";input.value=amount;input.setAttribute("aria-label","Top up amount in USD");
  field.append(el("i","$"),input,el("small","Min. "+np.min+" USD"));go.type="submit";
  const chips=QUICK.filter(n=>n>=np.min&&n<=np.max).map(n=>{const b=button("","",()=>{amount=input.value=String(n);update();});b.append(dollars(n));b.dataset.n=n;return b;});
  quick.append(...chips);
  let was=null;
  function update(){
   const ok=valid(),n=ok?Number(amount):0,bonus=bonusOf(n),c=np.coins.find(x=>x.key===coin),per=n||50;
   for(const e of form.querySelectorAll(".dp-coin em"))e.textContent="Fee "+feeText(np.coins.find(x=>x.key===e.dataset.key),per);
   for(const b of chips)b.setAttribute("aria-pressed",String(b.dataset.n===amount));
   field.classList.toggle("bad",amount!==""&&!ok);
   const text=el("span"),sum=el("span");
   text.append(el("b","You will receive"),el("small",ok?"Fee "+(c.net===null?"from ":"about ")+feeUsd(c,n).toFixed(2)+" USD ("+feeText(c,n)+")":c.symbol+" on "+c.network));sum.append(el("strong",money(n),was!==null&&was!==n+bonus?"pop":""));was=n+bonus;
   if(bonus)sum.append(extra(bonus));
   get.replaceChildren(text,sum);
   spin.replaceChildren(wheelNote(n)||"");
   go.disabled=!ok||busy;
   if(ok&&!busy)go.replaceChildren("Pay ",dollars(n)," + fee");
   else go.textContent=busy?"One moment":/[.,]/.test(amount)?"Whole dollars only":"From "+np.min+" to "+usd(np.max);
  }
  // a decimal stays as typed and is refused: dropping the point would turn 12.5 into 125
  input.oninput=()=>{amount=input.value=input.value.replace(/[^\d.,]/g,"").replace(/^0+(?=\d)/,"");update();};
  const waiting=np.deposits.filter(payable),bonus=bonusBox(update),code=codeBox(update);
  left.append(bar,coinPick(update));
  if(waiting.length){
   const list=el("div","","dp-open");list.append(el("h3","Waiting for payment"));
   for(const d of waiting.slice(0,3)){const b=button("","",()=>{openId=d.id;draw();});b.append(mark(d.currency),el("span",usd(d.usd)+" in "+d.symbol),el("b","Show"));list.append(b);}
   left.append(list);
  }
  card.append(el("h3","Top up amount"),field,quick);right.append(card);if(bonus)right.append(bonus);if(code)right.append(code);
  spin.className="dp-note-row";right.append(spin);total.append(get,go);right.append(total);form.append(left,right);
  form.onsubmit=async e=>{
   e.preventDefault();if(!valid()||busy)return;
   busy=true;say("");update();
   try{const r=await post("/api/deposits/create",{amount:Number(amount),currency:coin});made++;take({...np,deposits:[r.deposit,...np.deposits]});openId=r.deposit.id;busy=false;draw();changed();}
   catch(x){busy=false;update();say(x.message);}
  };
  update();main.replaceChildren(form);
 }

 /* ---------- paying with CS2 skins ---------- */
 const LINK="https://steamcommunity.com/my/tradeoffers/privacy";
 const day=at=>new Date(at).toLocaleDateString("en-GB",{day:"numeric",month:"short"});
 const price=c=>(c/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 let bag=null,picked=new Set(),link="",askLink=false,fetching=false,freshBag=null;
 const steamLink=(text,href,cls)=>{const a=el("a",text,cls);a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;};
 const WEAR={"Factory New":"FN","Minimal Wear":"MW","Field-Tested":"FT","Well-Worn":"WW","Battle-Scarred":"BS"};
 // "AK-47 | Vulcan (Field-Tested)": the gun, the skin, the wear
 const nameOf=n=>{const m=/^(.*?)(?: \| (.*?))?(?: \(([^()]*)\))?$/.exec(n);return m.slice(1);};
 function skinFace(s){
  const box=el("span","","dp-pic");
  if(/^[0-9a-f]{6}$/i.test(s.color||""))box.style.setProperty("--rare","#"+s.color);
  if(s.image){const i=el("img");i.src=s.image;i.alt="";i.loading="lazy";i.referrerPolicy="no-referrer";i.onerror=()=>{i.replaceWith(mark("skins"));};box.append(i);}else box.append(mark("skins"));
  return box;
 }
 function skinCard(s,change){
  const label=el("label","","dp-skin"),input=el("input"),[gun,skin,wear]=nameOf(s.name),cost=el("b","","dp-price");
  input.type="checkbox";input.checked=picked.has(s.id);input.onchange=()=>{input.checked?picked.add(s.id):picked.delete(s.id);change();};
  cost.append(el("i","$"),price(s.cents));label.title=s.name;label.append(input,skinFace(s),el("small",[skin?gun:"CS2 item",WEAR[wear]||wear].filter(Boolean).join(", ")),el("strong",skin||gun),cost);return label;
 }
 // what happens after the button, in three lines
 function plan(days){
  const list=el("ol","","dp-plan");
  for(const [head,line] of [["Accept in Steam","One trade offer from our partner CSBoard"],["On hold about "+days+" days","Steam can reverse a trade until then"],["SD on your balance","1 USD in skins is 1 SD"]]){const li=el("li");li.append(el("b",head),el("small",line));list.append(li);}
  return list;
 }
 async function loadBag(){
  if(fetching)return;fetching=true;say("");draw();
  try{
   const r=await post("/api/deposits/skins/quote",link.trim()?{tradeUrl:link.trim()}:{});
   bag={items:r.items,ends:Date.now()+r.left};picked=new Set(r.items.map(i=>i.id).filter(id=>picked.has(id)));if(np.skins)np.skins.link=true;askLink=false;link="";fetching=false;draw();
  }catch(e){fetching=false;bag=null;askLink||=!np.skins?.link||/trade link/i.test(e.message);draw();say(e.message);}
 }
 function drawSkins(){
  title.textContent="Top up balance";back.hidden=true;freshBag=null;
  const info=np.skins,form=el("form","","dp-grid dp-long dp-skinform"),left=el("div","","dp-side"),right=el("div","","dp-pay"),bar=el("div","","dp-bar"),total=el("div","","dp-total"),stack=el("div","","dp-stack"),get=el("div","","dp-get"),go=el("button","","dp-go");
  payWays(bar);left.append(bar);go.type="submit";
  const linkForm=askLink||!info.link;
  if(linkForm){
   const box=el("div","","dp-link"),field=el("label","","dp-amount dp-to"),input=el("input"),row=el("div");
   input.value=link;input.placeholder="Paste your trade link";input.autocomplete="off";input.spellcheck=false;input.setAttribute("aria-label","Your Steam trade link");
   input.oninput=()=>{link=input.value;update();};
   row.append(steamLink("Find it on Steam",LINK,"dp-pill"));if(info.link)row.append(button("Back to my skins","dp-pill",()=>{askLink=false;link="";draw();if(!bag)loadBag();}));
   field.append(input);box.append(mark("skins"),el("b","Your Steam trade link"),el("small","Steam sends the trade offer there. You paste it only once."),field,row);left.append(box);
  }else if(fetching){
   const grid=el("div","","dp-bag wait");grid.setAttribute("role","status");grid.setAttribute("aria-label","Loading your skins");
   for(let i=0;i<8;i++)grid.append(el("span","","dp-skin"));left.append(grid);
  }else if(bag?.items.length){
   const head=el("div","","dp-baghead"),grid=el("div","","dp-bag");
   head.append(el("h3",bag.items.length+(bag.items.length===1?" skin":" skins")+" you can use"),button("Change trade link","dp-text",()=>{askLink=true;draw();}));
   grid.append(...bag.items.map(s=>skinCard(s,()=>update())));left.append(head,grid);
  }else{
   const box=el("div","","dp-link"),row=el("div");
   if(bag){row.append(button("Change trade link","dp-pill",()=>{askLink=true;draw();}));box.append(mark("skins"),el("b","No skins to use yet"),el("small","Skins must be tradable and worth at least 1 USD. New ones can be traded after 7 days."),row);}
   else box.append(mark("skins"),el("b","Your skins could not be loaded"),el("small","Check that your Steam inventory is public, then try again."));
   left.append(box);
  }
  right.append(plan(info.holdDays));
  const bonus=bonusBox(()=>update()),code=codeBox(()=>update());if(bonus)right.append(bonus);if(code)right.append(code);
  function update(){
   const items=linkForm||!bag?[]:bag.items.filter(s=>picked.has(s.id)),cents=items.reduce((n,s)=>n+s.cents,0),n=Math.floor(cents/100),{min,max,maxItems}=info;
   const old=!linkForm&&bag&&bag.ends<=Date.now(),plus=bonusOf(n),text=el("span"),sum=el("span");
   stack.hidden=!items.length;stack.replaceChildren(...items.slice(0,5).map(skinFace));
   if(items.length>5)stack.append(el("span","+"+(items.length-5)));
   stack.append(button("Clear","dp-text",()=>{picked.clear();for(const i of form.querySelectorAll(".dp-skin input"))i.checked=false;update();}));
   text.append(el("b","You will receive"),el("small",items.length?items.length+(items.length===1?" skin, ":" skins, ")+price(cents)+" USD":"Choose your skins"));sum.append(el("strong",money(n)));
   if(plus)sum.append(extra(plus));
   get.replaceChildren(text,sum);
   const load=linkForm||old||!bag||!bag.items.length;form.dataset.do=load?"load":"send";
   go.disabled=busy||fetching||(linkForm?!link.trim():!load&&(cents<min*100||cents>max*100||items.length>maxItems));
   go.textContent=busy||fetching?"One moment":linkForm?"Show my skins":old?"Refresh the prices":load?"Try again":items.length>maxItems?"Up to "+maxItems+" skins at a time":cents<min*100?"Choose skins from "+min+" USD":cents>max*100?"Up to "+usd(max):"Get the trade offer";
  }
  form.onsubmit=async e=>{
   e.preventDefault();if(go.disabled)return;
   if(form.dataset.do==="load"){loadBag();return;}
   busy=true;say("");update();
   try{const r=await post("/api/deposits/skins/create",{items:[...picked]});made++;bag=null;picked.clear();take({...np,deposits:[r.deposit,...np.deposits]});openId=r.deposit.id;busy=false;draw();changed();}
   catch(x){busy=false;if(/Load your skins again/.test(x.message)&&bag)bag.ends=0;update();say(x.message);}
  };
  freshBag=update;total.append(stack,get,go);right.append(total);form.append(left,right);update();main.replaceChildren(form);
  if(!linkForm&&!bag&&!fetching&&!drawSkins.tried){drawSkins.tried=true;loadBag();}
 }
 const REASON={offer_declined:"The trade offer was declined.",offer_expired:"The trade offer ran out of time.",cancelled_by_merchant:"You cancelled the trade offer.",reversed:"The trade was reversed in Steam."};
 function facts(rows){
  const list=el("dl","","dp-facts");
  for(const [name,...value] of rows){const row=el("div"),dd=el("dd");dd.append(...value);row.append(el("dt",name),dd);list.append(row);}
  return list;
 }
 function drawOffer(d){
  title.textContent="Top up with skins";back.hidden=false;
  const wrap=el("div","","dp-order dp-offer"),p=phase(d),items=el("div","","dp-row"),status=el("p",STATUS[d.status],"dp-status"+(p==="done"?" good":p==="over"?" bad":"")),id=d.offer?.id,bot=d.offer?.bot;
  const count=d.items.length+(d.items.length===1?" skin":" skins"),note=t=>el("p",t,"dp-fine dp-mid"),gets=["You get",money(d.units)];
  items.append(...d.items.map(s=>{const f=skinFace(s);f.title=s.name;return f;}));status.setAttribute("role","status");
  wrap.append(items,status);
  if(p!=="over")wrap.append(stepList(["Trade offer","On hold","Added"],p==="offer"?0:p==="hold"?1:3));
  if(p==="offer"&&id){
   const from=[];
   if(bot?.avatar){const i=el("img");i.src=bot.avatar;i.alt="";i.referrerPolicy="no-referrer";i.onerror=()=>i.remove();from.push(i);}
   from.push(bot?.name||"CSBoard");if(bot?.level)from.push(el("small","Level "+bot.level));
   const rows=[["Offer number",id],["From",...from],["You give",count,el("small",usd(d.usd))],gets];
   if(d.offer.ends)rows.push(["Accept before",new Date(d.offer.ends).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"})]);
   wrap.append(facts(rows),note("Accept only if the number, the name and the skins are the same in Steam."),steamLink("Open in Steam","https://steamcommunity.com/tradeoffer/"+id+"/","dp-go"));
  }else if(p==="offer")wrap.append(el("p","This usually takes a few seconds. You can close this window, a notification tells you when the offer is there.","dp-fine"));
  else if(p==="hold")wrap.append(facts([["You gave",count,el("small",usd(d.usd))],gets,["Added on",d.holdUntil?"about "+day(d.holdUntil):"in about a week"]]),note("Do not reverse the trade in Steam, or nothing is added."));
  else if(p==="done")wrap.append(facts([["You gave",count,el("small",usd(d.usd))],["You got",money(d.units)],...(d.bonus>0?[["Bonus for SpinCounter","+"+money(d.bonus)]]:[])]));
  else wrap.append(el("p",(REASON[d.reason]||"The trade did not go through.")+" Nothing was added to your balance.","dp-fine"));
  if(p==="offer"&&id)wrap.append(button("Cancel the offer","dp-quiet",async e=>{
   const b=e.currentTarget;b.disabled=true;say("");
   try{const r=await post("/api/deposits/skins/cancel",{id:d.id});made++;take({...np,deposits:np.deposits.map(x=>x.id===d.id?r.deposit:x)});draw();changed();}catch(x){b.disabled=false;say(x.message);}
  }));
  else if(p==="over")wrap.append(button("New top-up","dp-go",()=>{openId=null;draw();}));
  else wrap.append(button("Close","dp-go",()=>dlg.close()));
  main.replaceChildren(wrap);main.dataset.shown=shownKey(d);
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
 function stepList(names,at){
  const list=el("ol","","dp-steps");
  names.forEach((s,i)=>{const li=el("li",s,i<at?"done":i===at?"now":"");if(i===at)li.setAttribute("aria-current","step");list.append(li);});
  return list;
 }
 const minutes=ms=>{const s=Math.max(0,Math.ceil(ms/1000));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");};
 // what is on screen, so that polling redraws only when something changed
 const shownKey=d=>d.id+phase(d)+(d.offer?.id||"")+(d.holdUntil||"");
 function drawPay(d){
  if(d.kind==="skins"){drawOffer(d);return;}
  title.textContent="Top up "+usd(d.usd);back.hidden=false;
  const wrap=el("div","","dp-order"),where=d.symbol+" on "+d.network;
  if(payable(d)){
   const status=el("p","Time left to pay","dp-status"),left=el("span",minutes(d.ends-Date.now()),"dp-left");
   left.setAttribute("role","timer");status.append(left);
   wrap.append(el("p","Send only "+where+(d.memo?", with the tag. Coins sent without it or on any other network are lost.":". Coins sent on any other network are lost."),"dp-warn"),
    copyRow("Amount that must arrive, "+(d.fee===null?"payment fee included":"with the "+(d.fee/d.usd*100).toFixed(1)+"% fee ("+d.fee.toFixed(2)+" USD)"),d.amount),...(d.memo?[copyRow("Destination tag (memo), required",d.memo)]:[]),scan("Address ("+where+")",d.address),
    el("p","If less arrives, it is not added until we check it by hand.","dp-fine"),status,
    button("Close and keep browsing","dp-go",()=>dlg.close()),el("p","You get a notification when the payment arrives.","dp-fine dp-mid"));
  }else{
   const top=el("div","","dp-coinline"),name=el("span"),status=el("p","Time is up","dp-status");
   name.append(el("b",d.symbol),el("small",d.network));top.append(mark(d.currency),name);status.setAttribute("role","status");
   wrap.append(top,status,el("p","Do not send coins to this address now. If you already sent them, you get a notification when they arrive.","dp-fine"),button("New top-up","dp-go",()=>{openId=null;draw();}));
  }
  main.replaceChildren(wrap);main.dataset.shown=shownKey(d);
 }
 function draw(){
  const d=np.deposits.find(x=>x.id===openId);main.dataset.shown="";say("");
  const skins=d?isSkins(d):way==="skins"&&np.skins;
  test.hidden=!np.sandbox;test.textContent=skins?"Test mode. These skins are made up, and no trade offer is sent.":"Test mode. Send test coins only, never real ones: real funds sent here are lost.";if(d)drawPay(d);else if(way==="skins"&&np.skins)drawSkins();else drawForm();dlg.scrollTop=0;
 }
 // tells the wallet to reload its list
 const changed=()=>document.dispatchEvent(new CustomEvent("deposit:changed"));

 /* ---------- the cards ---------- */
 const KEY="depositTold",HIDE={seen:12,hold:20,done:15,late:20},LATE_MS=2*3600e3; // seconds on screen; the others stay until closed
 const box=el("div","","dp-notes"),cards=new Map(),last=new Map();
 // What the player was already told about each top-up, kept for the next visit. "" = started, nothing told yet.
 let told={};try{told=JSON.parse(localStorage.getItem(KEY))||{};}catch{}
 const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(told));}catch{}};
 const moving=d=>["wait","seen","offer","hold"].includes(phase(d))||(phase(d)==="late"&&Date.now()-d.at<LATE_MS);
 const what=d=>usd(d.usd)+" in "+d.symbol,isSkins=d=>d.kind==="skins";
 const text=d=>({
  wait:["Waiting for your payment",what(d)],
  seen:["Payment seen",what(d)+". It is added once the network confirms it."],
  offer:[d.offer?.id?"Your trade offer is ready":"Preparing your trade offer",what(d)],
  hold:["Skins received",what(d)+". The SD is added "+(d.holdUntil?"about "+day(d.holdUntil):"in about 7 days")+"."],
  done:["+"+money(isSkins(d)?d.units:d.usd)+" added to your balance",d.bonus>0?"+"+money(d.bonus)+" bonus for SpinCounter entries":what(d)],
  late:["Time to pay is up",what(d)+". Do not send coins to this address now."],
  check:["Less than the full amount arrived",what(d)+". We are checking it by hand."],
  over:[d.status==="refunded"?"Top-up refunded":d.status==="cancelled"?"No trade was made":"Top-up failed",what(d)],
 })[phase(d)];
 function hide(id,p){told[id]=p;save();cards.get(id)?.node.remove();cards.delete(id);}
 function card(d,p){
  const node=el("section","","dp-note "+p),[head,body]=text(d),mid=el("div"),line=el("small",body);
  mid.append(el("b",head),line);
  if(p==="wait"){const left=el("span","","dp-left");left.setAttribute("role","timer");line.append(", ",left);mid.append(button("Show address","",()=>open(d.id)));}
  if(p==="offer")mid.append(button("Show the offer","",()=>open(d.id)));
  if(p==="late")mid.append(button("New top-up","",()=>{hide(d.id,p);open();}));
  const close=button("×","dp-close",()=>hide(d.id,p));close.setAttribute("aria-label","Close: "+head);
  node.append(mark(d.currency),mid,close);return {node,p,ready:Boolean(d.offer?.id),left:HIDE[p]||0};
 }
 function drawCards(){
  const list=(np?.deposits||[]).filter(d=>told[d.id]!==phase(d)&&!(dlg.open&&openId===d.id)).slice(0,3),want=new Set(list.map(d=>d.id));
  for(const [id,c] of cards)if(!want.has(id)){c.node.remove();cards.delete(id);}
  for(const d of list){
   const p=phase(d),ready=Boolean(d.offer?.id);let c=cards.get(d.id);
   if(c?.p!==p||c.ready!==ready){
    if(!box.isConnected){box.setAttribute("role","status");document.body.append(box);font();}
    const fresh=card(d,p);if(c)c.node.replaceWith(fresh.node);else box.append(fresh.node);cards.set(d.id,c=fresh);
   }
   const left=c.node.querySelector(".dp-left");if(left)left.textContent=minutes(d.ends-Date.now())+" left";
  }
 }
 // Every answer from the server comes through here.
 function take(data){
  np=data;timed(np.deposits);let news=false;
  for(const d of np.deposits){
   const p=phase(d),was=last.get(d.id);last.set(d.id,p);
   // an old one this browser knows nothing about is no news
   if(!(d.id in told)||(p==="late"&&!moving(d)))told[d.id]=moving(d)?"":p;
   if(!was||was===p)continue;
   news=true;
   if(p==="late")continue;
   window.spinAlerts?.tell(p==="done"?"won":["seen","offer","hold"].includes(p)?null:"end",...text(d).map(s=>s.replace(/\$([\d.,]*\d)/g,"$1 SD")));
   if(p==="done")window.spinRefresh?.();
  }
  told=Object.fromEntries(np.deposits.map(d=>[d.id,told[d.id]]));save();
  const d=dlg.open&&np.deposits.find(x=>x.id===openId);
  if(d&&!isSkins(d)&&!["wait","late"].includes(phase(d)))dlg.close();
  drawCards();if(news)changed();
 }

 /* ---------- following the payments ---------- */
 let on=false,off=false,loading=false,loadedAt=0,turn=0,made=0;
 async function load(){
  if(loading||off)return;loading=true;loadedAt=Date.now();
  // the server asks NOWPayments about one payment per request: the open window's, or each in turn
  const list=(np?.deposits||[]).filter(moving),d=list.find(x=>dlg.open&&x.id===openId)||list[turn++%list.length],before=made;
  try{const data=await get("/api/deposits"+(d?"?watch="+d.id:""));if(on&&made===before)take(data);}
  catch(e){if(e.status===404||e.status===401)off=true;if(e.status===401&&dlg.open)say("You are signed out. Sign in again to see how it goes.");}
  loading=false;
 }
 // every second: the time left, cards that have been up long enough, and the next look at the server
 function tick(){
  if(!np)return;
  const d=dlg.open&&np.deposits.find(x=>x.id===openId);
  if(d){if(main.dataset.shown!==shownKey(d))drawPay(d);const left=main.querySelector(".dp-left");if(left)left.textContent=minutes(d.ends-Date.now());}
  else if(dlg.open&&bag&&!bag.old&&bag.ends<=Date.now()&&!busy){bag.old=true;freshBag?.();}
  if(!document.hidden&&!document.querySelector("dialog[open]"))for(const [id,c] of cards)if(c.left&&!c.node.matches(":hover,:focus-within")&&!--c.left)hide(id,c.p);
  drawCards();
  const list=np.deposits.filter(moving);
  if(list.length&&Date.now()-loadedAt>=(d&&phase(d)!=="hold"?5000:list.some(x=>!["late","hold"].includes(phase(x)))?10000:60000))load();
 }
 // The page calls this with true once the player is signed in and top-ups are on, and with false after signing out.
 function follow(yes){
  if(yes===on)return;on=yes;
  if(on){off=false;clock??=setInterval(tick,1000);load();}
  else{clearInterval(clock);clock=null;np=null;last.clear();drawCards();}
 }

 // usd: the amount to start with
 async function open(id=null,usd=null){
  font();
  let data;
  try{[data,promo]=await Promise.all([get("/api/deposits"),get("/api/promo").catch(()=>null)]);}
  catch(e){location.href=e.status===401?"/auth/steam":"/wallet";return;}
  if(!on){on=true;clock??=setInterval(tick,1000);}
  if(usd){amount=String(usd);way="crypto";}
  openId=id;drawSkins.tried=false;take(data);
  // paid while the card was on screen: there is no address to show any more
  if(id&&!["wait","late"].includes(last.get(id))&&!np.deposits.some(d=>d.id===id&&isSkins(d)))return;
  // the coin of the last top-up, else the lowest known fee
  if(!np.coins.some(c=>c.key===coin))coin=np.coins.find(c=>c.key===np.deposits.find(d=>!isSkins(d))?.currency)?.key||np.coins.reduce((a,c)=>c.net!==null&&(a.net===null||c.net<a.net)?c:a).key;
  if(!dlg.isConnected)document.body.append(dlg);
  draw();if(!dlg.open)dlg.showModal();drawCards();
  main.querySelector(".dp-coin :checked")?.closest(".dp-coin").scrollIntoView({block:"nearest"});
 }
 window.spinDeposit={open,follow,STATUS,kit:{el,button,money,mark,get,post,frame,stepList}};

 // back from the wallet app or another tab: look at once
 document.addEventListener("visibilitychange",()=>{if(on&&!document.hidden&&Date.now()-loadedAt>3000)load();});
 document.addEventListener("click",e=>{
  const a=e.target.closest?.('a[href="/wallet"]');
  if(!a||a.id==="walletLink"||e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey)return;
  e.preventDefault();open();
 });
})();
