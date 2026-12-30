// Withdrawals for the NOWPayments money. A player asks in the withdraw window, the host approves with a fresh code.
// By hand: the host sends the coins from the NOWPayments dashboard and marks the request paid.
// Automatic (config.payout): the server prepares a payout and the host releases it with the NOWPayments 2FA code.
// NOWPayments moves nothing before that code and drops an unconfirmed payout after an hour, so preparing one
// twice cannot pay twice. While a payout could still go out, the SD is not given back and no new one is made.
import {randomBytes} from 'node:crypto';
import {isAddress,getAddress,zeroAddress} from 'viem';
import {isTronAddress} from './crypto/tron.mjs';
import {outScript} from './crypto/utxo.mjs';
import {COINS} from './nowpayments.mjs';

// The coins a withdrawal can be paid in, a part of the ones that can be paid in with: the address alone says which it is
// (readAddress), and more networks would share an address format.
const OUT=['ltc','usdtbsc','btc','usdttrc20'];
export const OUT_MIN=10,OUT_MAX=500,OUT_PER_DAY=5;
const DAY=24*3600e3,QUOTE_MS=5*60e3;
const STATES=['creating','waiting','processing','sending','finished','failed','rejected'];
const fail=(code,message)=>Object.assign(new Error(message),{code});

// The address says which coin it is for: the four networks share no address format.
// null = not an address we can pay, or a typo (all four carry a checksum).
export function readAddress(to){
 const a=typeof to==='string'&&to.length<=120?to.trim():'';
 if(isAddress(a,{strict:false}))return getAddress(a)===zeroAddress||/[a-f]/.test(a)&&/[A-F]/.test(a)&&!isAddress(a)?null:{currency:'usdtbsc',address:getAddress(a)};
 if(isTronAddress(a))return {currency:'usdttrc20',address:a};
 const currency=['ltc','btc'].find(net=>outScript(a,{key:net,net}));
 return currency?{currency,address:/^(bc|ltc)1/i.test(a)?a.toLowerCase():a}:null;
}

export function makePayouts({store,config,fetcher=fetch,notify=async()=>{},onWithdrawal=()=>{},log=console,now=()=>Date.now()}){
 const {db,tx,credit}=store.money;
 db.exec(`CREATE TABLE IF NOT EXISTS nowpayments_withdrawals(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,pay_currency TEXT NOT NULL,address TEXT NOT NULL,
   units INTEGER NOT NULL,status TEXT NOT NULL,txid TEXT,note TEXT,decided_by TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS nowpayments_withdrawals_user ON nowpayments_withdrawals(user_id,created_at DESC);`);
 const has=db.columns('nowpayments_withdrawals');
 // the payout at NOWPayments: its batch, its own id, the coins sent and its last known status
 for(const [c,type] of [['batch_id','TEXT'],['payout_id','TEXT'],['amount','REAL'],['payout_status','TEXT']])if(!has.has(c))db.exec(`ALTER TABLE nowpayments_withdrawals ADD COLUMN ${c} ${type}`);
 const q={
  add:db.prepare("INSERT INTO nowpayments_withdrawals(id,user_id,pay_currency,address,units,status,created_at,updated_at) VALUES(?,?,?,?,?,'requested',?,?)"),
  get:db.prepare('SELECT * FROM nowpayments_withdrawals WHERE id=?'),
  mine:db.prepare('SELECT * FROM nowpayments_withdrawals WHERE user_id=? ORDER BY created_at DESC LIMIT 20'),
  all:db.prepare("SELECT * FROM nowpayments_withdrawals ORDER BY status IN ('requested','approved') DESC,created_at DESC LIMIT 200"),
  waiting:db.prepare("SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE status IN ('requested','approved')"),
  open:db.prepare("SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE user_id=? AND status IN ('requested','approved')"),
  today:db.prepare('SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE user_id=? AND created_at>?'),
  ours:db.prepare('SELECT 1 FROM nowpayments_deposits WHERE lower(pay_address)=lower(?) LIMIT 1'),
  sending:db.prepare("SELECT * FROM nowpayments_withdrawals WHERE status='approved' AND batch_id IS NOT NULL AND payout_status!='rejected'"),
  prepared:db.prepare("UPDATE nowpayments_withdrawals SET batch_id=?,payout_id=?,amount=?,payout_status='creating',updated_at=? WHERE id=? AND status='approved' AND batch_id IS NOT DISTINCT FROM ?"),
  payout:db.prepare("UPDATE nowpayments_withdrawals SET payout_status=?,updated_at=? WHERE id=? AND status='approved' AND batch_id=?"),
  // only from the status the caller saw, so two clicks cannot both count
  move:db.prepare('UPDATE nowpayments_withdrawals SET status=?,note=?,txid=?,decided_by=?,updated_at=? WHERE id=? AND status=?'),
 };
 const view=w=>({id:w.id,units:w.units,currency:w.pay_currency,symbol:COINS[w.pay_currency].symbol,network:COINS[w.pay_currency].network,address:w.address,status:w.status,txid:w.txid,note:w.note,at:w.created_at});
 const find=id=>{const w=q.get.get(String(id));if(!w)throw fail(404,'No such withdrawal');return w;};
 const move=(w,to,{note=null,txid=null,by})=>{if(!q.move.run(to,note,txid,by,now(),w.id,w.status).changes)throw fail(409,'This withdrawal has already changed');};

 // What NOWPayments says a payout costs, in the coin itself; null = it did not answer.
 const quotes=new Map();
 async function ask(path,body,token){
  const r=await fetcher(config.base+path,{method:body?'POST':'GET',headers:{'x-api-key':config.apiKey,...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body&&JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(body?20000:8000)});
  const data=await r.json().catch(()=>null);
  if(!r.ok)throw Object.assign(new Error('HTTP '+r.status),{http:r.status,said:String(data?.message||'').replace(/[^\w .,:'()-]/g,' ').slice(0,160)});
  return data;
 }
 function quote(key){
  const hit=quotes.get(key);if(hit&&now()<hit.until)return hit.answer;
  const fresh={until:now()+QUOTE_MS};
  fresh.answer=costs(key).then(x=>{if(x.perUsd===null)fresh.until=now()+30e3;return x;});
  quotes.set(key,fresh);
  return fresh.answer;
 }
 async function costs(key){
  const num=(p,f)=>ask(p).then(x=>{const n=Number(f(x));return Number.isFinite(n)&&n>=0?n:null;}).catch(e=>{log.error('[withdrawals] quote',key,String(e.message).slice(0,80));return null;});
  const [per100,fee,min]=await Promise.all([
   num(`/v1/estimate?amount=100&currency_from=usd&currency_to=${key}`,x=>x.estimated_amount),
   num(`/v1/payout/fee?currency=${key}&amount=100`,x=>x.fee),
   num('/v1/payout-withdrawal/min-amount/'+key,x=>x.result)]);
  return {perUsd:per100?per100/100:null,fee,min};
 }

 async function request(user,{address,units}={}){
  const read=readAddress(address);
  if(!read)throw fail(400,'Check the address. It must be USDT on BSC or Tron, LTC or BTC');
  const {currency,address:to}=read,c=COINS[currency];
  if(q.ours.get(to))throw fail(400,'This is a top-up address. Send to your own wallet');
  if(!Number.isInteger(units)||units<OUT_MIN||units>OUT_MAX)throw fail(400,`Withdraw from S$${OUT_MIN} to S$${OUT_MAX}, whole amounts`);
  const {perUsd,fee,min}=await quote(currency);
  if(perUsd!==null&&(units*perUsd<(min??0)||units*perUsd<=(fee??0)))throw fail(400,`S$${units} is too small for ${c.symbol} on ${c.network}. Withdraw more or use another coin`);
  const id=randomBytes(12).toString('hex');
  tx(()=>{
   if(q.open.get(user).n)throw fail(409,'You already have a withdrawal in progress');
   if(q.today.get(user,now()-DAY).n>=OUT_PER_DAY)throw fail(429,'Too many withdrawals today. Try again tomorrow');
   if(store.ledger.balance(user)<units)throw fail(409,'Not enough balance');
   credit(user,-units,'withdraw','nowpayments:'+id);
   q.add.run(id,user,currency,to,units,now(),now());
  });
  Promise.resolve(notify(`Withdrawal waiting for you: S$${units} in ${c.symbol} on ${c.network}. Approve or reject it in the back office.`)).catch(()=>{});
  return view(q.get.get(id));
 }
 const giveBack=(w,to,by,note)=>{tx(()=>{move(w,to,{note,by});credit(w.user_id,w.units,'withdraw_back','nowpayments:'+w.id);});return w;};
 // Once approved the player cannot cancel: the coins may already be on their way.
 function cancel(user,id){
  const w=find(id);
  if(w.user_id!==user)throw fail(404,'No such withdrawal');
  if(w.status!=='requested')throw fail(409,'This withdrawal is already being sent');
  return giveBack(w,'cancelled',user,null);
 }
 const auto=Boolean(config.payout);
 const busy=new Set();
 async function alone(id,run){
  if(busy.has(id))throw fail(409,'Still working on this withdrawal');
  busy.add(id);try{return await run();}finally{busy.delete(id);}
 }
 const down=(what,w,e)=>{log.error('[withdrawals]',what,w.id,String(e.message).slice(0,80));return fail(502,e.said?'NOWPayments says: '+e.said:'NOWPayments is not answering. Try again in a minute');};
 async function signIn(w){
  try{const r=await ask('/v1/auth',config.payout);if(typeof r?.token==='string'&&r.token)return r.token;throw new Error('no token');}
  catch(e){log.error('[withdrawals] sign-in',w.id,e.http||'no answer');throw fail(502,e.http===400||e.http===401||e.http===403?'NOWPayments refused the sign-in. Check NOWPAYMENTS_PAYOUT_EMAIL and NOWPAYMENTS_PAYOUT_PASSWORD':'NOWPayments is not answering. Try again in a minute');}
 }
 // Asks NOWPayments where the payout stands; finished closes the withdrawal. Returns the fresh row.
 async function check(w){
  const list=(await ask('/v1/payout?limit=20&batch_id='+encodeURIComponent(w.batch_id)))?.payouts;
  const p=Array.isArray(list)?list.find(x=>String(x.id)===w.payout_id):null,status=String(p?.status).toLowerCase();
  if(!STATES.includes(status))throw new Error('payout not found');
  const fresh=find(w.id);
  if(fresh.status!=='approved'||fresh.batch_id!==w.batch_id)return fresh;
  if(status==='finished'){
   move(fresh,'paid',{by:fresh.decided_by,txid:/^\w{1,100}$/.test(p.hash||'')?p.hash:null});
   store.log('auto','withdrawal-paid',w.user_id,'S$'+w.units+' in '+w.pay_currency+' to '+w.address);
  }
  // a confirmed payout can still read "creating" for a moment
  if(status!==fresh.payout_status&&!(status==='creating'&&fresh.payout_status==='confirmed')){
   if(status!=='finished')q.payout.run(status,now(),w.id,w.batch_id);
   log.log('[withdrawals] payout',w.id,status);
   if(status==='failed'||status==='rejected')Promise.resolve(notify(status==='failed'?`Withdrawal ${w.id}: the payout failed at NOWPayments. They may still retry it, so ask their support.`:`Withdrawal ${w.id}: NOWPayments did not send the payout. Send it again or give the SD back in the back office.`)).catch(()=>{});
  }
  return find(w.id);
 }
 // Before a second payout, a payment by hand or giving the SD back: the first payout must be dead for certain.
 async function noPayout(w){
  if(!w.batch_id)return w;
  let fresh;try{fresh=await check(w);}catch(e){throw down('check',w,e);}
  if(fresh.status!=='approved')throw fail(409,'This withdrawal is already closed');
  if(fresh.payout_status!=='rejected')throw fail(409,'The payout at NOWPayments is still open. If nobody confirms it, NOWPayments drops it an hour after it was made');
  return fresh;
 }
 const canSend=id=>{const w=find(id);if(!auto)throw fail(404,'Automatic payouts are off');if(w.status!=='approved')throw fail(409,'Only an approved withdrawal can be sent');return w;};
 // Makes the payout at NOWPayments. No money moves until confirm().
 const send=id=>alone(String(id),async()=>{
  const w=await noPayout(canSend(id)),c=COINS[w.pay_currency],{perUsd}=await quote(w.pay_currency);
  if(perUsd===null)throw fail(502,'NOWPayments did not give a price. Try again in a minute');
  const amount=Math.floor(w.units*perUsd*1e6+1e-6)/1e6; // they take 6 decimals at most
  let held;try{held=Number((await ask('/v1/balance'))?.[w.pay_currency]?.amount??0);}catch(e){throw down('balance',w,e);}
  if(!(held>=amount))throw fail(409,`The NOWPayments balance has ${held||0} ${c.symbol} on ${c.network} and this needs ${amount}. Convert it there under Balance, then press Send`);
  const token=await signIn(w);
  let made;try{made=await ask('/v1/payout',{withdrawals:[{address:w.address,currency:w.pay_currency,amount,unique_external_id:w.id}]},token);}catch(e){throw down('create',w,e);}
  const p=made?.withdrawals?.[0];
  if(!made?.id||!p?.id||made.withdrawals.length!==1||String(p.address).toLowerCase()!==w.address.toLowerCase()||String(p.currency).toLowerCase()!==w.pay_currency||Number(p.amount)!==amount)throw down('create',w,new Error('unexpected answer'));
  if(!q.prepared.run(String(made.id),String(p.id),amount,now(),w.id,w.batch_id).changes)throw fail(409,'This withdrawal has already changed');
  return find(w.id);
 });
 // Releases the payout with the code from the NOWPayments account's own 2FA (app or email).
 const confirm=(id,code)=>alone(String(id),async()=>{
  const w=canSend(id),given=String(code??'').trim();
  if(w.payout_status!=='creating')throw fail(409,'There is no payout waiting for a code');
  if(!/^\d{6}$/.test(given))throw fail(400,'Enter the 6-digit code NOWPayments gives you');
  const token=await signIn(w);
  try{await ask(`/v1/payout/${encodeURIComponent(w.batch_id)}/verify`,{verification_code:given},token);}
  catch(e){
   // without a clear no, it may have gone through: the next checks tell
   if(e.http>=400&&e.http<500)throw down('confirm',w,e);
   log.error('[withdrawals] confirm',w.id,String(e.message).slice(0,80));
   await check(w).catch(()=>{});
   throw fail(502,'NOWPayments did not answer. Look at the status here before you try again');
  }
  q.payout.run('confirmed',now(),w.id,w.batch_id);
  return find(w.id);
 });
 // On a timer: where are the payouts that are on their way?
 async function follow(){
  for(const w of q.sending.all())if(!busy.has(w.id))await alone(w.id,()=>check(w)).catch(e=>log.error('[withdrawals] check',w.id,String(e.message).slice(0,80)));
 }

 function approve(by,id){
  const w=find(id);if(w.status!=='requested')throw fail(409,'Only a new request can be approved');
  move(w,'approved',{by});
  // Accounts paid out to one address are linked (promotions.mjs), under the same key as in crypto/wallet.mjs.
  // Not on a request: anyone could type in someone else's address.
  const a=w.address,chain={usdtbsc:'evm',usdttrc20:'tron',btc:'bitcoin',ltc:'litecoin'}[w.pay_currency];
  try{onWithdrawal(w.user_id,chain+':'+(chain==='tron'?a:a.toLowerCase()));}catch(e){log.error('[withdrawals] onWithdrawal',String(e?.message||e).slice(0,200));}
  return w;
 }
 const reject=(by,id,note)=>alone(String(id),async()=>{
  const w=find(id);if(w.status!=='requested'&&w.status!=='approved')throw fail(409,'This withdrawal is already closed');
  return giveBack(await noPayout(w),'rejected',by,String(note||'').trim().slice(0,200)||null);
 });
 const paid=(by,id,txid)=>alone(String(id),async()=>{
  const w=find(id),t=String(txid||'').trim();
  if(w.status!=='approved')throw fail(409,'Approve it first');
  if(!/^\w{0,100}$/.test(t))throw fail(400,'That is not a transaction ID');
  await noPayout(w);move(w,'paid',{by,txid:t||null});return w;
 });

 return {request,cancel,approve,send,confirm,follow,reject,paid,auto,
  waiting:()=>q.waiting.get().n,
  mine:user=>q.mine.all(user).map(view),
  coins:()=>Promise.all(OUT.map(async key=>{const c=COINS[key],{perUsd,fee,min}=await quote(key);return {key,symbol:c.symbol,network:c.network,perUsd,fee,min};})),
  admin:async()=>Promise.all(q.all.all().map(async w=>{const p=w.status==='requested'||w.status==='approved'?(await quote(w.pay_currency)).perUsd:null;return {...view(w),user:w.user_id,coins:w.amount??(p===null?null:w.units*p),payout:w.payout_status};})),
 };
}
