// BTC/LTC and USDT on TRON, without a network: fake Esplora and TronGrid APIs stand in.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {parseCryptoConfig,PRESETS} from './crypto/config.mjs';
import {depositAccount,addressOfKey,chainAddresses} from './crypto/hd.mjs';
import {makeCryptoService} from './crypto/monitor.mjs';
import {runOnce} from './crypto/signer.mjs';
import {signUtxoWithdrawal,outScript} from './crypto/utxo.mjs';
import {compressedOf,tronAddress,tronToHex,tronFromHex,isTronAddress,decodeSigned,txidOf,signTron,buildTrc20Transfer,signTronWithdrawal} from './crypto/tron.mjs';
import {makePrices} from './crypto/prices.mjs';

const MNEMONIC='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const HOT_KEY=generatePrivateKey(),HOT=privateKeyToAccount(HOT_KEY),HOT_PUB=compressedOf(HOT_KEY);
const HOST='76561198000000101',PLAYER='76561198000000102';
const TOKEN='y'.repeat(40);
const BTC_T={...PRESETS.btcTestnet4,key:'btcTestnet4'},NILE={...PRESETS.tronNile,key:'tronNile'};
const NILE_USDT=NILE.tokens.USDT.address;
const ENV={APP_ORIGIN:'http://127.0.0.1:3000',LOCAL_TEST_LOGIN:'yes',CRYPTO_PAYMENTS:'on',CRYPTO_CHAINS:'btcTestnet4,tronNile',
 DEPOSIT_XPUB_BTC_TEST:depositAccount(MNEMONIC,BTC_T.path).xpub,DEPOSIT_XPUB_TRON:depositAccount(MNEMONIC,NILE.path).xpub,
 HOT_WALLET_PUBKEY:Buffer.from(HOT_PUB).toString('hex'),SIGNER_TOKEN:TOKEN,ADMIN_STEAMID:HOST,CRYPTO_TEST_PRICES:'BTC=50000',
 WITHDRAW_MIN:'10',WITHDRAW_MAX:'500',WITHDRAW_DAILY_MAX:'1000'};
const hex=b=>Buffer.from(b).toString('hex');
// a testnet address nobody here owns
const strangerBtc=()=>btc.p2wpkh(compressedOf(generatePrivateKey()),btc.TEST_NETWORK).address;

function fakeEsplora(){
 const e={tip:100,txs:new Map(),byId:new Map(),utxos:new Map(),posted:[],n:0,
  // a transaction paying `value` sats to `address`, mined at height (or unconfirmed)
  pay(address,value,height=e.tip){
   const txid=(++e.n).toString(16).padStart(64,'0'),script=hex(outScript(address,BTC_T));
   const tx={txid,status:height?{confirmed:true,block_height:height}:{confirmed:false},vout:[{scriptpubkey:'0014'+'00'.repeat(20),scriptpubkey_address:'tb1qother',value:1234},{scriptpubkey:script,scriptpubkey_address:address,value}]};
   e.byId.set(txid,tx);if(!e.txs.has(address))e.txs.set(address,[]);e.txs.get(address).unshift(tx);
   if(!e.utxos.has(address))e.utxos.set(address,[]);e.utxos.get(address).push({txid,vout:1,value,status:tx.status});
   return txid;
  },
  async get(path){
   let m;
   if(path==='/block-height/0')return BTC_T.genesis;
   if(path==='/blocks/tip/height')return e.tip;
   if(path==='/fee-estimates')return {'3':5,'6':2};
   if((m=path.match(/^\/address\/([^/]+)\/txs$/)))return e.txs.get(m[1])||[];
   if((m=path.match(/^\/address\/([^/]+)\/txs\/chain\//)))return [];
   if((m=path.match(/^\/address\/([^/]+)\/utxo$/)))return e.utxos.get(m[1])||[];
   if((m=path.match(/^\/tx\/([0-9a-f]{64})\/status$/)))return e.byId.get(m[1])?.status??null;
   if((m=path.match(/^\/tx\/([0-9a-f]{64})$/)))return e.byId.get(m[1])??null;
   throw new Error('fake esplora: '+path);
  },
  async post(path,body){
   assert.equal(path,'/tx');
   const tx=btc.Transaction.fromRaw(Buffer.from(body,'hex'));
   e.posted.push(tx);e.byId.set(tx.id,{txid:tx.id,status:{confirmed:false},vout:[]});
   return tx.id;
  },
 };
 return e;
}

function fakeTron(){
 const abiString=s=>'20'.padStart(64,'0')+s.length.toString(16).padStart(64,'0')+Buffer.from(s).toString('hex').padEnd(64,'0');
 const t={block:5000,transfers:[],broadcast:[],refuse:false,mined:new Set(),solid:new Map(),balances:new Map(),
  deposit(to,value){const id=hex(Buffer.from((t.transfers.length+1).toString().padStart(32,'0')));t.transfers.push({transaction_id:id,token_info:{address:NILE_USDT,decimals:6,symbol:'USDT'},block_timestamp:Date.now(),from:'TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',to,type:'Transfer',value:String(value)});return id;},
  async get(path){
   const m=path.match(/^\/v1\/accounts\/([^/]+)\/transactions\/trc20\?(.*)$/);
   if(!m)throw new Error('fake tron: '+path);
   const q=new URLSearchParams(m[2]);
   assert.equal(q.get('only_confirmed'),'true');assert.equal(q.get('only_to'),'true');
   return {success:true,data:t.transfers.filter(x=>x.to===m[1]&&x.token_info.address===q.get('contract_address'))};
  },
  async post(path,body){
   switch(path){
    case '/wallet/getblockbynum':return {blockID:NILE.genesis};
    case '/wallet/triggerconstantcontract':{
     const f=body.function_selector;
     if(f==='symbol()')return {constant_result:[abiString('USDT')]};
     if(f==='decimals()')return {constant_result:['6'.padStart(64,'0')]};
     if(f==='balanceOf(address)')return {constant_result:[(t.balances.get(tronFromHex('41'+body.parameter.slice(24)))??0n).toString(16).padStart(64,'0')]};
     throw new Error(f);
    }
    case '/walletsolidity/getnowblock':return {block_header:{raw_data:{number:t.block-20}}};
    case '/wallet/getnowblock':return {blockID:'00000000000013880000'+'ab'.repeat(22),block_header:{raw_data:{number:t.block}}};
    case '/wallet/getaccount':return {balance:100_000_000};
    case '/wallet/broadcasthex':if(t.refuse)return {result:false,code:'SERVER_BUSY'};t.broadcast.push(body.transaction);return {result:true};
    case '/walletsolidity/gettransactioninfobyid':return t.solid.has(body.value)?{id:body.value,receipt:{result:t.solid.get(body.value)}}:{};
    case '/wallet/gettransactioninfobyid':return t.mined.has(body.value)||t.solid.has(body.value)?{id:body.value}:{};
    case '/wallet/gettransactionbyid':return t.broadcast.some(h=>h.includes(body.value))?{txID:body.value}:{};
   }
   throw new Error('fake tron: '+path);
  },
 };
 return t;
}

async function setup(t,env={}){
 const esplora=fakeEsplora(),tron=fakeTron();
 const app=build({...ENV,...env},{chainClients:{btcTestnet4:esplora,tronNile:tron},cryptoManual:true});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.server.close());
 const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 const login=async id=>{const r=await fetch(base+'/api/test-login',{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json'},body:JSON.stringify({id})});assert.equal(r.status,200);cookies[id]=r.headers.getSetCookie()[0].split(';')[0];};
 const call=async(id,path,body)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:cookies[id]||''},body:body?JSON.stringify(body):undefined});return {status:r.status,body:await r.json()};};
 const signerApi={get:async p=>{const r=await fetch(base+p,{headers:{authorization:'Bearer '+TOKEN}});const b=await r.json();if(!r.ok)throw new Error(b.error);return b;},
  post:async(p,body)=>{const r=await fetch(base+p,{method:'POST',headers:{authorization:'Bearer '+TOKEN,'content-type':'application/json'},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw new Error(b.error);return b;}};
 const chains=k=>({btcTestnet4:{...BTC_T,family:'utxo',api:esplora},tronNile:{...NILE,family:'tron',api:tron}})[k];
 const sign=()=>runOnce({api:signerApi,account:HOT,privateKey:HOT_KEY,chains,log:{log(){}},pause:0});
 await login(HOST);await login(PLAYER);
 await call(HOST,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'01001012345',birthDate:'1995-04-02'});
 return {app,esplora,tron,call,signerApi,sign,chains,tick:()=>app.crypto.tick()};
}

test('BTC, LTC and TRON addresses: standard derivations, from the xpub alone',()=>{
 // BIP-84 test vectors
 const btcMain={...PRESETS.bitcoin,key:'bitcoin'},ltc={...PRESETS.litecoin,key:'litecoin'},tron={...PRESETS.tron,key:'tron'};
 assert.equal(chainAddresses(depositAccount(MNEMONIC,btcMain.path).xpub,btcMain)(0),'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
 assert.equal(chainAddresses(depositAccount(MNEMONIC,BTC_T.path).xpub,BTC_T)(0),'tb1q6rz28mcfaxtmd6v789l9rrlrusdprr9pqcpvkl');
 assert.equal(chainAddresses(depositAccount(MNEMONIC,ltc.path).xpub,ltc)(0),'ltc1qjmxnz78nmc8nq77wuxh25n2es7rzm5c2rkk4wh');
 // TRON m/44'/195'/0'/0/0 of the same mnemonic
 assert.equal(chainAddresses(depositAccount(MNEMONIC,tron.path).xpub,tron)(0),'TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH');
 // a TRON address is the EVM address of the same key, 0x41-prefixed
 assert.equal(tronToHex(addressOfKey(HOT_PUB,tron)),'41'+HOT.address.slice(2).toLowerCase());
 assert.ok(isTronAddress(NILE_USDT));assert.ok(!isTronAddress(NILE_USDT.slice(0,-1)+'X'));
 assert.equal(outScript('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',ltc),null,'a BTC address is not an LTC address');
});

test('TRON transactions: our bytes and txid agree with a real node',async()=>{
 // built by nile.trongrid.io /wallet/triggersmartcontract (13 Dec 2026): USDT transfer of 1.234567 to TVF2Mp…
 const nodeRaw='0a0217ed22083aa698e6dfcaba8240e0f4b2f9a6345aae01081f12a9010a31747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e54726967676572536d617274436f6e747261637412740a1541242aa579f130bf6fea5eac12aa6b846fb8b293ab121541eca9bc828a3005b9a3b909f2cc5c2a54794de05f2244a9059cbb000000000000000000000000d3682962027e721c5247a9faf7865fe4a71d5438000000000000000000000000000000000000000000000000000000000012d6877084afaff9a63490018087a70e';
 assert.equal(txidOf(Buffer.from(nodeRaw,'hex')),'f95787714bd43225eba6e5244aacf69c757fb514eb14ee34e302453d92c3305f');
 const tx=await decodeSigned(await signTron(Buffer.from(nodeRaw,'hex'),HOT_KEY));
 assert.deepEqual({owner:tx.owner,contract:tx.contract,to:tx.to,amount:tx.amount,feeLimit:tx.feeLimit,signer:tx.signer},
  {owner:'TDGSR64oU4QDpViKfdwawSiqwyqpUB6JUD',contract:NILE_USDT,to:'TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',amount:1234567n,feeLimit:30000000n,signer:tronAddress(HOT_PUB)});
 // ours: the same message apart from the block reference and the times
 const ours=Buffer.from(buildTrc20Transfer({from:'TDGSR64oU4QDpViKfdwawSiqwyqpUB6JUD',contract:NILE_USDT,to:'TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',amount:1234567n,feeLimit:30000000,
  refBlock:{number:0x17ed,id:'0'.repeat(16)+'3aa698e6dfcaba82'+'0'.repeat(32)},now:1797161260000})).toString('hex');
 const contractPart=h=>h.slice(h.indexOf('5aae01'),h.indexOf('5aae01')+2*0xb1);
 assert.equal(ours.slice(0,24),nodeRaw.slice(0,24),'ref block bytes and hash');
 assert.equal(contractPart(ours),contractPart(nodeRaw),'contract call');
 assert.ok(ours.endsWith('90018087a70e'),'fee limit');
});

test('BTC: deposit credited once at the price when it confirms; payout fixed at approval; signer pays from the hot wallet; server checks and sends',async t=>{
 const {app,esplora,call,signerApi,sign,chains,tick}=await setup(t);
 const me0=(await call(PLAYER,'/api/wallet')).body;
 const addr=me0.chains.find(c=>c.key==='btcTestnet4').address;
 assert.equal(addr,chainAddresses(ENV.DEPOSIT_XPUB_BTC_TEST,BTC_T)(0));
 assert.equal(me0.chains.find(c=>c.key==='tronNile').address,chainAddresses(ENV.DEPOSIT_XPUB_TRON,NILE)(0));
 assert.equal(me0.address,null,'no EVM network on');

 // 0.001 BTC at $50,000 = $50 -> S$50, after 2 confirmations
 esplora.pay(addr,100_000);
 await tick();assert.equal((await call(PLAYER,'/api/wallet')).body.balance,0,'1 confirmation is not enough');
 esplora.tip++;await tick();await tick();
 let me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.balance,50);assert.equal(me.deposits[0].amount,'0.001');assert.equal(me.deposits[0].price,50000);

 // withdraw S$22: S$2 network fee, $20 of BTC at the price when the host approves
 const to=strangerBtc();
 const ask=body=>call(PLAYER,'/api/withdraw',{chain:'btcTestnet4',token:'BTC',to,units:22,...body});
 assert.equal((await ask({to:'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'})).status,400,'a mainnet address on testnet');
 assert.equal((await ask({to:addr})).status,400,'not to a SpinCounter address');
 let r=await ask();assert.equal(r.status,200,JSON.stringify(r.body));
 assert.equal(r.body.withdrawal.payout,null,'no BTC amount before approval');assert.equal(r.body.withdrawal.fee,2);
 const id=r.body.withdrawal.id;
 app.crypto.prices.cents=()=>4_000_000n; // BTC is $40,000 when the host approves
 assert.equal((await call(HOST,'/api/admin/approve',{id})).status,200);
 me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.withdrawals[0].payout,'0.0005','$20 at $40,000');

 // the hot wallet holds one coin of 0.01 BTC
 const hot=addressOfKey(HOT_PUB,BTC_T);esplora.pay(hot,1_000_000);
 // a transaction that pays someone else, or spends a deposit coin, is refused
 const [w]=(await signerApi.get('/api/signer/withdrawals')).withdrawals;
 const wrongTo=await signUtxoWithdrawal({w:{...w,to:strangerBtc()},privateKey:Buffer.from(HOT_KEY.slice(2),'hex'),publicKey:HOT_PUB,chain:chains('btcTestnet4'),api:esplora,maxAmount:'0.01'});
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:wrongTo}),/does not match/);
 const stolen=new btc.Transaction(),dep=depositAccount(MNEMONIC,BTC_T.path).node(0),depP=btc.p2wpkh(dep.publicKey,btc.TEST_NETWORK);
 stolen.addInput({txid:esplora.txs.get(addr)[0].txid,index:1,witnessUtxo:{script:depP.script,amount:100_000n}});
 stolen.addOutput({script:outScript(to,BTC_T),amount:50_000n});stolen.sign(dep.privateKey);stolen.finalize();
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:stolen.hex}),/not the hot wallet/);

 assert.equal(await sign(),1);
 assert.equal(esplora.posted.length,1);
 const sent=esplora.posted[0],outs=[...Array(sent.outputsLength).keys()].map(i=>sent.getOutput(i));
 assert.equal(outs[0].amount,50_000n);assert.equal(hex(outs[0].script),hex(outScript(to,BTC_T)));
 assert.equal(hex(outs[1].script),hex(outScript(hot,BTC_T)),'change back to the hot wallet');
 assert.ok(1_000_000n-50_000n-outs[1].amount<=BigInt(BTC_T.maxFeeSats));
 assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'sent');
 assert.equal(await sign(),0,'signed once only');

 // mined, then deep enough
 esplora.byId.get(sent.id).status={confirmed:true,block_height:esplora.tip};
 await tick();assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'sent');
 esplora.tip++;await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'confirmed');
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,28);
});

test('BTC: with no fresh price, deposits wait and the host cannot approve',async t=>{
 const {app,esplora,call,tick}=await setup(t);
 const addr=(await call(PLAYER,'/api/wallet')).body.chains.find(c=>c.key==='btcTestnet4').address;
 app.crypto.prices.cents=()=>null;
 esplora.pay(addr,100_000,esplora.tip-5);await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,0);
 assert.match(app.crypto.status.btcTestnet4.error,/price is not available/);
 app.crypto.prices.cents=()=>5_000_000n;await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,50,'credited once the price is back');
 const {body}=await call(PLAYER,'/api/withdraw',{chain:'btcTestnet4',token:'BTC',to:strangerBtc(),units:20});
 app.crypto.prices.cents=()=>null;
 const no=await call(HOST,'/api/admin/approve',{id:body.withdrawal.id});
 assert.equal(no.status,503);assert.match(no.body.error,/price is not available/);
 assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'requested');
 assert.equal((await call(PLAYER,'/api/withdraw/cancel',{id:body.withdrawal.id})).status,200);
 await call(HOST,'/api/wallet');
 const hostAddr=chainAddresses(ENV.DEPOSIT_XPUB_BTC_TEST,BTC_T)(1);
 assert.equal((await call(PLAYER,'/api/withdraw',{chain:'btcTestnet4',token:'BTC',to:hostAddr,units:20})).status,400,'not to another player\'s deposit address');
 assert.equal((await call(PLAYER,'/api/withdraw',{chain:'btcTestnet4',token:'BTC',to:addressOfKey(HOT_PUB,BTC_T),units:20})).status,400,'not to the hot wallet');
});

test('USDT on TRON: deposit credited once when solidified; signer signs our own transaction; server checks, sends and confirms',async t=>{
 const {app,tron,call,signerApi,sign,chains,tick}=await setup(t);
 const addr=(await call(PLAYER,'/api/wallet')).body.chains.find(c=>c.key==='tronNile').address;
 tron.deposit(addr,25_500_000);tron.deposit('TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',9_000_000);
 await tick();await tick();
 let me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.balance,25);assert.equal(me.changeCents,50);assert.equal(me.deposits.length,1);

 const to='TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi';
 assert.equal((await call(PLAYER,'/api/withdraw',{chain:'tronNile',token:'USDT',to:NILE_USDT,units:20})).status,400,'not to the token contract');
 assert.equal((await call(PLAYER,'/api/withdraw',{chain:'tronNile',token:'USDT',to:'0x'+'ab'.repeat(20),units:20})).status,400);
 let r=await call(PLAYER,'/api/withdraw',{chain:'tronNile',token:'USDT',to,units:20});
 assert.equal(r.status,200);assert.equal(r.body.withdrawal.payout,'18','S$20 minus the S$2 network fee');
 const id=r.body.withdrawal.id;
 await call(HOST,'/api/admin/approve',{id});

 tron.balances.set(tronAddress(HOT_PUB),1_000_000_000n);
 const [w]=(await signerApi.get('/api/signer/withdrawals')).withdrawals;
 const other=await signTronWithdrawal({w:{...w,raw:'19000000'},privateKey:HOT_KEY,chain:chains('tronNile'),api:tron});
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:other}),/does not match/);
 const stranger=await signTronWithdrawal({w,privateKey:generatePrivateKey(),chain:chains('tronNile'),api:{...tron,post:async(p,b)=>p==='/wallet/triggerconstantcontract'&&b.function_selector==='balanceOf(address)'?{constant_result:['f'.repeat(16).padStart(64,'0')]}:tron.post(p,b)}});
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:stranger}),/does not match/);

 assert.equal(await sign(),1);
 assert.equal(tron.broadcast.length,1);
 const tx=await decodeSigned(tron.broadcast[0]);
 assert.deepEqual({to:tx.to,amount:tx.amount,contract:tx.contract,signer:tx.signer},{to,amount:18_000_000n,contract:NILE_USDT,signer:tronAddress(HOT_PUB)});
 tron.solid.set(tx.txid,'SUCCESS');await tick();
 me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.withdrawals[0].status,'confirmed');assert.equal(me.balance,5);
 assert.match(me.withdrawals[0].explorer,/nile\.tronscan\.org\/#\/transaction\//);
});

test('TRON: a signed transfer that expires unsent goes back to the signer, never twice on chain',async()=>{
 let clock=Date.now();
 const store=openStore(':memory:',{startBalance:0}),tron=fakeTron();
 const config=parseCryptoConfig({...ENV,CRYPTO_CHAINS:'tronNile'});
 const svc=makeCryptoService({config,store,clients:{tronNile:tron},prices:makePrices({coins:[],fixed:{}}),log:{log(){},error(){}},now:()=>clock});
 const {wallet}=svc;
 const addr=wallet.player(PLAYER).networks[0].address;
 tron.deposit(addr,30_000_000);await svc.tick();
 wallet.setKyc(HOST,PLAYER,{status:'approved',docNumber:'AB12345',birthDate:'1990-01-01'});
 const w=wallet.requestWithdrawal(PLAYER,{chain:'tronNile',token:'USDT',to:'TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',units:12});
 wallet.approve(HOST,w.id);
 tron.balances.set(tronAddress(HOT_PUB),1_000_000_000n);tron.refuse=true;
 const signed=await signTronWithdrawal({w:wallet.approved()[0],privateKey:HOT_KEY,chain:{...NILE,family:'tron'},api:tron,now:clock});
 const r=await svc.signed(w.id,signed);
 assert.equal(r.status,'signed','the node refused it');
 clock+=5*60e3;await svc.tick();
 assert.equal(wallet.get(w.id).status,'signed','not expired yet: keeps trying');
 clock+=8*60e3;await svc.tick();
 assert.equal(wallet.get(w.id).status,'approved','expired and never seen: back to the signer');
 assert.equal(wallet.get(w.id).txid,null);
 tron.refuse=false;
 const again=await signTronWithdrawal({w:wallet.approved()[0],privateKey:HOT_KEY,chain:{...NILE,family:'tron'},api:tron,now:clock});
 assert.equal((await svc.signed(w.id,again)).status,'sent');
 assert.equal(tron.broadcast.length,1);
});

test('config: BTC/LTC/TRON need their xpub and the hot public key; test prices only on testnets',()=>{
 assert.ok(parseCryptoConfig(ENV).chains.btcTestnet4.hot.startsWith('tb1q'));
 assert.throws(()=>parseCryptoConfig({...ENV,HOT_WALLET_PUBKEY:''}),/HOT_WALLET_PUBKEY/);
 assert.throws(()=>parseCryptoConfig({...ENV,HOT_WALLET_PUBKEY:HOT_KEY}),/HOT_WALLET_PUBKEY/);
 assert.throws(()=>parseCryptoConfig({...ENV,DEPOSIT_XPUB_TRON:''}),/DEPOSIT_XPUB_TRON/);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_TEST_PRICES:'LTC=80'}),/no price for BTC/);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_CHAINS:'bitcoin,tron',CRYPTO_MAINNET:'yes',PROVIDER_MODE:'matchzy',LOCAL_TEST_LOGIN:'',KYC_SALT:'s'.repeat(16),DEPOSIT_XPUB_BTC:depositAccount(MNEMONIC,PRESETS.bitcoin.path).xpub}),/test networks only/);
 // EVM and the others together: the public key must be the EVM hot wallet's
 const evm={CRYPTO_CHAINS:'sepolia,btcTestnet4',DEPOSIT_XPUB:depositAccount(MNEMONIC).xpub};
 assert.ok(parseCryptoConfig({...ENV,...evm,HOT_WALLET_ADDRESS:HOT.address}));
 assert.throws(()=>parseCryptoConfig({...ENV,...evm,HOT_WALLET_ADDRESS:privateKeyToAccount(generatePrivateKey()).address}),/not the key of HOT_WALLET_ADDRESS/);
});

test('prices: the median of agreeing sources; none when they disagree or go stale',async()=>{
 let clock=0,answers={};
 const fetcher=async url=>{const name=Object.keys(answers).find(n=>url.includes(n));const v=answers[name];
  if(v===undefined)throw new Error('down');
  return {ok:true,json:async()=>name==='coinbase'?{data:{amount:String(v)}}:name==='kraken'?{result:{X:{c:[String(v)]}}}:{last:String(v)}};};
 const p=makePrices({coins:['BTC'],fetcher,now:()=>clock,log:{error(){}}});
 answers={coinbase:50000,kraken:50100,bitstamp:49900};await p.refresh(true);
 assert.equal(p.cents('BTC'),5_000_000n);
 answers={coinbase:50000};clock+=61e3;await assert.rejects(p.refresh(),/only 1 source/);
 assert.equal(p.cents('BTC'),5_000_000n,'the last good price, while fresh');
 clock+=200e3;assert.equal(p.cents('BTC'),null,'stale');
 answers={coinbase:50000,kraken:60000};await assert.rejects(p.refresh(true),/disagree/);
 assert.equal(p.cents('BTC'),null);
});
