(()=>{
 "use strict";
 const by=id=>document.getElementById(id);
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const money=n=>"$"+Number(n).toLocaleString("en-US");
 const when=ms=>new Date(ms).toLocaleString();
 const link=(href,text)=>{const a=el("a",text);a.href=href;a.target="_blank";a.rel="noopener noreferrer";return a;};
 let data=null;

 function error(msg){const e=by("error");e.textContent=msg||"";e.hidden=!msg;}
 async function get(path){const r=await fetch(path,{headers:{accept:"application/json"}});const b=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(b.error||"HTTP "+r.status),{status:r.status});return b;}
 async function post(path,body){const r=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-spin-action":"1"},body:JSON.stringify(body)});const b=await r.json().catch(()=>({}));if(!r.ok)throw new Error(b.error||"HTTP "+r.status);return b;}

 function withdrawalItem(w,admin){
  const li=el("li");
  li.append(el("span",money(w.units)+" "+w.token+" on "+w.chain+(admin?" · "+w.user+" (KYC "+w.kyc+")":"")),el("span",w.to),el("span",w.status,"w-status"),el("small",when(w.created)));
  if(w.explorer)li.append(link(w.explorer,"transaction"));
  if(w.note)li.append(el("small",w.note));
  if(!admin&&w.status==="requested"){const b=el("button","Cancel","btn");b.type="button";b.onclick=()=>act(()=>post("/api/withdraw/cancel",{id:w.id}));li.append(b);}
  if(admin&&w.status==="requested"){
   const ok=el("button","Approve","btn primary"),no=el("button","Reject","btn");ok.type=no.type="button";
   ok.onclick=()=>{if(confirm("Approve "+money(w.units)+" "+w.token+" to "+w.to+"? The signer will send it."))act(()=>post("/api/admin/approve",{id:w.id}));};
   no.onclick=()=>{const note=prompt("Reason (the player sees it)")??"";act(()=>post("/api/admin/reject",{id:w.id,note}));};
   li.append(ok,no);
  }
  return li;
 }

 function render(){
  const d=data;
  by("balance").textContent=money(d.balance);
  by("testnet").hidden=!d.testnet;by("mode").textContent=d.testnet?"Testnet":"Wallet";
  by("deposit").hidden=by("withdraw").hidden=false;
  by("address").textContent=d.address;
  by("networks").replaceChildren(...d.chains.map(c=>el("li",c.name+": "+c.tokens.join(", ")+" · credited after "+c.wait+(c.error?" · "+c.error:""))));
  by("unitNote").textContent="1 balance unit = "+money(d.unitCents/100)+". Cents below a whole unit wait for your next deposit"+(d.changeCents?" (now "+d.changeCents+"¢)":"")+".";
  by("deposits").replaceChildren(...(d.deposits.length?d.deposits.map(x=>{const li=el("li");li.append(el("span",x.amount+" "+x.token+" on "+x.chain),el("span","+"+money(x.units)),el("small",when(x.at)));if(x.explorer)li.append(link(x.explorer,"transaction"));return li;}):[el("li","No deposits yet")]));
  by("kycNote").textContent=d.kyc==="approved"?"Identity verified.":"Before your first withdrawal we verify your identity (18+, one person, one account). Status: "+d.kyc+".";
  const sel=by("wToken"),keep=sel.value;
  sel.replaceChildren(...d.chains.flatMap(c=>c.tokens.map(t=>{const o=el("option",t+" on "+c.name);o.value=c.key+"|"+t;return o;})));
  if(keep)sel.value=keep;
  by("wUnits").min=d.limits.min;by("wUnits").max=d.limits.max;
  by("limits").textContent="From "+money(d.limits.min)+" to "+money(d.limits.max)+" per withdrawal, "+money(d.limits.daily)+" a day. The host approves each one by hand.";
  by("withdrawals").replaceChildren(...(d.withdrawals.length?d.withdrawals.map(w=>withdrawalItem(w,false)):[el("li","None yet")]));
 }
 function renderAdmin(a){
  by("admin").hidden=false;
  by("waiting").replaceChildren(...(a.waiting.length?a.waiting.map(w=>withdrawalItem(w,true)):[el("li","Nothing waiting")]));
  by("recent").replaceChildren(...a.recent.map(w=>withdrawalItem(w,true)));
  by("kycList").replaceChildren(...a.kyc.map(k=>el("li",k.user+" · "+k.status+(k.birthDate?" · born "+k.birthDate:"")+(k.note?" · "+k.note:"")+" · "+when(k.at))));
  if(a.networks)by("status").textContent="Hot wallet "+a.hotWallet+(a.coldWallet?"\nCold wallet "+a.coldWallet:"")+"\n"+JSON.stringify(a.networks,null,1);
 }

 async function load(){
  try{
   data=await get("/api/wallet");render();
   if(data.host)renderAdmin(await get("/api/admin/wallet"));
   error("");
  }catch(e){if(e.status===401){by("signin").hidden=false;}else error(e.message);}
 }
 async function act(work){try{const r=await work();if(r&&r.waiting)renderAdmin(r);await load();}catch(e){error(e.message);}}

 by("copy").onclick=()=>navigator.clipboard?.writeText(by("address").textContent);
 by("wForm").onsubmit=e=>{e.preventDefault();const [chain,token]=by("wToken").value.split("|");
  act(()=>post("/api/withdraw",{chain,token,to:by("wTo").value.trim(),units:Number(by("wUnits").value)}));};
 by("kForm").onsubmit=e=>{e.preventDefault();
  act(()=>post("/api/admin/kyc",{user:by("kUser").value.trim(),status:by("kStatus").value,docNumber:by("kDoc").value,birthDate:by("kBirth").value,note:by("kNote").value}));};
 load();setInterval(()=>{if(document.visibilityState==="visible")load();},10000);
})();
