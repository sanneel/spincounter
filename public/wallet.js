(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 // SD (SpinDollar) is the site coin, written "$10" (coin.js shows the coin icon); real dollars are written "USD". A deposit is credited in S$ at once (stablecoins 1:1, BTC/LTC at the price when it confirms);
 // a withdrawal sells S$ back: stablecoins at the same rate, BTC/LTC at the price when the host approves.
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const usd=n=>Number(n).toLocaleString("en-US",{maximumFractionDigits:2})+" USD";
 const when=ms=>new Date(ms).toLocaleString();
 const link=(href,text)=>{const a=el("a",text);a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;};
 const PLACEHOLDER={evm:"0x…",tron:"T…",bitcoin:"bc1…",btcTestnet4:"tb1…",litecoin:"ltc1…",ltcTestnet:"tltc1…"};
 let data=null,codeRequired=false,promo=null,np=null,out=null;

 function error(msg){const e=by("error");e.textContent=msg||"";e.hidden=!msg;}
 async function get(path){const r=await fetch(path,{headers:{accept:"application/json"}});const b=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(b.error||"HTTP "+r.status),{status:r.status});return b;}
 async function post(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}

 const chainOf=key=>data?.chains.find(c=>c.key===key);
 const priceOf=(chain,token)=>{const coin=chainOf(chain)?.priced?.[token];return coin?data.prices?.[coin]??null:null;};
 // what the player receives for `units` S$ on this network, before the host approves
 function estimate(chain,token,units){
  const c=chainOf(chain),fee=c?.fee??0,value=(units-fee)*(data.unitCents/100);
  if(!c||value<=0)return null;
  if(!c.priced?.[token])return value.toLocaleString("en-US")+" "+token;
  const p=priceOf(chain,token);
  return p?"about "+(value/p).toFixed(8).replace(/0+$/,"")+" "+token:null;
 }
 function payout(w){
  if(w.payout)return w.payout+" "+w.token;
  const e=data&&estimate(w.chain,w.token,w.units);
  return (e||w.token)+(w.status==="requested"?" (fixed when approved)":"");
 }

 function withdrawalItem(w,admin){
  const li=el("li");
  li.append(el("span",money(w.units)+" → "+payout(w)+" on "+w.network+(w.fee?" ($"+w.fee+" network fee)":"")+(admin?" · "+w.user+(w.kyc?" (KYC "+w.kyc+(w.withdrawn!==undefined?", "+money(w.withdrawn)+" withdrawn in total":"")+(w.kycNeeded?", needs KYC before approval":"")+")":""):"")),el("span",w.to),el("span",w.status,"w-status"),el("small",when(w.created)));
  if(w.explorer)li.append(link(w.explorer,"transaction"));
  if(w.note)li.append(el("small",w.note));
  if(!admin&&w.status==="requested"){const b=el("button","Cancel","btn");b.type="button";b.onclick=()=>act(()=>post("/api/withdraw/cancel",{id:w.id}));li.append(b);}
  if(admin&&w.status==="requested"){
   const ok=el("button","Approve","btn primary"),no=el("button","Reject","btn");ok.type=no.type="button";
   ok.onclick=()=>{if(confirm("Approve "+money(w.units)+" → "+payout(w)+" to "+w.to+"? "+(w.payout?"":"The amount is fixed at the price right now. ")+"The signer will send it.")){
    // every approval needs a fresh code from the authenticator app
    const code=codeRequired?prompt("6-digit code from your authenticator app"):"";
    if(code!==null)act(()=>post("/api/admin/approve",{id:w.id,code}));
   }};
   no.onclick=()=>{const note=prompt("Reason (the player sees it)")??"";act(()=>post("/api/admin/reject",{id:w.id,note}));};
   li.append(ok,no);
  }
  // Approved but not signed yet, e.g. held by the signer's 24-hour cap: the host can still stop it.
  // The server refuses if the signer got to it first.
  if(admin&&w.status==="approved"){
   const no=el("button","Reject","btn");no.type="button";
   no.onclick=()=>{const note=prompt("Reject this approved withdrawal before it is signed? The player gets "+money(w.units)+" back. Reason (the player sees it)");if(note!==null)act(()=>post("/api/admin/reject",{id:w.id,note}));};
   li.append(no);
  }
  return li;
 }

 // One row per deposit address: EVM networks share one, BTC, LTC and TRON have their own.
 function addressRow(address,nets){
  const li=el("li","","w-net");
  const head=el("div");head.append(el("b",nets.map(c=>c.name).join(", ")),el("span"," · "+[...new Set(nets.flatMap(c=>c.tokens))].join(", ")));
  const code=el("code",address),copy=el("button","Copy","btn");copy.type="button";copy.onclick=()=>navigator.clipboard?.writeText(address);
  const addr=el("div","","w-addr");addr.append(code,copy);
  const notes=nets.map(c=>{
   const coin=Object.values(c.priced||{})[0],p=coin&&data.prices?.[coin];
   return c.name+": credited after "+c.wait+(coin?" · 1 "+coin+(p?" ≈ "+usd(p):" price unavailable right now")+", counted at the price when it confirms":"")+(c.error?" · "+c.error:"");
  });
  li.append(head,addr,...notes.map(n=>el("small",n)));
  return li;
 }

 function renderNp(){
  by("balance").textContent=money(np.balance);by("testnet").hidden=!np.sandbox;by("mode").textContent=np.sandbox?"Test mode":"Wallet";
  by("deposit").hidden=by("npBox").hidden=false;
  by("npList").replaceChildren(...(np.deposits.length?np.deposits.map(d=>{
   const li=el("li");li.append(el("span",usd(d.usd)+" in "+d.symbol+" on "+d.network),el("span",window.spinDeposit.STATUS[d.status],"w-status"),el("small",when(d.at)));
   if(d.status==="waiting"&&d.left>0){const b=el("button","Show address","btn");b.type="button";b.onclick=()=>window.spinDeposit.open(d.id);li.append(b);}
   return li;
  }):[el("li","No top-ups yet")]));
 }

 // Withdrawals from the NOWPayments balance: the address alone says which coin it is.
 const OUT_STATUS={requested:"Waiting for approval",approved:"Approved, being sent",paid:"Sent",rejected:"Rejected",cancelled:"Cancelled"};
 const coinOf=a=>out.coins.find(c=>c.key===(/^0x/i.test(a)?"usdtbsc":/^T/.test(a)?"usdttrc20":/^(ltc1|[LM])/i.test(a)?"ltc":/^(bc1|[13])/i.test(a)?"btc":""));
 const amount=n=>Number(n.toFixed(n<1?6:2)).toLocaleString("en-US",{maximumFractionDigits:6});
 function outQuote(){
  const c=coinOf(by("wTo").value.trim()),units=Number(by("wUnits").value);
  if(!c)return by("wTo").value.trim()?"Paste an address for USDT on BSC or Tron, LTC or BTC.":"";
  const name=c.symbol+" on "+c.network,get=units&&c.perUsd!==null&&c.fee!==null?units*c.perUsd-c.fee:null;
  if(get!==null&&(get<=0||units*c.perUsd<c.min))return name+": this amount is too small. The network fee is "+amount(c.fee)+" "+c.symbol+".";
  return "Sent as "+name+". "+(get!==null?"You receive about "+amount(get)+" "+c.symbol+" after the "+amount(c.fee)+" "+c.symbol+" network fee.":"The network fee is taken from the amount.");
 }
 function renderOut(){
  by("withdraw").hidden=false;by("wTokenBox").hidden=by("kycNote").hidden=by("wOff").hidden=true;
  by("wTo").placeholder="Paste your wallet address";
  by("wUnits").min=out.min;by("wUnits").max=Math.min(out.max,Math.max(out.min,out.balance));
  by("limits").textContent="USDT on BSC or Tron, LTC and BTC. From "+money(out.min)+" to "+money(out.max)+" at a time. Each withdrawal is approved by hand.";
  by("withdrawals").replaceChildren(...(out.withdrawals.length?out.withdrawals.map(w=>{
   const li=el("li");li.append(el("span",money(w.units)+" in "+w.symbol+" on "+w.network),el("span",OUT_STATUS[w.status],"w-status"),el("small",when(w.at)),el("small",w.address,"w-to"));
   if(w.txid)li.append(el("small","Transaction "+w.txid,"w-to"));
   if(w.note)li.append(el("small",w.note,"w-to"));
   if(w.status==="requested"){const b=el("button","Cancel","btn");b.type="button";b.onclick=()=>act(()=>post("/api/withdraw/cancel",{id:w.id}));li.append(b);}
   return li;
  }):[el("li","None yet")]));
  by("wQuote").textContent=outQuote();
 }

 function quote(){
  if(out){by("wQuote").textContent=outQuote();return;}
  const [chain,token]=by("wToken").value.split("|"),c=chainOf(chain);if(!c)return;
  by("wTo").placeholder=PLACEHOLDER[c.family==="evm"?"evm":c.family==="tron"?"tron":c.key]||"";
  const units=Number(by("wUnits").value),e=units?estimate(chain,token,units):null;
  by("wQuote").textContent=(c.fee?"Network fee $"+c.fee+", taken from the amount. ":"")+(e?"You receive "+e+(c.priced?.[token]?", fixed at the price when the host approves.":"."):"");
 }

 function render(){
  const d=data;
  by("balance").textContent=money(d.balance);
  by("testnet").hidden=!d.testnet;by("mode").textContent=d.testnet?"Testnet":"Wallet";
  by("deposit").hidden=by("withdraw").hidden=by("chainBox").hidden=false;
  by("wOff").hidden=d.canWithdraw;by("wForm").hidden=by("kycNote").hidden=by("limits").hidden=!d.canWithdraw;
  const groups=new Map();for(const c of d.chains){if(!c.address)continue;if(!groups.has(c.address))groups.set(c.address,[]);groups.get(c.address).push(c);}
  by("networks").replaceChildren(...[...groups].map(([a,nets])=>addressRow(a,nets)));
  by("unitNote").textContent="Top-ups turn into SD (SpinDollar) right away: 1 SD = "+usd(d.unitCents/100)+". USDC and USDT count 1:1; BTC and LTC at the market price when they confirm. Cents below a whole SD wait for your next top-up"+(d.changeCents?" (now "+d.changeCents+"¢)":"")+".";
  by("deposits").replaceChildren(...(d.deposits.length?d.deposits.map(x=>{const li=el("li");li.append(el("span",x.amount+" "+x.token+" on "+x.network+(x.price?" at "+usd(x.price):"")),el("span","+"+money(x.units)),el("small",when(x.at)));if(x.explorer)li.append(link(x.explorer,"transaction"));return li;}):[el("li","No top-ups yet")]));
  by("kycNote").textContent=d.kyc==="approved"?"Identity verified."
   :d.kyc!=="none"?"We need to verify your identity (18+, one person, one account) before your next withdrawal. Status: "+d.kyc+"."
   :d.kycFreeLeft>0?"You can withdraw "+money(d.kycFreeLeft)+" more without an identity check. Above that we verify your identity (18+, one person, one account)."
   :"To withdraw more, we verify your identity (18+, one person, one account).";
  const sel=by("wToken"),keep=sel.value;
  sel.replaceChildren(...d.chains.flatMap(c=>c.tokens.map(t=>{const o=el("option",t+" on "+c.name);o.value=c.key+"|"+t;return o;})));
  if(keep)sel.value=keep;
  by("wUnits").min=d.limits.min;by("wUnits").max=d.limits.max;
  by("limits").textContent="From "+money(d.limits.min)+" to "+money(d.limits.max)+" per withdrawal, "+money(d.limits.daily)+" a day. "+(d.limits.auto?"Up to "+money(d.limits.auto)+" goes out automatically; larger withdrawals are approved by hand.":"The host approves each one by hand.");
  by("withdrawals").replaceChildren(...(d.withdrawals.length?d.withdrawals.map(w=>withdrawalItem(w,false)):[el("li","None yet")]));
  quote();
 }
 function renderAdmin(a){
  by("admin").hidden=false;by("adminLocked").hidden=true;if("codeRequired" in a)codeRequired=Boolean(a.codeRequired);
  by("waiting").replaceChildren(...(a.waiting.length?a.waiting.map(w=>withdrawalItem(w,true)):[el("li","Nothing waiting")]));
  by("recent").replaceChildren(...a.recent.map(w=>withdrawalItem(w,true)));
  by("kycRule").textContent=a.kycThreshold?"Players can withdraw "+money(a.kycThreshold)+" in total without KYC. Set the decision to required to ask a player for KYC before their next withdrawal, whatever the amount.":"KYC is needed before every player's first withdrawal (KYC_THRESHOLD=0).";
  by("kycList").replaceChildren(...a.kyc.map(k=>el("li",k.user+" · "+k.status+(k.birthDate?" · born "+k.birthDate:"")+(k.note?" · "+k.note:"")+" · "+when(k.at))));
  if(a.networks)by("status").textContent="Hot wallet\n"+Object.entries(a.hot||{}).map(([k,v])=>"  "+k+": "+v).join("\n")+(a.coldWallet?"\nCold wallet "+a.coldWallet:"")
   +"\nPrices "+JSON.stringify(a.prices)+(a.priceError?" ("+a.priceError+")":"")+"\n"+JSON.stringify(a.networks,null,1);
 }

 // Bonus S$ and the invite link (promotions). Shown even while crypto payments are off.
 function renderPromo(p){
  promo=p;
  const b=p.bonus,o=b.offer;
  by("bonus").hidden=!(b.balance||o);
  by("bonusBalance").textContent=money(b.balance);
  by("bonusRule").textContent="Wheel entries only";
  by("bonusMeter").hidden=!o;
  if(o){by("bonusBar").style.width=Math.round(100*(o.wagerTotal-o.wagerLeft)/o.wagerTotal)+"%";
   by("bonusLeft").textContent=money(o.wagerLeft)+" of wheel entries left to play by "+new Date(o.expires).toLocaleDateString()+". Then up to "+money(o.cashCap)+" becomes cash.";}
  else by("bonusLeft").textContent="";
  const f=p.firstDeposit;
  by("fdOffer").hidden=!f.available||Boolean(np);
  by("fdOptin").checked=f.optedIn;
  by("fdText").textContent=f.percent+"% first top-up bonus, up to "+money(f.cap);
  const r=p.referral;by("invite").hidden=!r;
  if(r){by("inviteLink").textContent=location.origin+"/r/"+r.code;by("invFriends").textContent=r.friends;by("invActive").textContent=r.active;by("invOpen").textContent=money(r.open);by("invPaid").textContent=money(r.paid);}
 }
 function showTerms(kind){
  if(!promo)return;
  by("termsTitle").textContent=kind==="bonus"?"Bonus terms":"Invite terms";
  by("termsList").replaceChildren(...window.promoTerms(promo,money)[kind].map(t=>el("li",t)));
  by("terms").showModal();
 }
 document.addEventListener("click",e=>{const t=e.target.closest?.("[data-terms]");if(t)showTerms(t.dataset.terms);});
 by("termsClose").onclick=()=>by("terms").close();
 by("inviteCopy").onclick=()=>navigator.clipboard?.writeText(by("inviteLink").textContent);
 by("fdOptin").onchange=e=>act(async()=>renderPromo(await post("/api/promo/optin",{offer:"first-deposit",on:e.target.checked})));

 async function load(){
  try{renderPromo(await get("/api/promo"));}catch(e){if(e.status===401){by("signin").hidden=false;return;}}
  let npError="";
  try{np=await get("/api/deposits");renderNp();by("fdOffer").hidden=true;}catch(e){if(e.status!==404&&e.status!==401)npError=e.message;}
  if(np?.canWithdraw)try{
   const first=!out;out=await get("/api/withdrawals");renderOut();
   if(first&&location.hash==="#withdraw"){by("withdraw").scrollIntoView();by("wTo").focus();}
  }catch(e){if(e.status!==404&&e.status!==401)npError=e.message;}
  try{
   data=await get("/api/wallet");render();
   if(data.host){
    // a locked back office: approvals wait until it is unlocked with the authenticator code
    try{renderAdmin(await get("/api/admin/wallet"));}
    catch(e){if(e.status!==401)throw e;by("admin").hidden=true;by("adminLocked").hidden=false;}
   }
   error(npError);
  }catch(e){if(e.status===401){by("signin").hidden=false;}else if(e.status===404&&promo){/* crypto payments off: no addresses of our own, no withdrawals */error(npError);}else error(e.message);}
 }
 async function act(work){try{const r=await work();if(r&&r.waiting)renderAdmin(r);await load();}catch(e){error(e.message);}}

 by("npOpen").onclick=()=>window.spinDeposit.open();
 document.addEventListener("deposit:changed",()=>load());
 by("wToken").onchange=by("wUnits").oninput=by("wTo").oninput=quote;
 by("wForm").onsubmit=e=>{e.preventDefault();
  if(out){const b=e.submitter;if(b)b.disabled=true;
   act(async()=>{await post("/api/withdraw",{address:by("wTo").value.trim(),units:Number(by("wUnits").value)});by("wForm").reset();}).finally(()=>{if(b)b.disabled=false;});return;}
  const [chain,token]=by("wToken").value.split("|");
  act(()=>post("/api/withdraw",{chain,token,to:by("wTo").value.trim(),units:Number(by("wUnits").value)}));};
 by("kForm").onsubmit=e=>{e.preventDefault();
  act(()=>post("/api/admin/kyc",{user:by("kUser").value.trim(),status:by("kStatus").value,docNumber:by("kDoc").value,birthDate:by("kBirth").value,note:by("kNote").value}));};
 load();setInterval(()=>{if(document.visibilityState==="visible")load();},10000);
})();
