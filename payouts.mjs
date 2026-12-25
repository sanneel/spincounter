// Withdrawals for the NOWPayments money. A player asks on /wallet, the host approves with a fresh code,
// sends the coins from the NOWPayments dashboard and marks the request paid. Nothing here sends money:
// the server has no NOWPayments password, so it could not.
import {randomBytes} from 'node:crypto';
import {isAddress,getAddress,zeroAddress} from 'viem';
import {isTronAddress} from './crypto/tron.mjs';
import {outScript} from './crypto/utxo.mjs';
import {COINS} from './nowpayments.mjs';

export const OUT_MIN=10,OUT_MAX=500,OUT_PER_DAY=5;
const DAY=24*3600e3,QUOTE_MS=5*60e3;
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

export function makePayouts({store,config,fetcher=fetch,notify=async()=>{},log=console,now=()=>Date.now()}){
 const {db,tx,credit}=store.money;
 db.exec(`CREATE TABLE IF NOT EXISTS nowpayments_withdrawals(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,pay_currency TEXT NOT NULL,address TEXT NOT NULL,
   units INTEGER NOT NULL,status TEXT NOT NULL,txid TEXT,note TEXT,decided_by TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS nowpayments_withdrawals_user ON nowpayments_withdrawals(user_id,created_at DESC);`);
 const q={
  add:db.prepare("INSERT INTO nowpayments_withdrawals(id,user_id,pay_currency,address,units,status,created_at,updated_at) VALUES(?,?,?,?,?,'requested',?,?)"),
  get:db.prepare('SELECT * FROM nowpayments_withdrawals WHERE id=?'),
  mine:db.prepare('SELECT * FROM nowpayments_withdrawals WHERE user_id=? ORDER BY created_at DESC LIMIT 20'),
  all:db.prepare("SELECT * FROM nowpayments_withdrawals ORDER BY status IN ('requested','approved') DESC,created_at DESC LIMIT 200"),
  waiting:db.prepare("SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE status IN ('requested','approved')"),
  open:db.prepare("SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE user_id=? AND status IN ('requested','approved')"),
  today:db.prepare('SELECT COUNT(*) AS n FROM nowpayments_withdrawals WHERE user_id=? AND created_at>?'),
  ours:db.prepare('SELECT 1 FROM nowpayments_deposits WHERE lower(pay_address)=lower(?) LIMIT 1'),
  // only from the status the caller saw, so two clicks cannot both count
  move:db.prepare('UPDATE nowpayments_withdrawals SET status=?,note=?,txid=?,decided_by=?,updated_at=? WHERE id=? AND status=?'),
 };
 const view=w=>({id:w.id,units:w.units,currency:w.pay_currency,symbol:COINS[w.pay_currency].symbol,network:COINS[w.pay_currency].network,address:w.address,status:w.status,txid:w.txid,note:w.note,at:w.created_at});
 const find=id=>{const w=q.get.get(String(id));if(!w)throw fail(404,'No such withdrawal');return w;};
 const move=(w,to,{note=null,txid=null,by})=>{if(!q.move.run(to,note,txid,by,now(),w.id,w.status).changes)throw fail(409,'This withdrawal has already changed');};

 // What NOWPayments says a payout costs, in the coin itself; null = it did not answer.
 const quotes=new Map();
 async function ask(path){
  const r=await fetcher(config.base+path,{headers:{'x-api-key':config.apiKey},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw new Error('HTTP '+r.status);
  return r.json();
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
 function approve(by,id){const w=find(id);if(w.status!=='requested')throw fail(409,'Only a new request can be approved');move(w,'approved',{by});return w;}
 function reject(by,id,note){
  const w=find(id);if(w.status!=='requested'&&w.status!=='approved')throw fail(409,'This withdrawal is already closed');
  return giveBack(w,'rejected',by,String(note||'').trim().slice(0,200)||null);
 }
 function paid(by,id,txid){
  const w=find(id),t=String(txid||'').trim();
  if(w.status!=='approved')throw fail(409,'Approve it first');
  if(!/^\w{0,100}$/.test(t))throw fail(400,'That is not a transaction ID');
  move(w,'paid',{by,txid:t||null});return w;
 }

 return {request,cancel,approve,reject,paid,
  waiting:()=>q.waiting.get().n,
  mine:user=>q.mine.all(user).map(view),
  coins:()=>Promise.all(Object.entries(COINS).map(async([key,c])=>{const {perUsd,fee,min}=await quote(key);return {key,symbol:c.symbol,network:c.network,perUsd,fee,min};})),
  admin:async()=>Promise.all(q.all.all().map(async w=>{const p=w.status==='requested'||w.status==='approved'?(await quote(w.pay_currency)).perUsd:null;return {...view(w),user:w.user_id,coins:p===null?null:w.units*p};})),
 };
}
