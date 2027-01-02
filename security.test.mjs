import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {request} from 'node:http';
import {build,isPrivateIp} from './server.mjs';
import {makeLobby} from './tables.mjs';
import {openStore} from './store.mjs';
import {makeWallet} from './crypto/wallet.mjs';
import {PRESETS} from './crypto/config.mjs';
import {addressOfKey,depositAccount} from './crypto/hd.mjs';
import {compressedOf,tronAddress} from './crypto/tron.mjs';
import {makeJournal} from './crypto/journal.mjs';
import {runOnce} from './crypto/signer.mjs';

const quiet={log(){},error(){},warn(){}};
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const KEY='0x'+'11'.repeat(32),keyOf=i=>'0x'+String(i+20).padStart(2,'0').repeat(32);

async function serve(t,env={},options={}){
 const app=build({LOCAL_TEST_LOGIN:'yes',...env},options);
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(()=>{app.server.closeAllConnections();app.server.close();});
 return {...app,base:'http://127.0.0.1:'+app.server.address().port};
}

test('a timed-out call to DatHost answers 500 and the server keeps running',async t=>{
 const provider={slotCount:1,servers:[{}],async start(){},async stop(){},
  async acceptEvent(){throw new DOMException('timed out','TimeoutError');}};
 const {base}=await serve(t,{PROVIDER_MODE:'matchzy'},{provider});
 const r=await fetch(base+'/api/matchzy/webhook',{method:'POST',body:'{}'});
 assert.equal(r.status,500);assert.deepEqual(await r.json(),{error:'Server error'});
 assert.equal((await fetch(base+'/healthz')).status,200);
});

function lobbyOf({status='ready',admin}={}){
 const provider={slotCount:1,start:async()=>({providerId:'1',address:'192.0.2.1:27015',ready:true}),poll:async()=>({ready:true,address:'192.0.2.1:27015',status}),stop:async()=>{}};
 const balances=new Map();
 return {balances,lobby:makeLobby({provider,balances,profiles:new Map(),log:quiet,prewarm:false,admin:()=>admin})};
}

test('the creator cannot take back a SpinCounter match after seeing the wheel; the operator can cancel it',async()=>{
 const {lobby,balances}=lobbyOf({admin:'host'}),ids=['a','b','c','host'];
 const t=lobby.create('a',{kind:'spin',format:'1v1',stake:10});
 for(const u of ids.slice(1))lobby.join(u,t.id);
 for(const u of ids)lobby.ready(u);
 assert.ok(t.spin);
 assert.throws(()=>lobby.cancel('a'),e=>e.code===409&&/operator/.test(e.message));
 await wait();
 assert.throws(()=>lobby.cancel('a'),{code:409});
 assert.equal(lobby.view('a').table.canCancel,false);assert.equal(lobby.view('host').table.canCancel,true);
 lobby.cancel('host');
 for(const u of ids)assert.equal(balances.get(u),1000);
});

test('a duel can be cancelled by its creator until rounds are played, not after',async()=>{
 for(const [status,allowed] of [['ready',true],['running',false]]){
  const {lobby}=lobbyOf({status});
  const t=lobby.create('a',{kind:'classic',format:'1v1',stake:10});lobby.join('b',t.id);
  lobby.ready('a');lobby.ready('b');await wait();await lobby.tick();
  assert.equal(lobby.view('a').table.canCancel,allowed,status);
  if(allowed)lobby.cancel('a');else assert.throws(()=>lobby.cancel('a'),{code:409});
 }
});

function hacked(makeWithdrawals,{family='utxo',cap='0.02'}={}){
 const key=family==='utxo'?'btcTestnet4':'tronNile',chain={...PRESETS[key],key};
 const hot=addressOfKey(compressedOf(KEY),chain);let coin=0,sent=0;
 chain.api={
  get:async p=>p.includes('/utxo')?[{txid:(++coin).toString(16).padStart(64,'0'),vout:0,value:1e8}]:p==='/fee-estimates'?{3:1}:null,
  post:async p=>p==='/wallet/triggerconstantcontract'?{constant_result:[(10n**12n).toString(16).padStart(64,'0')]}:p==='/wallet/getaccount'?{balance:1e9}:{blockID:'ab'.repeat(32),block_header:{raw_data:{number:123456}}}};
 const journal=makeJournal(),alerts=[];
 const api={get:async()=>({withdrawals:makeWithdrawals(chain),hot:{[key]:hot}}),post:async()=>{sent++;return {txid:'a'.repeat(64),status:'sent'};}};
 const round=()=>runOnce({api,privateKey:KEY,chains:()=>chain,maxCoin:{BTC:'0.01'},maxAmount:'500',dailyMax:{BTC:cap,USD:cap},journal,pause:0,log:quiet,alert:async x=>{alerts.push(x);}});
 return {round,alerts,sent:()=>sent};
}

test('a hacked website cannot pass the signer\'s daily cap by reusing one withdrawal id',async()=>{
 const btc=(to,id='same')=>({id,chain:'btcTestnet4',token:'BTC',to,raw:'900000',units:100});
 const at=(i,chain)=>addressOfKey(compressedOf(keyOf(i)),chain);
 const other=hacked(chain=>Array.from({length:6},(_,i)=>btc(at(i,chain))));
 await other.round();
 assert.equal(other.sent(),1);assert.equal(other.alerts.filter(x=>/already signed/.test(x)).length,1);

 const again=hacked(chain=>Array.from({length:6},()=>btc(at(1,chain))));
 await again.round();
 assert.equal(again.sent(),2,'0.009 twice fits 0.02, a third does not');
 assert.equal(again.alerts.filter(x=>/24-hour cap/.test(x)).length,1);

 const tron=hacked(chain=>Array.from({length:6},()=>({id:'same',chain:'tronNile',token:'USDT',tokenAddress:chain.tokens.USDT.address,to:tronAddress(compressedOf(keyOf(1))),raw:'40000000',units:40})),{family:'tron',cap:'100'});
 await tron.round();
 assert.equal(tron.sent(),2);
});

test('a lost answer does not use up the cap: a new transaction on the same coin counts once',async()=>{
 const chain={...PRESETS.btcTestnet4,key:'btcTestnet4'},hot=addressOfKey(compressedOf(KEY),chain);
 chain.api={get:async p=>p.includes('/utxo')?[{txid:'01'.repeat(32),vout:0,value:1e8}]:{3:1}};
 let tries=0;
 const w={id:'w',chain:'btcTestnet4',token:'BTC',to:addressOfKey(compressedOf(keyOf(1)),chain),raw:'900000',units:100};
 const api={get:async()=>({withdrawals:[w],hot:{btcTestnet4:hot}}),post:async()=>{if(++tries<5)throw new Error('connection lost');return {txid:'a'.repeat(64),status:'sent'};}};
 const journal=makeJournal(),round=()=>runOnce({api,privateKey:KEY,chains:()=>chain,maxCoin:{BTC:'0.01'},dailyMax:{BTC:'0.01'},journal,pause:0,log:quiet});
 for(let i=0;i<4;i++)await assert.rejects(round(),/connection lost/);
 assert.equal(await round(),1);assert.equal(journal.paidToday('BTC'),900000n);
});

test('withdrawals: a mistyped address is refused, only an approved one links accounts, and requests are limited',()=>{
 const store=openStore(':memory:',{startBalance:0,log:quiet}),linked=[];
 const chain={...PRESETS.sepolia,key:'sepolia',family:'evm',addrKey:'evm',withdrawFee:0,hot:null,
  xpub:depositAccount('test test test test test test test test test test test junk').xpub,
  tokens:{USDC:{symbol:'USDC',...PRESETS.sepolia.tokens.USDC}}};
 const config={chains:{sepolia:chain},unitCents:100,withdrawals:true,limits:{min:10,max:500,daily:1000},autoApprove:{max:0,daily:0},kycThreshold:2000,kycSalt:''};
 const wallet=makeWallet({store,config,log:quiet,hooks:{onWithdrawal:(u,a)=>linked.push([u,a])}});
 store.money.tx(()=>store.money.credit('p',1000,'deposit'));
 const good='0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',ask=to=>wallet.requestWithdrawal('p',{chain:'sepolia',token:'USDC',to,units:10});
 assert.throws(()=>ask(good.replace('5aAeb','5aAeB')),{code:400});
 for(let i=0;i<19;i++)wallet.cancelWithdrawal('p',ask(i%2?good:good.toLowerCase()).id);
 assert.deepEqual(linked,[]);
 const w=ask(good);wallet.approve('host',w.id);
 assert.deepEqual(linked,[['p','evm:'+good.toLowerCase()]]);
 wallet.reject('host',w.id);
 assert.throws(()=>ask(good),{code:429});
 assert.equal(store.ledger.balance('p'),1000);
});

test('Steam sign-in: a flood of started sign-ins does not break one in progress; forged and mixed-up cookies fail',async t=>{
 const fetcher=async url=>String(url).includes('openid/login')?{ok:true,text:async()=>'ns:x\nis_valid:true\n'}:{ok:false};
 const {base}=await serve(t,{},{fetcher});
 const begin=async()=>{const r=await fetch(base+'/auth/steam',{redirect:'manual'});return {to:new URL(r.headers.get('location')),cookie:r.headers.getSetCookie()[0].split(';')[0]};};
 let seq=0;
 const finish=({to,cookie})=>{
  const id='https://steamcommunity.com/openid/id/76561198000000101',back=to.searchParams.get('openid.return_to');
  const q=new URL(back).searchParams;
  for(const [k,v] of Object.entries({ns:'http://specs.openid.net/auth/2.0',mode:'id_res',op_endpoint:'https://steamcommunity.com/openid/login',return_to:back,claimed_id:id,identity:id,
   response_nonce:new Date().toISOString().slice(0,19)+'Z'+(++seq),assoc_handle:'1',signed:'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',sig:'x'}))q.set('openid.'+k,v);
  return fetch(base+'/auth/steam/callback?'+q,{redirect:'manual',headers:{cookie}}).then(r=>r.headers.get('location'));
 };
 const mine=await begin();
 for(let i=0;i<300;i++)await begin();
 assert.equal(await finish(mine),'/');
 const x=await begin(),y=await begin();
 assert.equal(await finish({to:x.to,cookie:y.cookie}),'/?login=failed');
 assert.equal(await finish({to:x.to,cookie:x.cookie.slice(0,-3)+'abc'}),'/?login=failed');
 const [state,expires,mac]=x.cookie.split('=')[1].split('.');
 assert.equal(await finish({to:x.to,cookie:`sc_openid=${state}.${Number(expires)+1e6}.${mac}`}),'/?login=failed');
 assert.equal(await finish({to:x.to,cookie:''}),'/?login=failed');
});

test('page files are compressed and answered with 304 when unchanged; back office files are never cached',async t=>{
 const {base}=await serve(t);
 const raw=(path,headers={})=>new Promise((ok,bad)=>request(base+path,{headers},r=>{const parts=[];r.on('data',c=>parts.push(c));r.on('end',()=>ok({status:r.statusCode,headers:r.headers,body:Buffer.concat(parts)}));}).on('error',bad).end());
 const plain=await raw('/app.js'),zip=await raw('/app.js',{'accept-encoding':'gzip'});
 assert.equal(zip.headers['content-encoding'],'gzip');assert.deepEqual(gunzipSync(zip.body),plain.body);assert.ok(zip.body.length<plain.body.length/2);
 assert.equal((await raw('/app.js',{'if-none-match':plain.headers.etag})).status,304);
 assert.equal((await raw('/logo.svg')).headers['cache-control'],'public, max-age=604800');
 const login=await fetch(base+'/api/test-login',{method:'POST',headers:{origin:'http://127.0.0.1:3000','x-spin-action':'1'},body:JSON.stringify({id:'76561198000000101'})});
 const admin=await raw('/admin.js',{cookie:login.headers.getSetCookie()[0].split(';')[0]});
 assert.equal(admin.status,200);assert.equal(admin.headers['cache-control'],'no-store');assert.equal(admin.headers.etag,undefined);
});

test('proxy addresses are never taken for a visitor',()=>{
 for(const ip of ['10.1.2.3','172.16.0.1','172.31.9.9','192.168.0.4','100.64.0.1','127.0.0.1','::1','::ffff:10.0.0.1','fd00::1','fe80::1'])assert.ok(isPrivateIp(ip),ip);
 for(const ip of ['8.8.8.8','172.32.0.1','100.128.0.1','2a00:1450::1'])assert.ok(!isPrivateIp(ip),ip);
});

test('a queue setting that is not a number stops the start',()=>{
 for(const env of [{READY_SECONDS:'abc'},{MAX_OPEN_TABLES:'-1'},{OPEN_MATCH_MINUTES:'0'}])assert.throws(()=>build({LOCAL_TEST_LOGIN:'yes',...env}),/must be/);
});

test('cups: players cannot change one, and its back office is a 404 for everyone but the host',async t=>{
 const app=await serve(t),{base}=app,cookies={};
 const get=(who,path)=>fetch(base+path,{headers:cookies[who]?{cookie:cookies[who]}:{},redirect:'manual'});
 const post=(who,path,body={})=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',...(cookies[who]?{cookie:cookies[who]}:{})},body:JSON.stringify(body)});
 for(const n of [1,2]){const r=await post('','/api/test-login',{id:'7656119800000010'+n});cookies[n]=r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');}
 const nothing=await(await get(2,'/no-such-page')).text();
 for(const who of ['',2]){
  for(const p of ['/admin-cups.js','/api/admin/cups','/api/admin/cup?id=x','/api/admin/cups/plan']){const r=await get(who,p);assert.equal(r.status,404,p);assert.equal(await r.text(),nothing);}
  for(const act of ['save','open','pause','cancel','remove','move-up','replay','result','daily','skip'])assert.equal((await post(who,'/api/admin/cups/'+act,{name:'Mine',size:8,day:'2030-01-01',time:'20:00'})).status,404,act);
 }
 assert.deepEqual((await(await get(1,'/api/admin/cups')).json()).cups,[]);assert.equal((await get(1,'/admin-cups.js')).status,200);
 assert.equal((await post('','/api/cup/signup',{code:'DAILY'})).status,401);assert.equal((await post(2,'/api/cup/open',{code:'DAILY'})).status,404);
 // a request from another site is refused
 assert.equal((await fetch(base+'/api/cup/signup',{method:'POST',headers:{origin:'https://evil.example','x-spin-action':'1',cookie:cookies[2]},body:'{}'})).status,403);
});

test('cups: guessing codes is limited, the link says nothing, and sign-in returns only to a cup',async t=>{
 const {base}=await serve(t),get=path=>fetch(base+path,{redirect:'manual'}),seen=[];
 for(let i=0;i<31;i++)seen.push((await get('/api/cup/GUESS'+i)).status);
 assert.deepEqual([...new Set(seen.slice(0,30))],[404]);assert.equal(seen[30],429);
 const link=await get('/cup/GUESS1');assert.equal(link.status,303);assert.equal(link.headers.get('location'),'/#/cup/GUESS1');
 const back=async next=>{const r=await get('/auth/steam?next='+encodeURIComponent(next)),to=new URL(new URL(r.headers.get('location')).searchParams.get('openid.return_to'));
  return (await fetch(base+to.pathname+to.search,{redirect:'manual'})).headers.get('location');};
 assert.equal(await back('/cup/FRIDAY'),'/cup/FRIDAY?login=failed');
 for(const bad of ['/cup/../admin','//evil.example','/cup/FRI DAY','https://evil.example/cup/A'])assert.equal(await back(bad),'/?login=failed',bad);
});
