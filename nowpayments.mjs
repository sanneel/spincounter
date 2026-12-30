import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const HOSTS={'https://api-sandbox.nowpayments.io':true,'https://api.nowpayments.io':false};
// net: what NOWPayments takes per payment in USD on top of its service fee. These come from our first
// payments (December 2026) and every new payment corrects them; null = no payment yet.
// The keys are NOWPayments' own codes, in the order players see them. Every one takes a fixed price with the fee paid
// by the player (GET /v1/currencies?fixed_rate=true). Never drop a coin somebody has paid with: old deposits are shown by it.
export const COINS=Object.fromEntries([
 ['usdttrc20','USDT','Tron TRC20',3.43],['usdtbsc','USDT','BSC BEP20'],['btc','BTC','Bitcoin',.32],['ltc','LTC','Litecoin',.09],
 ['eth','ETH','Ethereum'],['sol','SOL','Solana'],['bnbbsc','BNB','BSC BEP20'],['trx','TRX','Tron'],
 ['usdtton','USDT','TON'],['usdterc20','USDT','Ethereum ERC20'],['usdtmatic','USDT','Polygon'],['usdtsol','USDT','Solana'],['usdtarb','USDT','Arbitrum'],['usdtop','USDT','Optimism'],
 ['usdc','USDC','Ethereum ERC20'],['usdcsol','USDC','Solana'],['usdcbase','USDC','Base'],['usdcbsc','USDC','BSC BEP20'],['usdcmatic','USDC','Polygon'],['usdcarb','USDC','Arbitrum'],['usdcop','USDC','Optimism'],
 ['ton','TON','TON'],['xrp','XRP','XRP Ledger'],['doge','DOGE','Dogecoin'],['ada','ADA','Cardano'],['avaxc','AVAX','AVAX C-Chain'],['maticmainnet','POL','Polygon'],['bch','BCH','Bitcoin Cash'],['ethbase','ETH','Base'],['etharb','ETH','Arbitrum'],
].map(([key,symbol,network,net=null])=>[key,{symbol,network,net}]));
export const SERVICE_FEE=1.5; // percent, for payments where the player pays the fee
export const MIN_USD=10,MAX_USD=5000,PER_DAY=10;
const DAY=24*3600e3,CHECK_MS=10e3,COINS_MS=10*60e3;
// How long the server keeps asking about a payment by itself, and how many it asks about in one go.
const FOLLOW_MS=7*DAY,FOLLOW_MAX=20;
// The player pays NOWPayments' fees on top. Such a payment always has a fixed price, held for 10 minutes; then it expires.
const PAY_MS=10*60e3;
// A late or repeated webhook never moves a deposit back.
const STAGE={waiting:1,confirming:2,confirmed:3,sending:4,partially_paid:5,failed:5,expired:5,finished:6,refunded:7};
const fail=(code,message)=>Object.assign(new Error(message),{code});

// null = off. Some but not all of the settings stops the server.
export function parseNowpayments(env,cryptoConfig=null){
 const names=['NOWPAYMENTS_API_KEY','NOWPAYMENTS_IPN_SECRET','NOWPAYMENTS_BASE_URL'];
 const [apiKey,ipnSecret,url]=names.map(k=>String(env[k]||'').trim());
 if(!apiKey&&!ipnSecret&&!url)return null;
 const missing=names.filter(k=>!String(env[k]||'').trim());
 if(missing.length)throw new Error('NOWPayments also needs '+missing.join(', '));
 const base=url.replace(/\/+$/,'').replace(/\/v1$/,'');
 if(!Object.hasOwn(HOSTS,base))throw new Error('NOWPAYMENTS_BASE_URL must be '+Object.keys(HOSTS).join(' or '));
 const sandbox=HOSTS[base];
 if(!sandbox){
  if(env.CRYPTO_MAINNET!=='yes')throw new Error('Live NOWPayments needs CRYPTO_MAINNET=yes, set on purpose');
  if((env.PROVIDER_MODE||'mock')==='mock')throw new Error('Real money cannot run with PROVIDER_MODE=mock: the host could pick the winners');
  if(env.LOCAL_TEST_LOGIN==='yes')throw new Error('Real money cannot run with LOCAL_TEST_LOGIN');
 }
 if(cryptoConfig&&cryptoConfig.testnet!==sandbox)throw new Error('NOWPayments and CRYPTO_CHAINS must both be test or both be real');
 if(cryptoConfig&&cryptoConfig.unitCents!==100)throw new Error('NOWPayments needs CRYPTO_UNIT_CENTS=100');
 // Our own chains (crypto/) have their own withdrawals; without them the host pays from the NOWPayments balance (payouts.mjs).
 const out=env.CRYPTO_WITHDRAWALS_ENABLED||'false';
 if(!['true','false'].includes(out))throw new Error('CRYPTO_WITHDRAWALS_ENABLED must be true or false');
 const withdrawals=out==='true'&&!cryptoConfig;
 if(withdrawals&&!env.ADMIN_STEAMID)throw new Error('Withdrawals need ADMIN_STEAMID: the first person to sign in must not become the one who approves them');
 if(withdrawals&&!sandbox&&!env.ADMIN_TOTP_SECRET)throw new Error('Withdrawals need ADMIN_TOTP_SECRET: every approval takes a fresh code');
 // With the account's sign-in the server sends the coins itself after the host approves (payouts.mjs); without it the host sends them by hand.
 const [email,password]=['NOWPAYMENTS_PAYOUT_EMAIL','NOWPAYMENTS_PAYOUT_PASSWORD'].map(k=>String(env[k]||'').trim());
 if(Boolean(email)!==Boolean(password))throw new Error('Automatic payouts need both NOWPAYMENTS_PAYOUT_EMAIL and NOWPAYMENTS_PAYOUT_PASSWORD');
 return {apiKey,ipnSecret,base,sandbox,withdrawals,payout:email?{email,password}:null};
}

const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
export const sign=(body,secret)=>createHmac('sha512',secret).update(JSON.stringify(sorted(body))).digest('hex');
export function signed(body,signature,secret){
 if(typeof signature!=='string'||!/^[0-9a-f]{128}$/i.test(signature))return false;
 return timingSafeEqual(Buffer.from(sign(body,secret),'hex'),Buffer.from(signature,'hex'));
}
const coins=n=>n===null?null:Number(n).toFixed(8).replace(/\.?0+$/,'');

export function makeDeposits({store,config,callbackUrl,fetcher=fetch,notify=async()=>{},onDeposit=()=>{},log=console,now=()=>Date.now()}){
 const {db,tx,credit,bonusOf}=store.money,mode=config.sandbox?'sandbox':'live',was=store.meta('nowpayments_mode');
 if(was&&was!==mode)throw new Error(`This database was used with NOWPayments ${was}. Start ${mode} from an empty database`);
 store.setMeta('nowpayments_mode',mode);
 // "deposits" is already the self-custody table in crypto/wallet.mjs
 db.exec(`CREATE TABLE IF NOT EXISTS nowpayments_deposits(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,nowpayments_payment_id TEXT UNIQUE,pay_currency TEXT NOT NULL,pay_amount REAL,pay_address TEXT,
   price_amount INTEGER NOT NULL,status TEXT NOT NULL,actually_paid REAL NOT NULL DEFAULT 0,credited INTEGER NOT NULL DEFAULT 0,review TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS nowpayments_deposits_user ON nowpayments_deposits(user_id,created_at DESC);`);
 const has=db.columns('nowpayments_deposits');
 for(const c of ['fee','bonus'])if(!has.has(c))db.exec(`ALTER TABLE nowpayments_deposits ADD COLUMN ${c} REAL`);
 // the tag some networks need next to the address (XRP)
 if(!has.has('memo'))db.exec('ALTER TABLE nowpayments_deposits ADD COLUMN memo TEXT');
 const q={
  add:db.prepare("INSERT INTO nowpayments_deposits(id,user_id,pay_currency,price_amount,status,created_at,updated_at) VALUES(?,?,?,?,'creating',?,?)"),
  count:db.prepare('SELECT COUNT(*) AS n FROM nowpayments_deposits WHERE user_id=? AND created_at>?'),
  get:db.prepare('SELECT * FROM nowpayments_deposits WHERE id=?'),
  bonus:db.prepare('UPDATE nowpayments_deposits SET bonus=? WHERE id=?'),
  byPayment:db.prepare('SELECT * FROM nowpayments_deposits WHERE nowpayments_payment_id=?'),
  created:db.prepare("UPDATE nowpayments_deposits SET nowpayments_payment_id=?,pay_amount=?,pay_address=?,memo=?,fee=?,status=CASE status WHEN 'creating' THEN 'waiting' ELSE status END,updated_at=? WHERE id=?"),
  notCreated:db.prepare("UPDATE nowpayments_deposits SET status='failed',updated_at=? WHERE id=? AND status='creating'"),
  move:db.prepare('UPDATE nowpayments_deposits SET status=?,actually_paid=?,nowpayments_payment_id=?,updated_at=? WHERE id=?'),
  credit:db.prepare("UPDATE nowpayments_deposits SET credited=1,status='finished',actually_paid=?,nowpayments_payment_id=?,updated_at=? WHERE id=? AND credited=0"),
  review:db.prepare('UPDATE nowpayments_deposits SET review=?,updated_at=? WHERE id=?'),
  open:db.prepare("SELECT * FROM nowpayments_deposits WHERE status IN ('waiting','confirming','confirmed','sending','expired') AND nowpayments_payment_id IS NOT NULL AND created_at>?"),
  mine:db.prepare('SELECT * FROM nowpayments_deposits WHERE user_id=? AND pay_address IS NOT NULL ORDER BY created_at DESC LIMIT 20'),
  all:db.prepare('SELECT * FROM nowpayments_deposits WHERE pay_address IS NOT NULL OR review IS NOT NULL ORDER BY review IS NOT NULL DESC,created_at DESC LIMIT 200'),
 };

 async function api(path,body){
  const r=await fetcher(config.base+path,{method:body?'POST':'GET',headers:{'x-api-key':config.apiKey,...(body?{'content-type':'application/json'}:{})},body:body&&JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
  const data=await r.json().catch(()=>null);
  if(!r.ok||!data)throw Object.assign(new Error('HTTP '+r.status+' '+String(data?.code||'').replace(/\W/g,'').slice(0,60)),{tooSmall:data?.code==='AMOUNT_MINIMAL_ERROR'||/too small|less than minimal/i.test(data?.message||'')});
  return data;
 }

 const view=d=>({id:d.id,currency:d.pay_currency,symbol:COINS[d.pay_currency].symbol,network:COINS[d.pay_currency].network,address:d.pay_address,memo:d.memo,amount:coins(d.pay_amount),usd:d.price_amount,fee:d.fee,bonus:d.bonus||0,
  status:d.status,paid:coins(d.actually_paid),credited:Boolean(d.credited),at:d.created_at,left:d.status==='waiting'?Math.max(0,d.created_at+PAY_MS-now()):0});

 // in USD; null when the two amounts make no sense together
 const feeOf=(amount,pay,plain)=>{const f=amount*(pay/plain-1);return plain>0&&f>-.05*amount&&f<amount?Math.round(Math.max(0,f)*100)/100:null;};
 // The coins NOWPayments takes right now; null = not known yet, so all of them. It pauses a coin when its network has trouble.
 let taken=null,takenAt=0;
 async function refresh(){
  if(now()-takenAt<COINS_MS)return;takenAt=now();
  try{
   const list=(await api('/v1/currencies?fixed_rate=true')).currencies,keys=new Set(Array.isArray(list)?list.map(c=>String(c?.currency).toLowerCase()):[]);
   // an answer without any of our coins is no answer
   if(Object.keys(COINS).some(k=>keys.has(k)))taken=keys;
  }catch(e){log.error('[deposits] coins',String(e.message).slice(0,120));}
 }
 const coinList=()=>Object.entries(COINS).filter(([key])=>!taken||taken.has(key)).map(([key,c])=>{const seen=store.meta('nowpayments_net_'+key);return {key,...c,net:seen?Number(seen):c.net};});

 async function create(user,{amount,currency}){
  if(typeof currency!=='string'||!Object.hasOwn(COINS,currency))throw fail(400,'Choose a coin from the list');
  if(taken&&!taken.has(currency))throw fail(409,`${COINS[currency].symbol} on ${COINS[currency].network} is paused right now. Choose another coin`);
  if(!Number.isInteger(amount)||amount<MIN_USD||amount>MAX_USD)throw fail(400,`Deposit a whole amount from ${MIN_USD} to ${MAX_USD} USD`);
  const id=randomBytes(16).toString('hex'),at=now();
  tx(()=>{
   if(q.count.get(user,at-DAY).n>=PER_DAY)throw fail(429,'Too many top-ups today. Use one you already started or try again tomorrow');
   q.add.run(id,user,currency,amount,at,at);
  });
  try{
   // the estimate is the same amount without fees
   const plain=api(`/v1/estimate?amount=${amount}&currency_from=usd&currency_to=${currency}`).then(e=>Number(e.estimated_amount),()=>0);
   const p=await api('/v1/payment',{price_amount:amount,price_currency:'usd',pay_currency:currency,order_id:id,ipn_callback_url:callbackUrl,is_fixed_rate:true,is_fee_paid_by_user:true});
   if(!p.payment_id||typeof p.pay_address!=='string'||!p.pay_address||!(Number(p.pay_amount)>0)||String(p.pay_currency).toLowerCase()!==currency)throw new Error('unexpected answer');
   const fee=feeOf(amount,Number(p.pay_amount),await plain);
   if(fee!==null)store.setMeta('nowpayments_net_'+currency,String(Math.max(0,fee-amount*SERVICE_FEE/100)));
   q.created.run(String(p.payment_id),Number(p.pay_amount),p.pay_address,p.payin_extra_id?String(p.payin_extra_id):null,fee,now(),id);
  }catch(e){
   q.notCreated.run(now(),id);
   if(e.tooSmall)throw fail(400,`${amount} USD is below the current minimum for ${COINS[currency].symbol}. Try a larger amount`);
   log.error('[deposits] create',id,String(e.message).slice(0,120));
   throw fail(502,'The payment service is not answering. Try again in a minute');
  }
  return view(q.get.get(id));
 }

 function flag(id,reason){
  const d=q.get.get(id);if(d.review?.includes(reason))return;
  q.review.run(d.review?d.review+'; '+reason:reason,now(),id);
  Promise.resolve(notify(`Deposit ${id} by ${d.user_id} (${d.price_amount} USD in ${COINS[d.pay_currency].symbol}) needs a manual review: ${reason}`)).catch(()=>{});
 }

 async function settle(d,paymentId){
  let p;
  try{p=await api('/v1/payment/'+encodeURIComponent(paymentId));}
  catch(e){log.error('[deposits] check',d.id,String(e.message).slice(0,120));throw fail(503,'Could not check the payment');}
  if(p.payment_status!=='finished')throw fail(409,'The payment is not finished');
  const wrong=[['payment_id',paymentId],['order_id',d.id],['price_currency','usd'],['pay_currency',d.pay_currency]].filter(([k,v])=>String(p[k]).toLowerCase()!==v).map(([k])=>k);
  if(Number(p.price_amount)!==d.price_amount)wrong.push('price_amount');
  if(wrong.length)return flag(d.id,'finished, but not what was asked for: '+wrong.join(', '));
  const paid=Number(p.actually_paid)||0;
  const added=tx(()=>{
   if(!q.credit.run(paid,paymentId,now(),d.id).changes)return false;
   credit(d.user_id,d.price_amount,'deposit','nowpayments:'+paymentId);
   return true;
  });
  if(!added)return;
  log.log('[deposits] credited',d.id,d.price_amount,'S$');
  if(paid>Number(p.pay_amount)*1.01)flag(d.id,'paid more than asked');
  // the bonus this top-up brought, for the popup
  const before=bonusOf(d.user_id);
  try{onDeposit(d.user_id,d.price_amount);q.bonus.run(Math.round((bonusOf(d.user_id)-before)*100)/100,d.id);}catch(e){log.error('[deposits] onDeposit',String(e?.message||e).slice(0,200));}
 }

 async function webhook(body,signature){
  if(!signed(body,signature,config.ipnSecret)){log.error('[deposits] webhook refused: bad signature');throw fail(401,'invalid signature');}
  const status=String(body?.payment_status),paymentId=String(body?.payment_id??''),paid=Number(body?.actually_paid)||0;
  const d=q.get.get(String(body?.order_id??''))||q.byPayment.get(String(body?.parent_payment_id??''));
  if(!d||!paymentId||!Object.hasOwn(STAGE,status)){log.error('[deposits] unknown payment or status in a webhook',paymentId.slice(0,40),status.slice(0,40));return;}
  // NOWPayments opens a new payment when someone sends to an old address again
  if(d.nowpayments_payment_id&&d.nowpayments_payment_id!==paymentId)return flag(d.id,'another transfer to the same address, payment '+paymentId.slice(0,40));
  return apply(d,status,paymentId,paid);
 }

 async function apply(d,status,paymentId,paid){
  if(d.credited){
   if(status==='refunded'&&d.status!=='refunded'){q.move.run(status,d.actually_paid,paymentId,now(),d.id);flag(d.id,'refunded after it was credited');}
   return;
  }
  if(status==='finished')return settle(d,paymentId);
  // coins sent in time can be seen after the payment expired
  const late=d.status==='expired'&&STAGE[status]>STAGE.waiting;
  if(!late&&STAGE[status]<(STAGE[d.status]||0))return;
  q.move.run(status,paid,paymentId,now(),d.id);
  if(status==='partially_paid')flag(d.id,'partially paid');
  else if((status==='failed'||status==='expired')&&paid>0)flag(d.id,status+' after coins arrived');
 }

 // While a player watches a payment, ask NOWPayments directly: its webhook can come late or get lost.
 // Crediting still goes through settle().
 const checked=new Map();
 async function watch(user,id){
  const d=stillOpen(id);
  if(d?.user_id===user&&now()-(checked.get(d.id)||0)>=CHECK_MS)await check(d);
 }
 const stillOpen=id=>{const d=q.get.get(String(id));return d?.nowpayments_payment_id&&(STAGE[d.status]<STAGE.partially_paid||d.status==='expired')?d:null;};
 // false = NOWPayments did not answer
 async function check(d){
  checked.set(d.id,now());
  try{
   const paymentId=d.nowpayments_payment_id,p=await api('/v1/payment/'+encodeURIComponent(paymentId)),status=String(p.payment_status),fresh=stillOpen(d.id);
   if(fresh&&String(p.payment_id)===paymentId&&p.order_id===d.id&&Object.hasOwn(STAGE,status)&&status!==fresh.status)await apply(fresh,status,paymentId,Number(p.actually_paid)||0);
   return true;
  }catch(e){log.error('[deposits] check',d.id,String(e.message).slice(0,120));return false;}
 }
 // On a timer, for everyone: a webhook can get lost while no page is open. New payments are asked about every
 // minute, older ones less and less often. The one that waited longest goes first.
 let following=false;
 async function follow(){
  if(following)return;following=true;
  try{
   const at=now(),last=d=>checked.get(d.id)||0,open=q.open.all(at-FOLLOW_MS),ids=new Set(open.map(d=>d.id));
   for(const id of checked.keys())if(!ids.has(id))checked.delete(id);
   const due=open.filter(d=>at-last(d)>=Math.max(60e3,(at-d.created_at)/10)).sort((a,b)=>last(a)-last(b)||b.created_at-a.created_at);
   for(const d of due.slice(0,FOLLOW_MAX))if(!await check(d))break;
  }finally{following=false;}
 }

 return {create,webhook,watch,follow,refresh,coins:coinList,
  mine:user=>q.mine.all(user).map(view),
  admin:()=>q.all.all().map(d=>({...view(d),user:d.user_id,paymentId:d.nowpayments_payment_id,review:d.review})),
  reviewed:id=>{const d=q.get.get(String(id));if(!d?.review)throw fail(404,'Nothing to review there');q.review.run(null,now(),d.id);return d;},
 };
}
