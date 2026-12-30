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
 const np={down:false,fee:.3,min:5,writes:0,balance:{usdtbsc:1000},payouts:[],calls:[],code:'123456',password:'pw',create:null,verify:null};
 const fetcher=async(url,o={})=>{
  const json=x=>({ok:true,status:200,json:async()=>x}),u=String(url);
  if(!u.startsWith(SANDBOX)||np.down)return {ok:false,status:503,text:async()=>'',json:async()=>({})};
  const no=(status,message)=>({ok:false,status,json:async()=>({message})}),b=o.body?JSON.parse(o.body):null;
  if(o.method&&o.method!=='GET')np.writes++;
  if(u.endsWith('/v1/auth'))return b.email==='host@example.com'&&b.password===np.password?json({token:'jwt'}):no(403,'Invalid credentials');
  if(u.endsWith('/v1/payout')&&o.method==='POST'){
   np.calls.push(b);if(o.headers.authorization!=='Bearer jwt')return no(401,'no token');if(np.create)return np.create(no);
   const w=b.withdrawals[0],p={id:'i'+(np.payouts.length+1),batch_withdrawal_id:'b'+(np.payouts.length+1),status:'CREATING',hash:null,...w,amount:String(w.amount)};np.payouts.push(p);
   return json({id:p.batch_withdrawal_id,withdrawals:[p]});
  }
  const batch=u.match(/\/v1\/payout\/(\w+)\/verify$/)?.[1];
  if(batch){if(np.verify)return np.verify(no);if(b.verification_code!==np.code)return no(400,'Wrong code');np.payouts.find(p=>p.batch_withdrawal_id===batch).status='WAITING';return json('OK');}
  if(u.includes('/v1/payout?'))return json({payouts:np.payouts.filter(p=>p.batch_withdrawal_id===new URL(u).searchParams.get('batch_id'))});
  if(u.endsWith('/v1/balance'))return json(Object.fromEntries(Object.entries(np.balance).map(([k,amount])=>[k,{amount,pendingAmount:0}])));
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

const AUTO={NOWPAYMENTS_PAYOUT_EMAIL:'host@example.com',NOWPAYMENTS_PAYOUT_PASSWORD:'pw'};
async function approved(t,env={},units=40){
 const s=await setup(t,{...AUTO,...env}),id=(await s.ask(BSC,units)).body.withdrawal.id;
 const host=(what,body={})=>s.call(HOST,'/api/admin/withdrawal-'+what,{id,...body}),row=async()=>(await s.call(HOST,'/api/admin/withdrawals')).body.withdrawals.find(w=>w.id===id);
 assert.equal((await host('approve')).status,200);
 return {...s,id,host,row,follow:()=>s.app.payouts.follow()};
}

test('automatic payouts are off without both the email and the password',async t=>{
 assert.equal(parseNowpayments(ENV).payout,null);assert.deepEqual(parseNowpayments({...ENV,...AUTO}).payout,{email:'host@example.com',password:'pw'});
 for(const k of Object.keys(AUTO))assert.throws(()=>parseNowpayments({...ENV,...AUTO,[k]:''}),/both/);
 const {ask,call,np}=await setup(t),id=(await ask()).body.withdrawal.id;await call(HOST,'/api/admin/withdrawal-approve',{id});
 for(const what of ['send','confirm'])assert.equal((await call(HOST,'/api/admin/withdrawal-'+what,{id,code:'123456'})).status,404);
 assert.equal(np.writes,0);
});

test('automatic: prepared, released with the code, paid when NOWPayments says so',async t=>{
 const {np,host,row,follow,balance,call,id,db}=await approved(t);
 assert.equal((await host('confirm',{code:'123456'})).status,409,'nothing to confirm yet');
 const sent=await host('send');assert.equal(sent.status,200,sent.body.error);
 assert.deepEqual(np.calls,[{withdrawals:[{address:BSC,currency:'usdtbsc',amount:40,unique_external_id:id}]}]);
 assert.equal((await row()).payout,'creating');await follow();assert.equal((await row()).status,'approved','no code, no money');
 assert.equal((await host('confirm',{code:'12'})).status,400);assert.match((await host('confirm',{code:'999999'})).body.error,/Wrong code/);
 assert.equal((await host('confirm',{code:'123456'})).status,200);assert.equal((await host('confirm',{code:'123456'})).status,409);
 for(const status of ['CREATING','PROCESSING','SENDING']){np.payouts[0].status=status;await follow();assert.equal((await row()).status,'approved');}
 Object.assign(np.payouts[0],{status:'FINISHED',hash:'0xabc'});await follow();await follow();
 const mine=(await call(PLAYER,'/api/withdrawals')).body.withdrawals[0];assert.equal(mine.status,'paid');assert.equal(mine.txid,'0xabc');assert.equal('payout' in mine,false);
 assert.equal((await host('reject')).status,409);assert.equal(balance(),60);
 assert.deepEqual(db.prepare("SELECT amount FROM ledger WHERE user=? AND kind LIKE 'withdraw%'").all(PLAYER).map(x=>x.amount),[-40]);
});

test('automatic: while a payout is open there is no second one, no refund and no payment by hand',async t=>{
 const {np,host,follow,balance,row}=await approved(t);
 const two=await Promise.all([host('send'),host('send')]);assert.deepEqual(two.map(x=>x.status).sort(),[200,409]);
 const stuck=async why=>{for(const what of ['send','reject','paid'])assert.equal((await host(what)).status,409,what+' '+why);};
 await stuck('before the code');
 np.verify=()=>{throw new Error('timeout');};assert.equal((await host('confirm',{code:'123456'})).status,502);await stuck('after an unclear answer');np.verify=null;
 for(const status of ['WAITING','SENDING','FAILED','SOMETHING NEW']){np.payouts[0].status=status;await follow();const r=await host('reject');assert.ok(r.status===409||r.status===502,status);}
 const all=np.payouts;np.payouts=[];assert.equal((await host('reject')).status,502,'NOWPayments does not know it');np.payouts=all;
 np.down=true;assert.equal((await host('reject')).status,502,'NOWPayments is silent');np.down=false;
 assert.equal(np.calls.length,1);assert.equal(balance(),60);
 np.payouts[0].status='REJECTED';await follow();assert.equal((await row()).payout,'rejected');assert.equal((await row()).status,'approved');
 assert.equal((await host('send')).status,200);assert.equal(np.calls.length,2);assert.equal((await host('reject')).status,409,'the new one is open');
 np.payouts[1].status='REJECTED';assert.equal((await host('reject')).status,200);assert.equal((await host('reject')).status,409);assert.equal(balance(),100,'given back once');
});

test('automatic: finished just before the host gives the money back',async t=>{
 const {np,host,balance,row}=await approved(t);await host('send');await host('confirm',{code:'123456'});
 np.payouts[0].status='FINISHED';assert.equal((await host('reject')).status,409);assert.equal((await row()).status,'paid');assert.equal(balance(),60);
});

test('automatic: what stops a payout before it is made',async t=>{
 const {np,host,row,call,id,ask}=await approved(t);
 np.balance.usdtbsc=39.99;assert.match((await host('send')).body.error,/39.99 USDT on BSC BEP20 and this needs 40/);np.balance={};assert.match((await host('send')).body.error,/has 0 USDT/);np.balance={usdtbsc:1000};
 np.password='changed';const e=(await host('send')).body.error;assert.match(e,/refused the sign-in/);assert.doesNotMatch(e,/pw|host@example/);np.password='pw';
 np.create=no=>no(403,'Access denied: <b>IP</b> 1.2.3.4');assert.match((await host('send')).body.error,/NOWPayments says: Access denied/);
 np.create=()=>{throw new Error('timeout');};assert.equal((await host('send')).status,502);
 np.create=()=>({ok:true,status:200,json:async()=>({id:'b9',withdrawals:[{id:'i9',address:TRON,currency:'usdtbsc',amount:'40'}]})});assert.equal((await host('send')).status,502,'another address in the answer');np.create=null;
 assert.equal((await row()).payout,null);
 for(const what of ['send','confirm'])assert.equal((await call(PLAYER,'/api/admin/withdrawal-'+what,{id})).status,404);
 const other=(await (async()=>{await host('reject');return ask(BSC,10);})()).body.withdrawal.id;
 assert.equal((await call(HOST,'/api/admin/withdrawal-send',{id:other})).status,409,'approve first');
});

test('two accounts paid out to one address are linked, but only once the host has approved',async t=>{
 const {ask,call,give,app}=await setup(t),linked=()=>app.store.money.db.prepare('SELECT COUNT(*) AS n FROM links a JOIN links b ON a.kind=b.kind AND a.hash=b.hash WHERE a.user=? AND b.user=?').get(PLAYER,OTHER).n;
 give(OTHER,100);
 const approve=async id=>assert.equal((await call(HOST,'/api/admin/withdrawal-approve',{id})).status,200);
 await approve((await ask()).body.withdrawal.id);
 const other=(await ask(BSC.toLowerCase(),10,OTHER)).body.withdrawal.id;assert.equal(linked(),0,'anyone can type in an address');
 await approve(other);assert.equal(linked(),1);
 const open=await call(PLAYER,'/api/tables',{kind:'classic',format:'1v1',stake:10});assert.equal(open.status,200,open.body.error);
 const join=await call(OTHER,'/api/join',{tableId:open.body.table.id});assert.equal(join.status,403);assert.match(join.body.error,/linked/);
});
