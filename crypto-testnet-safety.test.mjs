// Testnets only (Bitcoin testnet4, Litecoin testnet, Tron Nile), no network: fake
// Esplora and TronGrid APIs stand in. Covers deposit detection, the encrypted key
// file, auto-approval of small withdrawals, the signer's 24-hour cap, the payout and
// sweep log with its alerts, and the sweep of the hot wallet above its float to the
// one cold wallet address.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import * as btc from '@scure/btc-signer';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {openStore} from './store.mjs';
import {parseCryptoConfig,PRESETS} from './crypto/config.mjs';
import {depositAccount,chainAddresses,addressOfKey} from './crypto/hd.mjs';
import {makeCryptoService} from './crypto/monitor.mjs';
import {runOnce,signerRound} from './crypto/signer.mjs';
import {coldSweep,sweepChain} from './crypto/sweeper.mjs';
import {checkKeyNetwork} from './crypto/tools.mjs';
import {encryptKeys,decryptKeys,openKeyFile} from './crypto/keyfile.mjs';
import {makeJournal,openRequiredJournal} from './crypto/journal.mjs';
import {makeAlerts} from './crypto/alerts.mjs';
import {outScript} from './crypto/utxo.mjs';
import {compressedOf,tronAddress,decodeSigned} from './crypto/tron.mjs';
import {fakeEsplora,fakeTron} from './crypto-fakes.mjs';

// public test mnemonic and a throwaway hot key: testnet only, never funded
const MNEMONIC='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const HOT_KEY=generatePrivateKey(),HOT_PUB=compressedOf(HOT_KEY);
const HOST='76561198000000101',PLAYER='76561198000000102',OTHER='76561198000000103';
const BTC_T={...PRESETS.btcTestnet4,key:'btcTestnet4',family:'utxo'};
const LTC_T={...PRESETS.ltcTestnet,key:'ltcTestnet',family:'utxo'};
const NILE={...PRESETS.tronNile,key:'tronNile',family:'tron'};
const hex=b=>Buffer.from(b).toString('hex');
const ENV={CRYPTO_PAYMENTS:'on',CRYPTO_WITHDRAWALS_ENABLED:'true',CRYPTO_CHAINS:'btcTestnet4,ltcTestnet,tronNile',
 DEPOSIT_XPUB_BTC_TEST:depositAccount(MNEMONIC,BTC_T.path).xpub,DEPOSIT_XPUB_LTC_TEST:depositAccount(MNEMONIC,LTC_T.path).xpub,
 DEPOSIT_XPUB_TRON:depositAccount(MNEMONIC,NILE.path).xpub,HOT_WALLET_PUBKEY:hex(HOT_PUB),SIGNER_TOKEN:'z'.repeat(40),ADMIN_STEAMID:HOST,
 CRYPTO_TEST_PRICES:'BTC=50000,LTC=80',WITHDRAW_MIN:'10',WITHDRAW_MAX:'500',WITHDRAW_DAILY_MAX:'1000'};
const quiet={log(){},error(){}};
const strangerBtc=()=>btc.p2wpkh(compressedOf(generatePrivateKey()),btc.TEST_NETWORK).address;
const TRON_TO='TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi';

function service(env={}){
 const btcApi=fakeEsplora(BTC_T),ltcApi=fakeEsplora(LTC_T),tron=fakeTron(NILE),hostAlerts=[];
 const store=openStore(':memory:',{startBalance:0}),config=parseCryptoConfig({...ENV,...env});
 const svc=makeCryptoService({config,store,clients:{btcTestnet4:btcApi,ltcTestnet:ltcApi,tronNile:tron},log:quiet,notify:async t=>{hostAlerts.push(t);}});
 const addr=(user,chain)=>svc.wallet.player(user).networks.find(n=>n.key===chain).address;
 return {svc,wallet:svc.wallet,config,store,btcApi,ltcApi,tron,hostAlerts,addr,balance:user=>store.ledger.balance(user)};
}

// ---- deposit detection ----

test('Bitcoin testnet4 deposits: credited once after 2 confirmations, per output, to the right player',async()=>{
 const {svc,btcApi,addr,balance,wallet}=service();
 const a=addr(PLAYER,'btcTestnet4'),b=addr(OTHER,'btcTestnet4');
 assert.match(a,/^tb1q/);assert.equal(a,chainAddresses(ENV.DEPOSIT_XPUB_BTC_TEST,BTC_T)(0));
 btcApi.pay(a,100_000,0);                       // in the mempool only
 btcApi.pay(a,200_000);                         // mined in the tip block: 1 confirmation
 btcApi.pay(strangerBtc(),900_000,btcApi.tip-5);// not ours
 await svc.tick();
 assert.equal(svc.status.btcTestnet4.ready,true);assert.equal(svc.status.btcTestnet4.error,null);
 assert.equal(balance(PLAYER),0,'unconfirmed and 1 of 2 confirmations are not credited');
 btcApi.tip++;await svc.tick();
 assert.equal(balance(PLAYER),100,'0.002 BTC at $50,000');
 await svc.tick();await svc.tick();
 assert.equal(balance(PLAYER),100,'scanned again: not credited twice');
 // one transaction with two outputs to the same address counts both
 const two=btcApi.pay(b,10_000,btcApi.tip-3);
 btcApi.byId.get(two).vout.push({scriptpubkey:hex(outScript(b,BTC_T)),scriptpubkey_address:b,value:30_000});
 await svc.tick();
 assert.equal(balance(OTHER),20,'0.0004 BTC in two outputs');
 assert.equal(balance(PLAYER),100);
 const d=wallet.player(PLAYER).deposits;
 assert.equal(d.length,1);assert.equal(d[0].amount,'0.002');assert.equal(d[0].price,50000);
 assert.match(d[0].explorer,/mempool\.space\/testnet4\/tx\//);
});

test('Litecoin testnet deposits: tltc addresses, LTC price, and an API for another network is refused',async()=>{
 const {svc,ltcApi,addr,balance}=service();
 const a=addr(PLAYER,'ltcTestnet');
 assert.match(a,/^tltc1q/);
 ltcApi.pay(a,50_000_000);
 await svc.tick();assert.equal(balance(PLAYER),0,'1 of 2 confirmations');
 ltcApi.tip++;await svc.tick();
 assert.equal(balance(PLAYER),40,'0.5 LTC at $80');

 // an API that answers with Bitcoin's genesis block is not Litecoin testnet: nothing is credited from it
 const other=service();
 other.ltcApi.genesis=BTC_T.genesis;
 other.ltcApi.pay(other.addr(PLAYER,'ltcTestnet'),50_000_000,other.ltcApi.tip-5);
 await other.svc.tick();
 assert.match(other.svc.status.ltcTestnet.error,/another network/);
 assert.equal(other.balance(PLAYER),0);
 assert.equal(other.svc.status.btcTestnet4.error,null,'the other networks keep working');
});

test('Tron Nile USDT deposits: confirmed transfers once; other events and other addresses ignored',async()=>{
 const {svc,tron,addr,balance}=service();
 const a=addr(PLAYER,'tronNile');
 assert.match(a,/^T/);
 tron.deposit(a,12_340_000);
 tron.deposit(a,7_000_000,{type:'Approval'});   // not a transfer
 tron.deposit(TRON_TO,5_000_000);               // someone else
 await svc.tick();
 assert.equal(balance(PLAYER),12);
 assert.equal(svc.wallet.player(PLAYER).changeCents,34,'cents wait for the next deposit');
 tron.transfers.push({...tron.transfers[0]});    // the API lists the same transfer twice
 await svc.tick();
 assert.equal(balance(PLAYER),12,'the same transaction is credited once');
 tron.deposit(a,660_000);await svc.tick();
 assert.equal(balance(PLAYER),13,'34 + 66 cents make a whole S$');
});

// ---- encrypted key file ----

test('key file: sealed with a passphrase, public parts bound to it, testnet files never sign on a real network',t=>{
 const keys={depositMnemonic:MNEMONIC,hotPrivateKey:HOT_KEY,hotPublicKey:hex(HOT_PUB),xpubs:{},hotAddresses:{},network:'testnet'};
 const fast={kdf:{N:2**14,r:8,p:1}};
 const enc=encryptKeys(keys,'correct horse battery',fast),text=JSON.stringify(enc);
 assert.ok(!text.includes(HOT_KEY.slice(2))&&!text.includes('abandon about'),'no secret in the clear');
 assert.equal(enc.public.hotPublicKey,hex(HOT_PUB),'the public key stays readable');
 assert.equal(decryptKeys(enc,'correct horse battery').hotPrivateKey,HOT_KEY);
 assert.throws(()=>decryptKeys(enc,'wrong horse battery'),/Wrong passphrase/);
 assert.throws(()=>decryptKeys({...enc,public:{...enc.public,hotPublicKey:'02'+'11'.repeat(32)}},'correct horse battery'),/changed/);
 assert.throws(()=>encryptKeys(keys,'short'),/at least 12/);

 const dir=mkdtempSync(join(tmpdir(),'spin-key-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const plain=join(dir,'plain.json'),sealed=join(dir,'sealed.json');
 writeFileSync(plain,JSON.stringify(keys));writeFileSync(sealed,JSON.stringify(enc));
 assert.throws(()=>openKeyFile(plain,{env:{}}),/not encrypted/);
 writeFileSync(join(dir,'pass'),'correct horse battery\n');
 assert.equal(openKeyFile(sealed,{env:{WALLET_PASSPHRASE_FILE:join(dir,'pass')}}).depositMnemonic,MNEMONIC);
 writeFileSync(join(dir,'passphrase'),'correct horse battery');
 assert.equal(openKeyFile(sealed,{env:{CREDENTIALS_DIRECTORY:dir}}).hotPrivateKey,HOT_KEY,'systemd credential');
 assert.throws(()=>openKeyFile(sealed,{env:{WALLET_PASSPHRASE_FILE:join(dir,'gone')}}),/locked/);
 assert.throws(()=>openKeyFile(sealed,{env:{}}),/encrypted/);

 // keygen writes an encrypted file marked testnet
 const made=join(dir,'wallet.json');
 const out=execFileSync(process.execPath,['crypto/keygen.mjs',made],{cwd:fileURLToPath(new URL('.',import.meta.url)),encoding:'utf8',
  env:{...process.env,WALLET_PASSPHRASE:'a long test passphrase',WALLET_PASSPHRASE_FILE:'',CREDENTIALS_DIRECTORY:'',CRYPTO_MAINNET:'',ALLOW_PLAIN_KEY_FILE:''}});
 assert.match(out,/\(encrypted\)/);
 const file=JSON.parse(readFileSync(made,'utf8'));
 assert.equal(file.format,'spincounter-key-v1');assert.equal(file.public.network,'testnet');
 assert.equal(file.depositMnemonic,undefined);assert.equal(file.hotPrivateKey,undefined);
 const opened=openKeyFile(made,{env:{WALLET_PASSPHRASE:'a long test passphrase'}});
 assert.equal(opened.depositMnemonic.split(' ').length,12);
 assert.throws(()=>checkKeyNetwork(opened,{key:'bitcoin',testnet:false}),/real network/);
 assert.doesNotThrow(()=>checkKeyNetwork(opened,{key:'btcTestnet4',testnet:true}));
});

test('a byte-order mark in front of the passphrase is dropped: Windows PowerShell adds one when it pipes to node',t=>{
 const keys={depositMnemonic:MNEMONIC,hotPrivateKey:HOT_KEY,hotPublicKey:hex(HOT_PUB),xpubs:{},hotAddresses:{},network:'testnet'};
 const dir=mkdtempSync(join(tmpdir(),'spin-bom-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const sealed=join(dir,'sealed.json');
 writeFileSync(sealed,JSON.stringify(encryptKeys(keys,'correct horse battery',{kdf:{N:2**14,r:8,p:1}})));
 // from a file saved with a BOM (Notepad) and CRLF
 writeFileSync(join(dir,'pass'),'\uFEFFcorrect horse battery\r\n');
 assert.equal(openKeyFile(sealed,{env:{WALLET_PASSPHRASE_FILE:join(dir,'pass')}}).hotPrivateKey,HOT_KEY);
 // from standard input, as testnet.ps1 sends it: BOM, passphrase, CRLF
 const read=input=>execFileSync(process.execPath,['--input-type=module','-e',"import {readPassphrase} from './crypto/keyfile.mjs';process.stdout.write(JSON.stringify(readPassphrase()))"],
  {cwd:fileURLToPath(new URL('.',import.meta.url)),input,encoding:'utf8',env:{...process.env,WALLET_PASSPHRASE_FILE:'-',CREDENTIALS_DIRECTORY:''}});
 assert.equal(JSON.parse(read('\uFEFFcorrect horse battery\r\n')),'correct horse battery');
 assert.equal(JSON.parse(read('correct horse battery\n')),'correct horse battery');
 // only a leading mark goes: one inside the passphrase stays (and so does every other character)
 assert.equal(JSON.parse(read('ab\uFEFFcd-ქართ\n')),'ab\uFEFFcd-ქართ');
});

// ---- approval, signer cap, payout log and alerts ----

test('small withdrawals are approved automatically, large ones wait for the host; the signer keeps its own 24-hour cap, logs and alerts every payout',async()=>{
 const {svc,wallet,config,tron,addr,balance,hostAlerts}=service({AUTO_APPROVE_MAX:'30',AUTO_APPROVE_DAILY:'50'});
 tron.deposit(addr(PLAYER,'tronNile'),200_000_000);await svc.tick();
 assert.equal(balance(PLAYER),200);
 tron.balances.set(tronAddress(HOT_PUB),1_000_000_000n);
 const api={get:async p=>{assert.equal(p,'/api/signer/withdrawals');return {withdrawals:wallet.approved(),hotWallet:null,hot:{tronNile:config.chains.tronNile.hot}};},
  post:async(p,b)=>{assert.equal(p,'/api/signer/signed');return svc.signed(b.id,b.signedTx);}};
 const journal=makeJournal(null),sent=[];
 const sign=(dailyMax={USD:'60'})=>runOnce({api,account:privateKeyToAccount(HOT_KEY),privateKey:HOT_KEY,chains:()=>({...NILE,api:tron}),log:quiet,pause:0,journal,dailyMax,alert:async x=>{sent.push(x);}});
 const settle=async()=>{for(const s of tron.broadcast){const {txid}=await decodeSigned(s);tron.solid.set(txid,'SUCCESS');}await svc.tick();};
 const ask=units=>wallet.requestWithdrawal(PLAYER,{chain:'tronNile',token:'USDT',to:TRON_TO,units});

 // S$20: approved without the host, paid, logged, alerted
 let w=ask(20);
 assert.equal(wallet.get(w.id).status,'approved');assert.equal(wallet.get(w.id).decided_by,'#auto');
 assert.equal(hostAlerts.length,0,'nothing for the host to do');
 assert.equal(await sign(),1);
 const p=journal.all().find(e=>e.kind==='payout');
 assert.deepEqual({id:p.id,coin:p.coin,token:p.token,amount:p.amount,to:p.to,units:p.units},{id:w.id,coin:'USD',token:'USDT',amount:'18',to:TRON_TO,units:20});
 assert.match(sent[0],/^Payout: 18 USDT on Tron Nile testnet to TVF2\S+ \(S\$20\)\. Sent: https:\/\/nile\.tronscan\.org\/#\/transaction\/[0-9a-f]{64}$/);
 await settle();assert.equal(wallet.get(w.id).status,'confirmed');

 // S$45: over S$30, so it waits for the host, who gets a message
 w=ask(45);
 assert.equal(wallet.get(w.id).status,'requested');
 assert.match(hostAlerts[0],/waiting for your approval: S\$45 in USDT on Tron Nile testnet by 76561198000000102 \(over S\$30\)/);
 assert.equal(await sign(),0,'nothing approved yet');
 wallet.approve(HOST,w.id);
 // 43 USDT more would pass the signer's own cap of 60 a day (18 already): held, one alert, not one a minute
 assert.equal(await sign(),0);assert.equal(await sign(),0);
 assert.equal(wallet.get(w.id).status,'approved');
 assert.equal(sent.filter(x=>/24-hour cap of 60 USD/.test(x)).length,1);
 assert.equal(journal.all().filter(e=>e.kind==='held').length,1);
 assert.equal(tron.broadcast.length,1,'nothing signed past the cap');
 // the cap raised: it goes out
 assert.equal(await sign({USD:'100'}),1);await settle();
 assert.equal(wallet.get(w.id).status,'confirmed');

 // the auto budget is S$50 a day: S$20 used, S$25 fits, then S$10 does not
 w=ask(25);assert.equal(wallet.get(w.id).decided_by,'#auto');
 assert.equal(await sign({USD:'100'}),1);await settle();
 w=ask(10);
 assert.equal(wallet.get(w.id).status,'requested');
 assert.match(hostAlerts.at(-1),/S\$10 .*auto-approve budget for today used/);
 assert.equal(balance(PLAYER),100);
 assert.deepEqual(journal.all().filter(e=>e.kind==='payout').map(e=>e.amount),['18','43','23']);
 assert.equal(sent.filter(x=>x.startsWith('Payout:')).length,3,'an alert for each payout');
});

test('a withdrawal the signer holds at its cap can still be rejected by the host: the player is refunded and it can never be delivered',async()=>{
 const {svc,wallet,config,tron,addr,balance}=service({AUTO_APPROVE_MAX:'25',AUTO_APPROVE_DAILY:'200'});
 tron.deposit(addr(PLAYER,'tronNile'),100_000_000);await svc.tick();
 tron.balances.set(tronAddress(HOT_PUB),1_000_000_000n);
 let signedTx=null;
 const api={get:async()=>({withdrawals:wallet.approved(),hotWallet:null,hot:{tronNile:config.chains.tronNile.hot}}),
  post:async(p,b)=>{signedTx=b.signedTx;return svc.signed(b.id,b.signedTx);}};
 const sign=(USD)=>runOnce({api,account:privateKeyToAccount(HOT_KEY),privateKey:HOT_KEY,chains:()=>({...NILE,api:tron}),log:quiet,pause:0,journal:makeJournal(null),dailyMax:{USD},alert:async()=>{}});
 const w=wallet.requestWithdrawal(PLAYER,{chain:'tronNile',token:'USDT',to:TRON_TO,units:10});
 assert.equal(wallet.get(w.id).status,'approved');
 assert.equal(await sign('5'),0,'held: 8 USDT is over a cap of 5');
 assert.equal(balance(PLAYER),90);
 wallet.reject(HOST,w.id,'held at the signer cap');
 assert.equal(wallet.get(w.id).status,'rejected');assert.equal(balance(PLAYER),100,'refunded');
 assert.equal(wallet.approved().length,0,'the signer no longer sees it');
 assert.equal(await sign('100'),0,'nothing to sign even with room under the cap');
 assert.equal(tron.broadcast.length,0);
 // a signer that signed it just before the reject cannot deliver it afterwards
 const w2=wallet.requestWithdrawal(PLAYER,{chain:'tronNile',token:'USDT',to:TRON_TO,units:10});
 const {signTronWithdrawal}=await import('./crypto/tron.mjs');
 const raw=await signTronWithdrawal({w:wallet.approved()[0],privateKey:HOT_KEY,chain:{...NILE,api:tron},api:tron});
 wallet.reject(HOST,w2.id,'stopped');
 await assert.rejects(svc.signed(w2.id,raw));
 assert.equal(tron.broadcast.length,0,'never broadcast');assert.equal(balance(PLAYER),100);
 // and once signed, a reject is refused (the money may already be on its way)
 const w3=wallet.requestWithdrawal(PLAYER,{chain:'tronNile',token:'USDT',to:TRON_TO,units:10});
 assert.equal(await sign('100'),1);
 assert.throws(()=>wallet.reject(HOST,w3.id,'too late'),/not yet signed/);
});

// ---- sweeps: deposits into the hot wallet, the hot wallet above its float to cold ----

test('BTC testnet4 sweeps: deposits into the hot wallet, then everything above the float to the one cold address; each logged and alerted',async()=>{
 const esplora=fakeEsplora(BTC_T),chain={...BTC_T,api:esplora};
 const hot=addressOfKey(HOT_PUB,BTC_T),dep=chainAddresses(ENV.DEPOSIT_XPUB_BTC_TEST,BTC_T)(0),cold=strangerBtc();
 esplora.pay(dep,300_000,esplora.tip-5);
 esplora.pay(hot,1_000_000,esplora.tip-5);esplora.pay(hot,500_000,esplora.tip-5);
 const keys={depositMnemonic:MNEMONIC,hotPrivateKey:HOT_KEY,network:'testnet'};
 const journal=makeJournal(null),sent=[],alert=async x=>{sent.push(x);};
 const api={get:async p=>{assert.equal(p,'/api/signer/addresses?chain=btcTestnet4');return {addresses:[{idx:0,address:dep}],hotWallet:hot};}};
 const env={COLD_WALLET_BTC_TESTNET4:cold,HOT_FLOAT_BTC_TESTNET4:'0.004',COLD_SWEEP_MIN_BTC_TESTNET4:'0.001'};
 assert.deepEqual(await sweepChain({chain,keys,api,journal,alert,env,log:quiet}),{deposits:1,cold:1});

 const [depTx,coldTx]=esplora.posted,out=tx=>[...Array(tx.outputsLength).keys()].map(i=>tx.getOutput(i));
 assert.equal(hex(out(depTx)[0].script),hex(outScript(hot,BTC_T)),'deposit swept into the hot wallet');
 const [toCold,change]=out(coldTx);
 assert.equal(toCold.amount,1_100_000n,'1,500,000 sats minus the 400,000 float');
 assert.equal(hex(toCold.script),hex(outScript(cold,BTC_T)));
 assert.equal(hex(change.script),hex(outScript(hot,BTC_T)),'the float stays in the hot wallet');
 const fee=1_500_000n-1_100_000n-change.amount;assert.ok(fee>0n&&fee<=BigInt(BTC_T.maxFeeSats));
 assert.deepEqual(journal.all().map(e=>e.kind),['sweep','cold-address','cold-sweep']);
 assert.equal(journal.all()[2].amount,'0.011');
 assert.match(sent[0],/^Deposit sweep: 0\.00299\d* BTC on Bitcoin testnet4 into the hot wallet \(1 deposit outputs\)\. https:\/\/mempool\.space\/testnet4\/tx\//);
 assert.match(sent[1],new RegExp('^Cold wallet for Bitcoin testnet4 set to '+cold));
 assert.match(sent[2],new RegExp('^Cold sweep: 0\\.011 BTC on Bitcoin testnet4 from the hot wallet to '+cold+' \\(the hot wallet keeps 0\\.004\\)'));

 // within float + minimum: nothing sent
 esplora.utxos.set(hot,[{txid:'aa'.repeat(32),vout:0,value:450_000,status:{confirmed:true}}]);
 assert.equal(await coldSweep({chain,keys,env,journal,alert,log:quiet}),0);
 assert.equal(esplora.posted.length,2);
 // the address changed in the settings: on the record and alerted
 const cold2=strangerBtc();
 esplora.utxos.set(hot,[{txid:'bb'.repeat(32),vout:0,value:2_000_000,status:{confirmed:true}}]);
 assert.equal(await coldSweep({chain,keys,env:{...env,COLD_WALLET_BTC_TESTNET4:cold2},journal,alert,log:quiet}),1);
 assert.ok(sent.some(x=>x.includes(`CHANGED from ${cold} to ${cold2}`)&&x.includes('spincounter-signer lock')),'the alert says to lock (stop everything, forget the passphrase), not just stop the timers');
 assert.deepEqual(journal.last('cold-address','btcTestnet4'),{...journal.last('cold-address','btcTestnet4'),from:cold,to:cold2});
 // only one valid outside address of this network
 const sweepTo=(extra,addresses=[])=>coldSweep({chain,keys,env:{...env,...extra},addresses,journal,alert,log:quiet});
 await assert.rejects(sweepTo({COLD_WALLET_BTC_TESTNET4:'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'}),/not a Bitcoin testnet4 address/);
 await assert.rejects(sweepTo({COLD_WALLET_BTC_TESTNET4:hot}),/is the hot wallet/);
 await assert.rejects(sweepTo({},[{idx:0,address:cold}]),/deposit address/);
 await assert.rejects(sweepTo({HOT_FLOAT_BTC_TESTNET4:''}),/HOT_FLOAT_BTC_TESTNET4/);
 assert.equal(await sweepTo({COLD_WALLET_BTC_TESTNET4:''}),0,'no cold wallet set: no cold sweep');
 assert.equal(journal.all().filter(e=>e.kind==='cold-address').length,2,'refused addresses are not recorded');
 // a testnet key file is refused on a real network
 await assert.rejects(sweepChain({chain:{...PRESETS.bitcoin,key:'bitcoin',family:'utxo',api:esplora},keys,api,journal,alert,env,log:quiet}),/real network/);
});

test('Tron Nile cold sweep: USDT above the float to the cold address, TRX left for fees',async()=>{
 const tron=fakeTron(NILE);tron.autoMine=true;
 const chain={...NILE,api:tron},hot=tronAddress(HOT_PUB);
 tron.balances.set(hot,500_000_000n);
 const journal=makeJournal(null),sent=[];
 const keys={hotPrivateKey:HOT_KEY,network:'testnet'},env={COLD_WALLET_TRON_NILE:TRON_TO,HOT_FLOAT_TRON_NILE:'100'};
 assert.equal(await coldSweep({chain,keys,env,journal,alert:async x=>{sent.push(x);},log:quiet,pause:0}),1);
 const tx=await decodeSigned(tron.broadcast[0]);
 assert.deepEqual({to:tx.to,amount:tx.amount,signer:tx.signer,contract:tx.contract},{to:TRON_TO,amount:400_000_000n,signer:hot,contract:NILE.tokens.USDT.address});
 assert.match(sent.at(-1),/^Cold sweep: 400 USDT on Tron Nile testnet from the hot wallet to TVF2\S+ \(the hot wallet keeps 100\)\. https:\/\/nile\.tronscan\.org/);
 await assert.rejects(coldSweep({chain,keys,env:{...env,COLD_WALLET_TRON_NILE:NILE.tokens.USDT.address},journal,log:quiet,pause:0}),/contract/);
});

// ---- log and alert plumbing ----

test('the log is one JSON line per event, the cap counts 24 hours; alerts go to Telegram and a webhook and never throw',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'spin-log-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 let clock=Date.parse('2026-12-14T10:00:00Z');
 const path=join(dir,'log','payouts.jsonl'),j=makeJournal(path,{now:()=>clock});
 j.add('payout',{id:'a',coin:'BTC',raw:'1000'});clock+=3600e3;
 j.add('payout',{id:'b',coin:'BTC',raw:'2000',key:'n1'});j.add('payout',{id:'b',coin:'BTC',raw:'2000',key:'n1'});j.add('payout',{id:'c',coin:'USD',raw:'5'});
 assert.equal(readFileSync(path,'utf8').trim().split('\n').length,4);
 assert.equal(j.paidToday('BTC'),3000n,'two transactions on one key count once: only one can be mined');
 assert.equal(j.paidToday('BTC','n1'),1000n);
 clock+=23.5*3600e3;assert.equal(j.paidToday('BTC'),2000n,'older than 24 hours drops out');

 const calls=[];
 const fetcher=async(url,o)=>{calls.push({url,body:JSON.parse(o.body)});if(url.includes('fail'))throw new Error('down');return {ok:true};};
 const a=makeAlerts({ALERT_TELEGRAM_BOT_TOKEN:'123:abc',ALERT_TELEGRAM_CHAT_ID:'42',ALERT_WEBHOOK_URL:'https://example.test/hook'},{fetcher,log:quiet});
 assert.ok(a.configured);
 await a.send('Payout: 1 USDT');
 assert.equal(calls[0].url,'https://api.telegram.org/bot123:abc/sendMessage');assert.deepEqual(calls[0].body,{chat_id:'42',text:'[SpinCounter] Payout: 1 USDT',disable_web_page_preview:true});
 assert.deepEqual(calls[1],{url:'https://example.test/hook',body:{content:'[SpinCounter] Payout: 1 USDT',text:'[SpinCounter] Payout: 1 USDT'}});
 await makeAlerts({ALERT_WEBHOOK_URL:'https://fail.test/hook'},{fetcher,log:quiet}).send('x');
 assert.throws(()=>makeAlerts({ALERT_WEBHOOK_URL:'http://example.test/hook'}),/https/);
 assert.equal(makeAlerts({}).configured,false);
});

test('a missing payout log stops payouts and sweeps (one alert), and so does one deleted while running',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'spin-req-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'payouts.jsonl'),sent=[],alert=async x=>{sent.push(x);};
 await assert.rejects(openRequiredJournal(path,{alert}),/payout log .* is missing\. Nothing is paid or swept/);
 await assert.rejects(openRequiredJournal(path,{alert}),/missing/);
 assert.equal(sent.length,1,'one alert, not one a minute');
 assert.ok(!existsSync(path),'never made by the signer itself');
 await assert.rejects(openRequiredJournal('',{alert}),/Set SIGNER_LOG/);

 writeFileSync(path,'');           // setup.sh makes it (append-only)
 const j=await openRequiredJournal(path,{alert});
 assert.ok(!existsSync(join(dir,'.log-missing-alerted')),'back: the next loss alerts again');
 j.add('payout',{id:'w1',coin:'USD',raw:'18000000'});
 assert.equal(j.paidToday('USD'),18_000_000n);
 rmSync(path);
 assert.throws(()=>j.paidToday('USD'),/disappeared/,'no fresh count from zero');
 assert.throws(()=>j.add('payout',{id:'w2',coin:'USD',raw:'1'}),/disappeared/);
 assert.ok(!existsSync(path));

 // the signer, opened on a log that is then deleted, holds the withdrawal instead of paying it
 writeFileSync(path,'');
 const jr=await openRequiredJournal(path,{alert});rmSync(path);
 let signed=0;
 await assert.rejects(runOnce({api:{get:async()=>({withdrawals:[{id:'w3',chain:'tronNile',family:'tron',token:'USDT',tokenAddress:NILE.tokens.USDT.address,to:TRON_TO,raw:'1000000',units:3}],hot:{tronNile:tronAddress(HOT_PUB)}})},
  account:privateKeyToAccount(HOT_KEY),privateKey:HOT_KEY,chains:()=>({...NILE,api:{post:async()=>{signed++;return {};}}}),log:quiet,journal:jr,dailyMax:{USD:'100'}}),/disappeared/);
 assert.equal(signed,0);
});

test('a signer left running (--watch) whose log is deleted stops paying and alerts once, even with nothing to sign',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'spin-watch-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'payouts.jsonl'),sent=[],alert=async x=>{sent.push(x);};
 let asked=0;
 const round=()=>signerRound({logPath:path,alert,api:{get:async()=>{asked++;return {withdrawals:[],hot:{}};}},
  account:privateKeyToAccount(HOT_KEY),privateKey:HOT_KEY,chains:()=>NILE,log:quiet,dailyMax:{USD:'100'}});
 writeFileSync(path,'');
 assert.equal(await round(),0);assert.equal(asked,1);assert.equal(sent.length,0);
 rmSync(path);                     // deleted while the signer keeps running
 await assert.rejects(round(),/missing/);
 await assert.rejects(round(),/missing/);
 assert.equal(asked,1,'the website is not even asked for withdrawals');
 assert.equal(sent.length,1,'one alert, not one every 30 seconds');
 assert.match(sent[0],/payout log .* is missing/);
 writeFileSync(path,'');           // put back: rounds go on, and a later loss alerts again
 assert.equal(await round(),0);assert.equal(asked,2);
 rmSync(path);await assert.rejects(round(),/missing/);assert.equal(sent.length,2);
});
