// Withdrawals from the NOWPayments balance: a player asks, the host approves with a code and pays by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {parseNowpayments} from './nowpayments.mjs';
import {readAddress,OUT_PER_DAY} from './payouts.mjs';
import {codeAt,counterAt,newSecret,parseSecret} from './totp.mjs';

const HOST='76561198000000101',PLAYER='76561198000000102',OTHER='76561198000000103',SANDBOX='https://api-sandbox.nowpayments.io';
const ENV={LOCAL_TEST_LOGIN:'yes',ADMIN_STEAMID:HOST,NOWPAYMENTS_API_KEY:'k',NOWPAYMENTS_IPN_SECRET:'s',NOWPAYMENTS_BASE_URL:SANDBOX,CRYPTO_WITHDRAWALS_ENABLED:'true'};
const BSC='0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',TRON='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',BTC='bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',LTC='ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9';

async function setup(t,env={}){
 const np={down:false,fee:.3,min:5,writes:0};
 const fetcher=async(url,o={})=>{
  const json=x=>({ok:true,status:200,json:async()=>x}),u=String(url);
  if(!u.startsWith(SANDBOX)||np.down)return {ok:false,status:503,text:async()=>'',json:async()=>({})};
  if(o.method&&o.method!=='GET'){np.writes++;return json({});}
  if(u.includes('/v1/estimate'))return json({estimated_amount:100});
  if(u.includes('/v1/payout/fee'))return json({fee:np.fee});
  if(u.includes('/v1/payout-withdrawal/min-amount/'))return json({success:true,result:np.min});
  return {ok:false,status:404,json:async()=>({})};
 };
 const app=build({...ENV,...env},{fetcher});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 const call=async(id,path,body)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:cookies[id]||''},body:body?JSON.stringify(body):undefined});
  const c=r.headers.getSetCookie();if(c.length&&(path==='/api/test-login'||path==='/api/admin/unlock'))cookies[id]=[...(cookies[id]?.split('; ')||[]),...c.map(x=>x.split(';')[0])].join('; ');
  return {status:r.status,body:await r.json()};
 };
 for(const id of [HOST,PLAYER,OTHER])await call(id,'/api/test-login',{id});
 const {tx,credit,db}=app.store.money;
 const give=(id,n)=>tx(()=>credit(id,n,'deposit','test'));give(PLAYER,100);
 return {app,np,call,give,db,balance:(id=PLAYER)=>app.store.ledger.balance(id),ask:(address=BSC,units=10,id=PLAYER)=>call(id,'/api/withdraw',{address,units})};
}

test('the address says which coin it is; typos and other networks are refused',()=>{
 assert.deepEqual([BSC,TRON,BTC,LTC].map(a=>readAddress(a)?.currency),['usdtbsc','usdttrc20','btc','ltc']);
 assert.equal(readAddress(' '+BSC.toLowerCase()+' ').address,BSC);assert.equal(readAddress(BTC.toUpperCase()).address,BTC);
 assert.equal(readAddress('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2').currency,'btc');
 for(const bad of ['',null,{},'hello',BSC.slice(0,-1),BSC.replace('5aA','5AA'),TRON.slice(0,-1)+'u',BTC.slice(0,-1)+'5',LTC.slice(0,-1)+'8','0x'+'0'.repeat(40),'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx','x'.repeat(200)])assert.equal(readAddress(bad),null,String(bad));
});

test('off by default: no request, no list, nothing in the menu',async t=>{
 const {ask,call,balance}=await setup(t,{CRYPTO_WITHDRAWALS_ENABLED:'false'});
 assert.equal((await ask()).status,404);assert.equal((await call(PLAYER,'/api/withdrawals')).status,404);assert.equal(balance(),100);
 assert.equal((await call(PLAYER,'/api/state')).body.wallet.withdraw,false);assert.equal((await call(HOST,'/api/admin/withdrawals')).status,404);
});

test('live withdrawals need a host and an authenticator; a misspelt switch stops the server',()=>{
 const live={...ENV,LOCAL_TEST_LOGIN:'',NOWPAYMENTS_BASE_URL:'https://api.nowpayments.io',CRYPTO_MAINNET:'yes',PROVIDER_MODE:'matchzy'};
 assert.throws(()=>parseNowpayments(live),/ADMIN_TOTP_SECRET/);assert.equal(parseNowpayments({...live,ADMIN_TOTP_SECRET:newSecret()}).withdrawals,true);
 assert.throws(()=>parseNowpayments({...ENV,ADMIN_STEAMID:''}),/ADMIN_STEAMID/);assert.throws(()=>parseNowpayments({...ENV,CRYPTO_WITHDRAWALS_ENABLED:'yes'}),/true or false/);
 assert.equal(parseNowpayments({...ENV,CRYPTO_WITHDRAWALS_ENABLED:''}).withdrawals,false);
});

test('ask, approve, paid: the money leaves the balance once and the server itself sends nothing',async t=>{
 const {ask,call,balance,np,db}=await setup(t),r=await ask(BSC,40);
 assert.equal(r.status,200,r.body.error);assert.equal(r.body.withdrawal.currency,'usdtbsc');assert.equal(balance(),60);
 const id=r.body.withdrawal.id;
 assert.equal((await call(HOST,'/api/admin/withdrawal-paid',{id})).status,409,'approve first');
 assert.equal((await call(HOST,'/api/admin/withdrawal-approve',{id})).status,200);
 assert.equal((await call(HOST,'/api/admin/withdrawal-approve',{id})).status,409);
 assert.equal((await call(PLAYER,'/api/withdraw/cancel',{id})).status,409,'too late to cancel');
 const list=(await call(HOST,'/api/admin/withdrawals')).body.withdrawals;assert.equal(list[0].coins,40);assert.equal(list[0].address,BSC);
 assert.equal((await call(HOST,'/api/admin/withdrawal-paid',{id,txid:'<b>'})).status,400);
 assert.equal((await call(HOST,'/api/admin/withdrawal-paid',{id,txid:'0xabc'})).status,200);
 assert.equal((await call(HOST,'/api/admin/withdrawal-reject',{id})).status,409,'paid cannot be given back');
 assert.equal(balance(),60);assert.equal(np.writes,0);
 assert.deepEqual((await call(PLAYER,'/api/withdrawals')).body.withdrawals.map(w=>[w.status,w.txid]),[['paid','0xabc']]);
 assert.deepEqual(db.prepare("SELECT amount FROM ledger WHERE user=? AND kind LIKE 'withdraw%'").all(PLAYER).map(x=>x.amount),[-40]);
});

test('cancelled or refused: the money comes back once',async t=>{
 const {ask,call,balance}=await setup(t);
 const a=(await ask()).body.withdrawal.id;assert.equal(balance(),90);
 const both=await Promise.all([1,2,3].map(()=>call(PLAYER,'/api/withdraw/cancel',{id:a})));
 assert.deepEqual(both.map(x=>x.status).sort(),[200,409,409]);assert.equal(balance(),100);
 const b=(await ask()).body.withdrawal.id;await call(HOST,'/api/admin/withdrawal-approve',{id:b});
 assert.equal((await call(HOST,'/api/admin/withdrawal-reject',{id:b,note:'wrong wallet'})).status,200);
 assert.equal((await call(HOST,'/api/admin/withdrawal-reject',{id:b})).status,409);assert.equal(balance(),100);
 assert.equal((await call(PLAYER,'/api/withdrawals')).body.withdrawals.find(w=>w.id===b).note,'wrong wallet');
});

test('what a request may not do',async t=>{
 const {ask,call,balance,np,app}=await setup(t);
 assert.equal((await ask(BSC,10,'nobody')).status,401);
 for(const units of [9,501,10.5,'10',null,-10])assert.equal((await ask(BSC,units)).status,400,String(units));
 assert.equal((await ask('hello')).status,400);assert.equal((await ask(BSC,101)).status,409,'more than the balance');
 app.store.money.tx(()=>app.store.money.bonusCredit(OTHER,50,'bonus_grant'));assert.equal((await ask(BSC,10,OTHER)).status,409,'bonus is not money');
 app.store.money.db.prepare("INSERT INTO nowpayments_deposits(id,user_id,pay_currency,price_amount,pay_address,status,created_at,updated_at) VALUES('d',?,'usdtbsc',10,?,'waiting',1,1)").run(OTHER,BSC);
 assert.match((await ask(BSC.toLowerCase())).body.error,/top-up address/);
 const two=await Promise.all([ask(TRON,60),ask(TRON,60)]);assert.deepEqual(two.map(x=>x.status).sort(),[200,409]);assert.equal(balance(),40);
 const id=two.find(x=>x.status===200).body.withdrawal.id;
 assert.equal((await call(OTHER,'/api/withdraw/cancel',{id})).status,404);assert.equal((await call(OTHER,'/api/withdrawals')).body.withdrawals.length,0);
 for(const what of ['approve','reject','paid'])assert.equal((await call(PLAYER,'/api/admin/withdrawal-'+what,{id})).status,404,'the back office does not exist for players');
 assert.equal((await call(PLAYER,'/api/admin/withdrawals')).status,404);
 await call(PLAYER,'/api/withdraw/cancel',{id});
 for(let i=1;i<OUT_PER_DAY;i++)await call(PLAYER,'/api/withdraw/cancel',{id:(await ask(TRON)).body.withdrawal.id});
 assert.equal((await ask(TRON)).status,429);assert.equal(balance(),100);assert.equal(np.writes,0);
});

test('too small for the network is refused; when NOWPayments does not answer the request still works',async t=>{
 const a=await setup(t);a.np.min=20;assert.match((await a.ask()).body.error,/too small/);assert.equal(a.balance(),100);assert.equal((await a.ask(BSC,20)).status,200);
 const b=await setup(t);b.np.down=true;const r=(await b.call(PLAYER,'/api/withdrawals')).body;assert.equal(r.coins[0].fee,null);assert.equal((await b.ask()).status,200);
});

test('with an authenticator set, approving takes a fresh code',async t=>{
 const secret=newSecret(),{ask,call}=await setup(t,{ADMIN_TOTP_SECRET:secret}),id=(await ask()).body.withdrawal.id,key=parseSecret(secret);
 const step=counterAt(Date.now());
 assert.equal((await call(HOST,'/api/admin/unlock',{code:codeAt(key,step)})).status,200);
 for(const code of ['',undefined,'000000x',codeAt(key,step)])assert.equal((await call(HOST,'/api/admin/withdrawal-approve',{id,code})).status,401,'missing, wrong or already used');
 assert.equal((await call(HOST,'/api/admin/withdrawal-approve',{id,code:codeAt(key,step+1)})).status,200);
});
