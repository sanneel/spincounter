// NOWPayments deposits without a network: a fake API stands in for api-sandbox.nowpayments.io.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {build} from './server.mjs';
import {parseNowpayments,sign,PER_DAY,COINS} from './nowpayments.mjs';

const HOST='76561198000000101',PLAYER='76561198000000102',OTHER='76561198000000103';
const KEY='test-api-key-value',SECRET='test-ipn-secret-value',SANDBOX='https://api-sandbox.nowpayments.io';
const ENV={LOCAL_TEST_LOGIN:'yes',ADMIN_STEAMID:HOST,NOWPAYMENTS_API_KEY:KEY,NOWPAYMENTS_IPN_SECRET:SECRET,NOWPAYMENTS_BASE_URL:SANDBOX};
const RATE={btc:50000,ltc:100,usdttrc20:1,usdtbsc:1,xrp:2},NETWORK={btc:'btc',ltc:'ltc',usdttrc20:'trx',usdtbsc:'bsc',xrp:'xrp'};

function fakeNp(){
 const np={payments:new Map(),calls:[],down:false,hold:0,waiting:[],next:5000000001,fee:0,
  async fetch(url,o={}){
   if(!String(url).startsWith(SANDBOX))return {ok:false,status:404,text:async()=>'',json:async()=>({})};
   const path=String(url).slice(SANDBOX.length),body=o.body?JSON.parse(o.body):null,json=(status,x)=>({ok:status<400,status,json:async()=>structuredClone(x)});
   np.calls.push({path,method:o.method,headers:o.headers,body});
   if(np.down)throw new TypeError('fetch failed');
   if(o.method==='POST'&&path==='/v1/payment'){
    if(body.price_amount<12&&body.pay_currency==='btc')return json(400,{status:false,statusCode:400,code:'AMOUNT_MINIMAL_ERROR',message:'amountTo is too small'});
    const id=np.next++,p={payment_id:String(id),payment_status:'waiting',pay_address:'addr-'+id,price_amount:body.price_amount,price_currency:'usd',pay_amount:body.price_amount/RATE[body.pay_currency],actually_paid:0,pay_currency:body.pay_currency,order_id:body.order_id,network:NETWORK[body.pay_currency],...(body.pay_currency==='xrp'?{payin_extra_id:4455}:{})};
    np.payments.set(String(id),p);return json(201,p);
   }
   if(path==='/v1/currencies?fixed_rate=true')return np.taken?json(200,{currencies:np.taken.map(currency=>({currency,min_amount:1}))}):json(500,{});
   const est=path.match(/^\/v1\/estimate\?amount=(\d+)&currency_from=usd&currency_to=(\w+)$/);
   if(est)return np.noEstimate?json(500,{}):json(200,{estimated_amount:est[1]/RATE[est[2]]/(1+np.fee)});
   if(np.hold)await new Promise(r=>{if(np.waiting.push(r)===np.hold)for(const go of np.waiting.splice(0))go();});
   const p=np.payments.get(path.match(/^\/v1\/payment\/(\d+)$/)?.[1]);
   return p&&o.method==='GET'?json(200,{...p,payment_id:Number(p.payment_id)}):json(404,{code:'NOT_FOUND'});
  }};
 return np;
}

async function setup(t,env={}){
 const np=fakeNp(),app=build({...ENV,...env},{fetcher:np.fetch});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 const call=async(id,path,body)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:cookies[id]||''},body:body?JSON.stringify(body):undefined});
  if(path==='/api/test-login')cookies[id]=r.headers.getSetCookie()[0].split(';')[0];
  return {status:r.status,body:await r.json()};
 };
 for(const id of [HOST,PLAYER,OTHER])await call(id,'/api/test-login',{id});
 const deposit=async(amount=50,currency='usdttrc20',id=PLAYER)=>{const r=await call(id,'/api/deposits/create',{amount,currency});assert.equal(r.status,200,r.body.error);return r.body.deposit;};
 const row=id=>app.store.money.db.prepare('SELECT * FROM nowpayments_deposits WHERE id=?').get(id);
 const post=async(body,signature=sign(body,SECRET))=>(await fetch(base+'/api/webhooks/nowpayments',{method:'POST',headers:{'content-type':'application/json',...(signature===null?{}:{'x-nowpayments-sig':signature})},body:JSON.stringify(body)})).status;
 // NOWPayments moves the payment to `status` and sends the webhook; `over` changes the webhook only
 const event=async(d,status,{paid=0,...over}={})=>{
  const p=np.payments.get(row(d.id).nowpayments_payment_id);Object.assign(p,{payment_status:status,actually_paid:paid});
  return post({...p,payment_id:Number(p.payment_id),fee:{currency:'usdttrc20',withdrawalFee:0,depositFee:0.02},...over});
 };
 return {app,np,call,deposit,row,post,event,balance:(id=PLAYER)=>app.store.ledger.balance(id),
  credits:()=>app.store.money.db.prepare("SELECT user,amount,ref FROM ledger WHERE kind='deposit'").all().map(x=>({...x}))};
}

test('create: asks NOWPayments for the payment and returns the address, amount and exact network',async t=>{
 const {np,call,deposit,row,balance}=await setup(t),d=await deposit(50);
 assert.equal(balance(),0,'real money mode starts at 0');
 const c=np.calls.find(c=>c.method==='POST');
 assert.equal(c.path,'/v1/payment');assert.equal(c.headers['x-api-key'],KEY);
 assert.deepEqual(c.body,{price_amount:50,price_currency:'usd',pay_currency:'usdttrc20',order_id:d.id,ipn_callback_url:'http://127.0.0.1:3000/api/webhooks/nowpayments',is_fixed_rate:true,is_fee_paid_by_user:true},'the player pays the fees');
 assert.equal(d.address,'addr-5000000001');assert.equal(d.amount,'50');assert.equal(d.symbol,'USDT');assert.equal(d.network,'Tron TRC20');assert.equal(d.status,'waiting');
 const r=row(d.id);
 assert.deepEqual([r.user_id,r.nowpayments_payment_id,r.pay_currency,r.pay_amount,r.price_amount,r.status,r.actually_paid,r.credited],[PLAYER,'5000000001','usdttrc20',50,50,'waiting',0,0]);
 assert.equal((await deposit(25,'btc')).amount,'0.0005');assert.equal((await deposit(25,'ltc')).network,'Litecoin');
 assert.equal((await deposit(25,'usdtbsc')).network,'BSC BEP20');assert.equal(np.calls.filter(c=>c.method==='POST').at(-1).body.pay_currency,'usdtbsc');
 assert.equal((await call(PLAYER,'/api/deposits')).body.deposits.length,4);
 assert.equal((await call(OTHER,'/api/deposits')).body.deposits.length,0,'nobody sees another player\'s deposits');
});

test('create: sign-in, amount, coin and daily limit are checked, and a refused payment leaves no address',async t=>{
 const {np,call,deposit}=await setup(t),ask=body=>call(PLAYER,'/api/deposits/create',body);
 assert.equal((await call('nobody','/api/deposits/create',{amount:50,currency:'btc'})).status,401);
 for(const amount of [0,-5,9,5001,10.5,'50',null])assert.equal((await ask({amount,currency:'btc'})).status,400,String(amount));
 for(const currency of ['usdtnope','nope','constructor','',null,['btc']])assert.equal((await ask({amount:50,currency})).status,400,String(currency));
 assert.equal(np.calls.length,0);
 const small=await ask({amount:10,currency:'btc'});assert.equal(small.status,400);assert.match(small.body.error,/minimum/);
 np.down=true;assert.equal((await ask({amount:50,currency:'btc'})).status,502);np.down=false;
 assert.equal((await call(PLAYER,'/api/deposits')).body.deposits.length,0);
 for(let i=2;i<PER_DAY;i++)await deposit();
 assert.equal((await ask({amount:50,currency:'btc'})).status,429);
 await deposit(50,'btc',OTHER);
});

for(const [status,paid,review] of [['waiting',0,null],['confirming',50,null],['confirmed',50,null],['sending',50,null],['partially_paid',20,/partially paid/],['failed',0,null],['failed',50,/failed after coins arrived/],['expired',0,null],['refunded',0,null]])
 test(`webhook ${status}${paid&&review?' with coins':''}: saved, nothing credited${review?', flagged for review':''}`,async t=>{
  const {event,deposit,row,balance,credits,call}=await setup(t),d=await deposit();
  assert.equal(await event(d,status,{paid}),200);assert.equal(await event(d,status,{paid}),200);
  const r=row(d.id);assert.equal(r.status,status);assert.equal(r.actually_paid,paid);assert.equal(r.credited,0);
  if(review)assert.match(r.review,review);else assert.equal(r.review,null);
  assert.equal(balance(),0);assert.deepEqual(credits(),[]);
  assert.equal((await call(PLAYER,'/api/deposits')).body.deposits[0].status,status);
 });

test('webhook finished: credited once, also when it is repeated or arrives twice at the same moment',async t=>{
 const {np,event,deposit,row,balance,credits}=await setup(t),d=await deposit();
 for(const s of ['waiting','confirming','confirmed','sending'])assert.equal(await event(d,s),200);
 // all three have passed the check with NOWPayments before the first one credits
 np.hold=3;assert.deepEqual(await Promise.all([1,2,3].map(()=>event(d,'finished',{paid:50}))),[200,200,200]);np.hold=0;
 assert.equal(await event(d,'finished',{paid:50}),200);
 assert.equal(balance(),50);assert.deepEqual(credits(),[{user:PLAYER,amount:50,ref:'nowpayments:5000000001'}]);
 const r=row(d.id);assert.equal(r.status,'finished');assert.equal(r.credited,1);assert.equal(r.actually_paid,50);
 assert.equal(await event(d,'confirming'),200);assert.equal(row(d.id).status,'finished','a late webhook does not move it back');
});

test('the first top-up shows the bonus it brought; the next one brings none',async t=>{
 const {call,event,deposit,app}=await setup(t),shown=async d=>(await call(PLAYER,'/api/deposits')).body.deposits.find(x=>x.id===d.id).bonus;
 assert.equal((await call(OTHER,'/api/partners/apply',{channels:['tiktok.com/@a'],contact:'@me'})).status,200);
 assert.equal((await call(HOST,'/api/admin/partners/decide',{user:OTHER,status:'approved',rate:50})).status,200);
 const {code}=(await call(OTHER,'/api/partners/me')).body;assert.equal((await call(PLAYER,'/api/promo/code',{code})).status,200);
 const d=await deposit(40);assert.equal(await shown(d),0);
 await event(d,'finished',{paid:40});await event(d,'finished',{paid:40});
 assert.equal(await shown(d),2,'a code adds 5% of 40');assert.equal(app.store.ledger.bonus(PLAYER),2);
 const next=await deposit(50);await event(next,'finished',{paid:50});assert.equal(await shown(next),0);
});

test('watching a payment asks NOWPayments itself: without any webhook it moves on and is credited once',async t=>{
 const {np,call,deposit,row,balance,credits,event}=await setup(t),d=await deposit(),p=np.payments.get('5000000001');
 let time=Date.now();t.mock.method(Date,'now',()=>time);
 const checks=()=>np.calls.filter(c=>c.path.startsWith('/v1/payment/')).length,watch=async(id=PLAYER,later=11e3)=>{time+=later;assert.equal((await call(id,'/api/deposits?watch='+d.id)).status,200);await new Promise(r=>setTimeout(r,30));};
 Object.assign(p,{payment_status:'confirming',actually_paid:50});
 await watch(OTHER);assert.equal(checks(),0,'only the owner can start a check');
 await watch();assert.equal(row(d.id).status,'confirming');assert.equal(checks(),1);
 await watch(PLAYER,2e3);assert.equal(checks(),1,'at most every 10 seconds');
 np.down=true;await watch();assert.equal(row(d.id).status,'confirming');np.down=false;
 Object.assign(p,{payment_status:'finished',order_id:'someone else'});await watch();assert.equal(balance(),0);assert.equal(row(d.id).status,'confirming');
 p.order_id=d.id;await watch();assert.equal(balance(),50);assert.equal(row(d.id).status,'finished');
 const n=checks();await watch();assert.equal(checks(),n,'a finished one is left alone');
 assert.equal(await event(d,'finished',{paid:50}),200);assert.equal(balance(),50);assert.equal(credits().length,1);
});

test('without a webhook and without anyone watching, the server finds the payment itself and credits it once',async t=>{
 const {app,np,deposit,row,balance,credits}=await setup(t),d=await deposit(),old=await deposit(20,'btc'),never=await deposit();
 const p=np.payments.get(row(d.id).nowpayments_payment_id);let time=Date.now();t.mock.method(Date,'now',()=>time);
 const checks=()=>np.calls.filter(c=>c.path.startsWith('/v1/payment/')).length,follow=async later=>{time+=later;const n=checks();await app.deposits.follow();return checks()-n;};
 assert.equal(await follow(1e3),3);assert.equal(await follow(30e3),0,'not again within a minute');
 np.down=true;assert.equal(await follow(60e3),1,'stops at the first one without an answer');np.down=false;
 Object.assign(p,{payment_status:'finished',actually_paid:50});
 await follow(60e3);assert.equal(balance(),50);assert.equal(row(d.id).status,'finished');
 assert.equal(await follow(24*3600e3),2,'only the open ones');assert.equal(await follow(3600e3),0,'an old payment is asked about less often');
 // paid late: found even after it expired
 Object.assign(np.payments.get(row(old.id).nowpayments_payment_id),{payment_status:'expired'});await follow(24*3600e3);assert.equal(row(old.id).status,'expired');
 Object.assign(np.payments.get(row(old.id).nowpayments_payment_id),{payment_status:'finished',actually_paid:.0004});await follow(24*3600e3);
 assert.equal(balance(),70);assert.equal(credits().length,2);
 assert.equal(await follow(24*3600e3),1);assert.equal(await follow(4*24*3600e3),0,'after a week it stops asking');assert.equal(row(never.id).status,'waiting');
});

test('real money: every balance change is on the disk at once',{skip:process.env.TEST_DATABASE_URL?'Postgres always does this':false},async t=>{
 const {app}=await setup(t),mode=a=>a.store.money.db.prepare('PRAGMA synchronous').get().synchronous;
 assert.equal(mode(app),2,'FULL');
 const points=build({LOCAL_TEST_LOGIN:'yes'},{fetcher:fakeNp().fetch});t.after(()=>points.server.emit('close'));assert.equal(mode(points),1,'NORMAL');
});

test('ten minutes to pay; coins seen after that still move the deposit on and are credited',async t=>{
 const {call,event,deposit,row,balance}=await setup(t),d=await deposit(),mine=async()=>(await call(PLAYER,'/api/deposits')).body.deposits[0];
 assert.ok(d.left>590e3&&d.left<=600e3);
 let time=Date.now()+601e3;t.mock.method(Date,'now',()=>time);
 assert.equal((await mine()).left,0);assert.equal((await mine()).status,'waiting');
 await event(d,'expired');assert.equal(row(d.id).status,'expired');assert.equal(row(d.id).review,null);
 await event(d,'waiting');assert.equal(row(d.id).status,'expired');
 await event(d,'confirming',{paid:50});assert.equal(row(d.id).status,'confirming');assert.equal(balance(),0);
 await event(d,'finished',{paid:50});assert.equal(balance(),50);
});

test('fees: each payment shows its own and corrects the number for its coin; without an estimate there is none',async t=>{
 const {np,call,deposit}=await setup(t),coin=async k=>(await call(PLAYER,'/api/deposits')).body.coins.find(c=>c.key===k);
 assert.equal((await coin('usdtbsc')).net,null);assert.ok((await coin('usdttrc20')).net>3);
 np.fee=.03;assert.equal((await deposit(100,'usdtbsc')).fee,3);assert.equal((await coin('usdtbsc')).net,1.5,'3 USD less the 1.5% service fee');
 np.fee=0;assert.equal((await deposit(100,'usdtbsc')).fee,0);assert.equal((await coin('usdtbsc')).net,0);
 np.fee=-.5;assert.equal((await deposit(100,'usdtbsc')).fee,null,'nonsense is not shown');assert.equal((await coin('usdtbsc')).net,0);
 np.noEstimate=true;assert.equal((await deposit(100,'usdtbsc')).fee,null);
});

test('coins: a network that needs a tag shows it; a coin NOWPayments pauses leaves the list and is refused',async t=>{
 const {app,np,call,deposit,row}=await setup(t),keys=async()=>(await call(PLAYER,'/api/deposits')).body.coins.map(c=>c.key);
 assert.deepEqual(await keys(),Object.keys(COINS));assert.ok(Object.keys(COINS).length>=30);
 const d=await deposit(50,'xrp');assert.equal(d.memo,'4455');assert.equal(row(d.id).memo,'4455');assert.equal((await deposit(50,'ltc')).memo,null);
 // no answer, or one without our coins, changes nothing
 let clock=Date.now();t.mock.method(Date,'now',()=>clock);
 await app.deposits.refresh();assert.equal((await keys()).length,Object.keys(COINS).length);
 np.taken=['zzz'];clock+=11*60e3;await app.deposits.refresh();assert.equal((await keys()).length,Object.keys(COINS).length);
 np.taken=['BTC','usdtbsc'];clock+=11*60e3;await app.deposits.refresh();assert.deepEqual(await keys(),['usdtbsc','btc']);
 const made=np.payments.size,r=await call(PLAYER,'/api/deposits/create',{amount:50,currency:'xrp'});
 assert.equal(r.status,409);assert.match(r.body.error,/paused/);assert.equal(np.payments.size,made);
});

test('every coin has its own picture in the top-up window',()=>{
 const js=readFileSync(new URL('./public/deposit.js',import.meta.url),'utf8');
 const glyphs=new Set([...js.slice(js.indexOf('const GLYPH'),js.indexOf('const DRAW')).matchAll(/^  (\w+):/gm)].map(m=>m[1]));
 const draw=Object.fromEntries([...js.slice(js.indexOf('const DRAW'),js.indexOf('function mark')).matchAll(/(\w+):"([\w ]+)"/g)].map(m=>[m[1],m[2]]));
 const seen=new Set();
 for(const key of Object.keys(COINS)){const parts=draw[key]||key;for(const p of parts.split(' '))assert.ok(glyphs.has(p),key+' '+p);assert.ok(!seen.has(parts),key+' looks like another coin');seen.add(parts);}
});

test('the signature is HMAC-SHA512 over the body with every level of keys sorted',()=>{
 const body={payment_status:'finished',fee:{withdrawalFee:0,currency:'btc'},payment_id:1};
 assert.equal(sign(body,SECRET),createHmac('sha512',SECRET).update('{"fee":{"currency":"btc","withdrawalFee":0},"payment_id":1,"payment_status":"finished"}').digest('hex'));
});

test('webhook with a bad signature: refused, nothing changes and NOWPayments is not asked',async t=>{
 const {np,post,deposit,row,balance}=await setup(t),d=await deposit();
 const p=np.payments.get('5000000001');Object.assign(p,{payment_status:'finished',actually_paid:50});
 const calls=np.calls.length,good=sign(p,SECRET);
 for(const s of [null,'','00','0'.repeat(128),'z'.repeat(128),sign(p,'other secret'),good.slice(0,-2)])assert.equal(await post(p,s),401,String(s));
 assert.equal(await post({...p,price_amount:5000},good),401,'a changed body');
 assert.equal(await post(null,good),401);assert.equal(await post([],good),401);
 assert.equal(np.calls.length,calls);assert.equal(row(d.id).status,'waiting');assert.equal(balance(),0);
 assert.equal(await post(p,good),200);assert.equal(balance(),50);
});

test('a correctly signed but false "finished" credits nothing: the payment is checked with NOWPayments first',async t=>{
 const {np,post,event,deposit,row,balance}=await setup(t),d=await deposit(),p=np.payments.get('5000000001');
 assert.equal(await post({...p,payment_status:'finished',actually_paid:50}),409);
 assert.equal(row(d.id).status,'waiting');assert.equal(balance(),0);
 np.down=true;assert.equal(await event(d,'finished',{paid:50}),503,'an error makes NOWPayments send it again');assert.equal(balance(),0);
 np.down=false;assert.equal(await event(d,'finished',{paid:50}),200);assert.equal(balance(),50);
});

test('finished but for another order, amount or coin: flagged, not credited',async t=>{
 const {np,event,deposit,row,balance}=await setup(t);
 for(const change of [{order_id:'someone else'},{price_amount:5},{price_currency:'eur'},{pay_currency:'trx'}]){
  const d=await deposit(50),p=np.payments.get(row(d.id).nowpayments_payment_id);Object.assign(p,change);
  assert.equal(await event(d,'finished',{paid:50,order_id:d.id}),200);
  assert.match(row(d.id).review,new RegExp(Object.keys(change)[0]));assert.equal(row(d.id).credited,0);
 }
 assert.equal(balance(),0);
});

test('partially paid waits for the host, who sees it first and can close it; a later finished still credits',async t=>{
 const {event,deposit,row,balance,call}=await setup(t),d=await deposit();await deposit(20);
 await event(d,'partially_paid',{paid:20});
 assert.equal((await call(PLAYER,'/api/admin/deposits')).status,404);
 assert.equal((await call(PLAYER,'/api/admin/deposit-reviewed',{id:d.id})).status,404);
 const [first]=(await call(HOST,'/api/admin/deposits')).body.deposits;
 assert.equal(first.id,d.id);assert.equal(first.review,'partially paid');assert.equal(first.paid,'20');
 assert.equal((await call(HOST,'/api/admin/deposit-reviewed',{id:d.id})).status,200);assert.equal(row(d.id).review,null);assert.equal(balance(),0);
 await event(d,'finished',{paid:50});assert.equal(balance(),50);
});

test('flagged after credit: a refund, an overpayment and a second transfer to the same address',async t=>{
 const {np,event,deposit,row,balance,post}=await setup(t);
 const a=await deposit();await event(a,'finished',{paid:50});await event(a,'refunded');
 assert.equal(row(a.id).status,'refunded');assert.match(row(a.id).review,/refunded after it was credited/);
 await event(a,'finished',{paid:50});assert.equal(balance(),50,'a refunded deposit is not credited again');
 const b=await deposit();await event(b,'finished',{paid:80});assert.equal(balance(),100);assert.match(row(b.id).review,/more than asked/);
 const again={...np.payments.get(row(b.id).nowpayments_payment_id),payment_id:777,parent_payment_id:Number(row(b.id).nowpayments_payment_id),payment_status:'finished'};
 assert.equal(await post(again),200);assert.equal(await post({...again,order_id:null}),200);
 assert.equal(balance(),100);assert.match(row(b.id).review,/another transfer.*777/);
 assert.equal(await post({payment_id:1,order_id:'unknown',payment_status:'finished'}),200);
});

test('the keys reach neither the logs nor the visitor',async t=>{
 const lines=[];for(const k of ['log','error','warn'])t.mock.method(console,k,(...a)=>lines.push(a.join(' ')));
 const {np,call,event,deposit,post}=await setup(t),d=await deposit();
 await post({},'0'.repeat(128));np.down=true;await event(d,'finished',{paid:50});await call(PLAYER,'/api/deposits/create',{amount:50,currency:'btc'});np.down=false;await event(d,'finished',{paid:50});
 const seen=lines.join('\n')+JSON.stringify([(await call(PLAYER,'/api/deposits')).body,(await call(HOST,'/api/admin/deposits')).body,(await call(PLAYER,'/api/state')).body]);
 assert.ok(lines.length>=3);assert.ok(!seen.includes(KEY)&&!seen.includes(SECRET));
});

test('settings: off without them, refused when half set, and live needs its own switches',async t=>{
 assert.equal(parseNowpayments({}),null);
 assert.throws(()=>parseNowpayments({NOWPAYMENTS_API_KEY:KEY}),e=>/IPN_SECRET, NOWPAYMENTS_BASE_URL/.test(e.message)&&!e.message.includes(KEY));
 assert.equal(parseNowpayments({...ENV,NOWPAYMENTS_BASE_URL:SANDBOX+'/v1/'}).base,SANDBOX);
 assert.throws(()=>parseNowpayments({...ENV,NOWPAYMENTS_BASE_URL:'https://example.com'}),/must be/);
 const live={...ENV,NOWPAYMENTS_BASE_URL:'https://api.nowpayments.io',LOCAL_TEST_LOGIN:'',CRYPTO_MAINNET:'yes',PROVIDER_MODE:'matchzy'};
 assert.equal(parseNowpayments(live).sandbox,false);
 for(const [k,v] of [['CRYPTO_MAINNET',''],['PROVIDER_MODE','mock'],['LOCAL_TEST_LOGIN','yes']])assert.throws(()=>parseNowpayments({...live,[k]:v}),undefined,k);
 assert.throws(()=>parseNowpayments(live,{testnet:true,unitCents:100}),/both/);
 const {call,post,balance}=await setup(t,{NOWPAYMENTS_API_KEY:'',NOWPAYMENTS_IPN_SECRET:'',NOWPAYMENTS_BASE_URL:''});
 assert.equal(balance(),1000);assert.equal((await call(PLAYER,'/api/deposits')).status,404);
 assert.equal((await call(PLAYER,'/api/deposits/create',{amount:50,currency:'btc'})).status,404);assert.equal(await post({}),404);
});

test('a database with sandbox deposits cannot be started live',t=>{
 const dir=mkdtempSync(join(tmpdir(),'np-'));t.after(()=>{try{rmSync(dir,{recursive:true,force:true});}catch{}}); // Windows: the refused server still holds the file
 const env={...ENV,DATABASE_PATH:join(dir,'a.db')},fetcher=fakeNp().fetch;
 const app=build(env,{fetcher});app.server.emit('close');app.store.close();
 const provider={slotCount:1,servers:[{}],async start(){},async stop(){},async poll(){}};
 assert.throws(()=>build({...env,LOCAL_TEST_LOGIN:'',APP_ORIGIN:'https://example.com',ADMIN_TOTP_SECRET:'',PROVIDER_MODE:'matchzy',CRYPTO_MAINNET:'yes',NOWPAYMENTS_BASE_URL:'https://api.nowpayments.io'},{fetcher,provider}),/empty database/);
});

test('the deposit window is served and loaded by the lobby and the wallet page, before the wallet script that uses it',async t=>{
 const {app}=await setup(t),base='http://127.0.0.1:'+app.server.address().port,page=async p=>{const r=await fetch(base+p);assert.equal(r.status,200,p);return r.text();};
 assert.match(await page('/deposit.js'),/spinDeposit/);assert.match(await page('/qr.js'),/spinQr/);
 const wallet=await page('/wallet');
 for(const html of [wallet,await page('/')])assert.ok(html.indexOf('src="/qr.js')>0&&html.indexOf('src="/qr.js')<html.indexOf('src="/deposit.js'));
 assert.ok(wallet.includes('href="/deposit.css'));assert.ok((await page('/site.css')).includes(await page('/deposit.css')));
 assert.ok(wallet.indexOf('/deposit.js')<wallet.indexOf('/wallet.js'));
});

test('QR codes: these three were read back with a scanner (OpenCV), so any change to them needs a new scan',()=>{
 const window={};vm.runInNewContext(readFileSync(new URL('./public/qr.js',import.meta.url),'utf8'),{window,TextEncoder});
 const cells=window.spinQr.cells,hash=x=>createHash('sha256').update(cells(x).map(r=>r.join('')).join('\n')).digest('hex').slice(0,16);
 assert.equal(hash('0x1234567890abcdef1234567890abcdef12345678'),'7d9cce1d33a59be2');
 assert.equal(hash('TExampleExampleExampleExampleExamp'),'84b940539ccfd6a9');
 assert.equal(hash('bc1pexampleexampleexampleexampleexampleexampleexampleexampleex'),'1620a18dd5bf70be');
 assert.equal(cells('a'.repeat(84)).length,37);assert.throws(()=>cells('a'.repeat(85)),/Too long/);
});
