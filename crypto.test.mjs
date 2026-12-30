// Crypto payments without a network: a fake EVM chain stands in for the RPC.
// The live testnet check is crypto/testnet-check.mjs (needs funded test wallets).
import test from 'node:test';
import assert from 'node:assert/strict';
import {keccak256,parseTransaction,decodeFunctionData,erc20Abi,encodeFunctionData} from 'viem';
import {mnemonicToAccount,generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {parseCryptoConfig,PRESETS} from './crypto/config.mjs';
import {depositAddresses,depositAccount} from './crypto/hd.mjs';
import {checkMoneyMode} from './crypto/wallet.mjs';
import {runOnce,signWithdrawal} from './crypto/signer.mjs';

// The well-known public test mnemonic: never holds anything.
const MNEMONIC='test test test test test test test test test test test junk';
const XPUB=depositAccount(MNEMONIC).xpub;
const HOT_KEY=generatePrivateKey(),HOT=privateKeyToAccount(HOT_KEY);
const HOST='76561198000000101',PLAYER='76561198000000102',OTHER='76561198000000103';
const USDC=PRESETS.sepolia.tokens.USDC.address;
const TOKEN='x'.repeat(40);

function fakeChain(chainId=11155111){
 const c={head:100n,logs:[],receipts:new Map(),sent:[],nonce:0,
  mine(n=1){c.head+=BigInt(n);},
  transfer(to,value,{token=USDC,log=0}={}){const tx=keccak256(new TextEncoder().encode('tx'+c.logs.length+':'+to+value));c.logs.push({address:token,args:{from:'0x'+'1'.repeat(40),to,value:BigInt(value)},blockNumber:c.head,transactionHash:tx,logIndex:log,removed:false});return tx;},
  getChainId:async()=>chainId,
  getBlockNumber:async()=>c.head,
  getBlock:async()=>({number:c.head-2n}),
  getLogs:async({address,fromBlock,toBlock})=>c.logs.filter(l=>address.map(a=>a.toLowerCase()).includes(l.address.toLowerCase())&&l.blockNumber>=fromBlock&&l.blockNumber<=toBlock),
  getTransactionReceipt:async({hash})=>{const r=c.receipts.get(hash);if(!r)throw new Error('TransactionReceiptNotFoundError');return r;},
  sendRawTransaction:async({serializedTransaction})=>{c.sent.push(serializedTransaction);c.nonce++;return keccak256(serializedTransaction);},
  readContract:async({functionName})=>functionName==='symbol'?'USDC':functionName==='decimals'?6:10n**12n,
  getTransactionCount:async()=>c.nonce,
  estimateGas:async()=>65000n,
  estimateFeesPerGas:async()=>({maxFeePerGas:3n*10n**9n,maxPriorityFeePerGas:10n**9n}),
 };
 return c;
}
const ENV={APP_ORIGIN:'http://127.0.0.1:3000',LOCAL_TEST_LOGIN:'yes',CRYPTO_PAYMENTS:'on',CRYPTO_WITHDRAWALS_ENABLED:'true',CRYPTO_CHAINS:'sepolia',DEPOSIT_XPUB:XPUB,
 HOT_WALLET_ADDRESS:HOT.address,SIGNER_TOKEN:TOKEN,ADMIN_STEAMID:HOST,WITHDRAW_MIN:'10',WITHDRAW_MAX:'500',WITHDRAW_DAILY_MAX:'1000',KYC_THRESHOLD:'0'};

async function setup(t,env={}){
 const chain=fakeChain();
 const app=build({...ENV,...env},{chainClients:{sepolia:chain},cryptoManual:true});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.server.close());
 const base='http://127.0.0.1:'+app.server.address().port;
 const cookies={};
 const login=async id=>{const r=await fetch(base+'/api/test-login',{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json'},body:JSON.stringify({id})});assert.equal(r.status,200);cookies[id]=r.headers.getSetCookie()[0].split(';')[0];};
 const call=async(id,path,body)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:cookies[id]||''},body:body?JSON.stringify(body):undefined});return {status:r.status,body:await r.json()};};
 const signerApi={get:async p=>{const r=await fetch(base+p,{headers:{authorization:'Bearer '+TOKEN}});const b=await r.json();if(!r.ok)throw new Error(b.error);return b;},
  post:async(p,body)=>{const r=await fetch(base+p,{method:'POST',headers:{authorization:'Bearer '+TOKEN,'content-type':'application/json'},body:JSON.stringify(body)});const b=await r.json();if(!r.ok)throw new Error(b.error);return b;}};
 const chainCfg={...PRESETS.sepolia,key:'sepolia',client:chain};
 await login(HOST);await login(PLAYER);await login(OTHER);
 return {app,base,chain,call,signerApi,chainCfg,tick:()=>app.crypto.tick()};
}
const ledgerSum=(app,user)=>app.store.money.db.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM ledger WHERE user=?').get(user).s;

test('deposit addresses come from the xpub alone and match the seed', ()=>{
 const derive=depositAddresses(XPUB);
 for(const i of [0,1,7])assert.equal(derive(i),mnemonicToAccount(MNEMONIC,{addressIndex:i}).address);
 assert.equal(derive(0),'0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
 const xprv='xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
 assert.throws(()=>depositAddresses(xprv),/private key/);
});

test('config refuses unsafe crypto setups', ()=>{
 assert.equal(parseCryptoConfig({}),null);
 assert.ok(parseCryptoConfig(ENV).testnet);
 assert.throws(()=>parseCryptoConfig({...ENV,ADMIN_STEAMID:''}),/ADMIN_STEAMID/);
 assert.throws(()=>parseCryptoConfig({...ENV,DEPOSIT_XPUB:'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi'}),/xpub/);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_CHAINS:'base'}),/CRYPTO_MAINNET=yes/);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_CHAINS:'base',CRYPTO_MAINNET:'yes'}),/PROVIDER_MODE=mock/);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_CHAINS:'sepolia,base',CRYPTO_MAINNET:'yes'}),/mixes/);
 assert.throws(()=>parseCryptoConfig({...ENV,SIGNER_TOKEN:'short'}),/SIGNER_TOKEN/);
});

test('a database with free test points does not silently become a real-money one', ()=>{
 const store=openStore(':memory:');
 store.ledger.ensure('76561198000000109');
 assert.equal(store.ledger.balance('76561198000000109'),1000);
 assert.throws(()=>checkMoneyMode(store,{crypto:true}),/test balance/);
 checkMoneyMode(store,{crypto:true,reset:true});
 assert.equal(store.ledger.balance('76561198000000109'),0);
 assert.throws(()=>checkMoneyMode(store,{crypto:false}),/real-money/);
});

test('every balance change is in the ledger; the house records what it keeps or pays in', ()=>{
 const store=openStore(':memory:',{startBalance:0}),{tx,credit}=store.money;
 for(const u of ['a','b'])tx(()=>credit(u,10,'deposit','x'));
 store.ledger.hold('a','t1',10);store.ledger.hold('b','t1',10);
 store.ledger.settle('t1',[['a',15]]);
 const rows=store.money.db.prepare('SELECT user,amount,kind FROM ledger ORDER BY id').all().map(r=>({...r}));
 assert.deepEqual(rows.at(-1),{user:'#house',amount:5,kind:'house'});
 store.ledger.hold('a','t2',15);store.ledger.hold('b','t2',0);
 store.ledger.settle('t2',[['a',60]]);
 assert.equal(store.money.db.prepare("SELECT amount FROM ledger WHERE user='#house' ORDER BY id DESC").get().amount,-45);
 assert.equal(store.ledger.balance('a'),60);
});

test('testnet flow: deposit is credited once after confirmations, KYC gates withdrawal, host approves, signer signs, server sends and confirms',async t=>{
 const {app,chain,call,signerApi,chainCfg,tick}=await setup(t);
 const w=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(w.balance,0);assert.equal(w.testnet,true);
 assert.equal(w.address,depositAddresses(XPUB)(0),'addresses are handed out in order, on first visit');
 assert.equal((await call(HOST,'/api/wallet')).body.address,depositAddresses(XPUB)(1));

 // 12.345678 USDC arrives; credited only after 3 confirmations
 chain.transfer(w.address,12_345_678n);
 await tick();assert.equal((await call(PLAYER,'/api/wallet')).body.balance,0);
 chain.mine(3);await tick();await tick();
 let me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.balance,12);assert.equal(me.changeCents,34);assert.equal(me.deposits.length,1);
 assert.equal((await call(PLAYER,'/api/state')).body.me.balance,12,'the lobby sees the same balance');
 // another token's transfer and transfers to strangers are ignored
 chain.transfer(w.address,5_000_000n,{token:'0x'+'2'.repeat(40)});chain.transfer('0x'+'3'.repeat(40),9n);chain.mine(5);await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,12);

 const to='0x'+'ab'.repeat(20);
 const ask=units=>call(PLAYER,'/api/withdraw',{chain:'sepolia',token:'USDC',to,units});
 assert.equal((await ask(10)).status,403,'no KYC yet');
 assert.equal((await call(PLAYER,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'01001012345',birthDate:'1995-04-02'})).status,404,'only the host decides KYC, and others are told the page does not exist');
 assert.equal((await call(HOST,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'01001012345',birthDate:new Date(Date.now()-17*365.25*864e5).toISOString().slice(0,10)})).status,403,'under 18');
 assert.equal((await call(HOST,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'01001012345',birthDate:'1995-04-02'})).status,200);
 assert.equal((await call(HOST,'/api/admin/kyc',{user:OTHER,status:'approved',docNumber:'01 001 012345',birthDate:'1990-01-01'})).status,409,'same ID document, second account');

 assert.equal((await ask(9)).status,400,'below the minimum');
 assert.equal((await ask(13)).status,409,'more than the balance');
 assert.equal((await call(PLAYER,'/api/withdraw',{chain:'sepolia',token:'USDC',to:w.address,units:10})).status,400,'not to a SpinCounter address');
 let r=await ask(10);assert.equal(r.status,200);assert.equal(r.body.balance,2);
 const id=r.body.withdrawal.id;
 assert.equal((await ask(10)).status,409,'one at a time');

 // nothing to sign until the host approves; the signer needs its token
 assert.deepEqual((await signerApi.get('/api/signer/withdrawals')).withdrawals,[]);
 assert.equal((await call(PLAYER,'/api/admin/approve',{id})).status,404);
 assert.equal((await call(HOST,'/api/admin/approve',{id})).status,200);

 // a transaction that pays someone else, or comes from another key, is refused
 const [approved]=(await signerApi.get('/api/signer/withdrawals')).withdrawals;
 const wrongKey=await signWithdrawal({w:approved,account:privateKeyToAccount(generatePrivateKey()),chain:chainCfg});
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:wrongKey}),/does not match/);
 const wrongTo=await signWithdrawal({w:{...approved,to:'0x'+'cd'.repeat(20)},account:HOT,chain:chainCfg});
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:wrongTo}),/does not match/);

 assert.equal(await runOnce({api:signerApi,account:HOT,chains:()=>chainCfg,log:{log(){}},pause:0}),1);
 assert.equal(chain.sent.length,1);
 const sent=parseTransaction(chain.sent[0]),call0=decodeFunctionData({abi:erc20Abi,data:sent.data});
 assert.equal(sent.to.toLowerCase(),USDC.toLowerCase());assert.equal(call0.args[0].toLowerCase(),to);assert.equal(call0.args[1],10_000_000n);assert.equal(sent.chainId,11155111);
 me=(await call(PLAYER,'/api/wallet')).body;assert.equal(me.withdrawals[0].status,'sent');
 assert.equal(await runOnce({api:signerApi,account:HOT,chains:()=>chainCfg,log:{log(){}},pause:0}),0,'signed once only');
 await assert.rejects(signerApi.post('/api/signer/signed',{id,signedTx:chain.sent[0]}),/Not an approved/);

 // mined, then deep enough: confirmed
 chain.receipts.set(keccak256(chain.sent[0]),{status:'success',blockNumber:chain.head});
 await tick();assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'sent');
 chain.mine(3);await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.withdrawals[0].status,'confirmed');

 // the host can reject a request: the amount comes back
 chain.transfer(w.address,20_000_000n);chain.mine(3);await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,22);
 r=await ask(15);assert.equal(r.status,200);
 assert.equal((await call(HOST,'/api/admin/reject',{id:r.body.withdrawal.id,note:'test'})).status,200);
 me=(await call(PLAYER,'/api/wallet')).body;assert.equal(me.balance,22);assert.equal(me.withdrawals[0].status,'rejected');
 // the player can cancel before approval
 r=await ask(10);assert.equal((await call(PLAYER,'/api/withdraw/cancel',{id:r.body.withdrawal.id})).status,200);
 assert.equal((await call(PLAYER,'/api/wallet')).body.balance,22);

 // the ledger explains the balance to the unit
 assert.equal(ledgerSum(app,PLAYER),22);
 assert.equal(app.store.ledger.balance(OTHER),0,'no free points in crypto mode');
});

test('withdrawals stay off unless CRYPTO_WITHDRAWALS_ENABLED=true: nothing is asked for, approved or signed, and the host can still give money back',async t=>{
 const TO='0x'+'ab'.repeat(20),{app,call,signerApi}=await setup(t,{CRYPTO_WITHDRAWALS_ENABLED:'',KYC_THRESHOLD:'2000',AUTO_APPROVE_MAX:'25'});
 const {tx,credit,db}=app.store.money;tx(()=>credit(PLAYER,100,'deposit','test'));
 const r=await call(PLAYER,'/api/withdraw',{chain:'sepolia',token:'USDC',to:TO,units:20});
 assert.equal(r.status,403);assert.match(r.body.error,/off/);
 const me=(await call(PLAYER,'/api/wallet')).body;assert.equal(me.balance,100);assert.equal(me.canWithdraw,false);
 // asked for and approved before the flag was turned off
 const add=db.prepare("INSERT INTO withdrawals(id,user,chain,token,to_address,units,raw,status,created) VALUES(?,?,'sepolia','USDC',?,20,'20000000',?,?)");
 add.run('w1',PLAYER,TO,'requested',Date.now());add.run('w2',PLAYER,TO,'approved',Date.now());
 assert.equal((await call(HOST,'/api/admin/approve',{id:'w1'})).status,403);
 assert.deepEqual((await signerApi.get('/api/signer/withdrawals')).withdrawals,[]);
 await assert.rejects(signerApi.post('/api/signer/signed',{id:'w2',signedTx:'0x00'}),/off/);
 assert.equal((await call(HOST,'/api/admin/reject',{id:'w1'})).status,200);
 assert.equal(app.store.ledger.balance(PLAYER),120);
 assert.throws(()=>parseCryptoConfig({...ENV,CRYPTO_WITHDRAWALS_ENABLED:'yes'}),/true or false/);
});

test('KYC threshold: small withdrawals need no KYC, the total above it does, and a flag asks for it at once',async t=>{
 const {chain,call,signerApi,chainCfg,tick}=await setup(t,{KYC_THRESHOLD:'30'});
 const a=(await call(PLAYER,'/api/wallet')).body,b=(await call(OTHER,'/api/wallet')).body;
 assert.equal(a.kyc,'none');assert.equal(a.kycFreeLeft,30);
 chain.transfer(a.address,100_000_000n);chain.transfer(b.address,50_000_000n);chain.mine(3);await tick();
 const ask=(id,units)=>call(id,'/api/withdraw',{chain:'sepolia',token:'USDC',to:'0x'+'ab'.repeat(20),units});

 // S$20 without KYC, approved and paid out
 let r=await ask(PLAYER,20);assert.equal(r.status,200);
 const waiting=(await call(HOST,'/api/admin/wallet')).body.waiting[0];
 assert.equal(waiting.withdrawn,20);assert.equal(waiting.kycNeeded,false);
 assert.equal((await call(HOST,'/api/admin/approve',{id:r.body.withdrawal.id})).status,200);
 await runOnce({api:signerApi,account:HOT,chains:()=>chainCfg,log:{log(){}},pause:0});
 chain.receipts.set(keccak256(chain.sent[0]),{status:'success',blockNumber:chain.head});chain.mine(3);await tick();
 assert.equal((await call(PLAYER,'/api/wallet')).body.kycFreeLeft,10);
 // S$15 more would pass S$30 in total; S$10 is exactly the threshold and is fine
 r=await ask(PLAYER,15);assert.equal(r.status,403);assert.match(r.body.error,/S\$10 more/);
 r=await ask(PLAYER,10);assert.equal(r.status,200);
 assert.equal((await call(HOST,'/api/admin/approve',{id:r.body.withdrawal.id})).status,200);
 assert.equal((await call(PLAYER,'/api/wallet')).body.kycFreeLeft,0);

 // flagged after asking: the host cannot approve, only reject; then KYC lets it through
 r=await ask(OTHER,10);assert.equal(r.status,200);
 assert.equal((await call(HOST,'/api/admin/kyc',{user:OTHER,status:'required',note:'same IP as another account'})).status,200);
 assert.equal((await call(HOST,'/api/admin/approve',{id:r.body.withdrawal.id})).status,409);
 assert.equal((await call(HOST,'/api/admin/reject',{id:r.body.withdrawal.id})).status,200);
 const o=(await call(OTHER,'/api/wallet')).body;assert.equal(o.kyc,'required');assert.equal(o.kycFreeLeft,0);assert.equal(o.balance,50);
 r=await ask(OTHER,10);assert.equal(r.status,403);assert.match(r.body.error,/next withdrawal/);
 assert.equal((await call(HOST,'/api/admin/kyc',{user:OTHER,status:'approved',docNumber:'AB7654321',birthDate:'1999-09-09'})).status,200);
 assert.equal((await call(OTHER,'/api/wallet')).body.kycFreeLeft,null);
 r=await ask(OTHER,40);assert.equal(r.status,200,'verified: the threshold no longer applies');
 assert.equal((await call(HOST,'/api/admin/approve',{id:r.body.withdrawal.id})).status,200);
});

test('a reverted withdrawal is marked failed and not refunded or re-sent automatically',async t=>{
 const {chain,call,signerApi,chainCfg,tick}=await setup(t);
 const {address}=(await call(PLAYER,'/api/wallet')).body;
 chain.transfer(address,50_000_000n);chain.mine(3);await tick();
 await call(HOST,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'AB1234567',birthDate:'2000-01-01'});
 const {body}=await call(PLAYER,'/api/withdraw',{chain:'sepolia',token:'USDC',to:'0x'+'ef'.repeat(20),units:20});
 await call(HOST,'/api/admin/approve',{id:body.withdrawal.id});
 await runOnce({api:signerApi,account:HOT,chains:()=>chainCfg,log:{log(){}},pause:0});
 chain.receipts.set(keccak256(chain.sent[0]),{status:'reverted',blockNumber:chain.head});chain.mine(5);await tick();
 const me=(await call(PLAYER,'/api/wallet')).body;
 assert.equal(me.withdrawals[0].status,'failed');assert.equal(me.balance,30);assert.equal(chain.sent.length,1);
});

test('the signer refuses what chains.json or its own ceiling does not allow',async()=>{
 const chainCfg={...PRESETS.sepolia,key:'sepolia',client:fakeChain()};
 const w={id:'w1',chain:'sepolia',chainId:11155111,token:'USDC',tokenAddress:USDC,to:'0x'+'ab'.repeat(20),raw:'10000000',units:10};
 await assert.rejects(signWithdrawal({w:{...w,tokenAddress:'0x'+'9'.repeat(40)},account:HOT,chain:chainCfg}),/does not match/);
 await assert.rejects(signWithdrawal({w:{...w,chainId:1},account:HOT,chain:chainCfg}),/does not match/);
 await assert.rejects(signWithdrawal({w:{...w,raw:'600000000'},account:HOT,chain:chainCfg}),/SIGNER_MAX_AMOUNT/);
 const signed=await signWithdrawal({w,account:HOT,chain:chainCfg});
 assert.equal(parseTransaction(signed).data,encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[w.to,10_000_000n]}));
});
