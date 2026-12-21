// Bitcoin and Litecoin: native SegWit (bech32) deposit addresses, an Esplora
// API (mempool.space / litecoinspace.org or your own electrs) to watch them, and
// the signer's and sweeper's transaction builders.
//
// Deposits are credited by output: (chain, txid, vout) once, after enough blocks.
// Withdrawals spend only the hot wallet's coins; any change goes back to it.
import * as btc from '@scure/btc-signer';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const hex=b=>Buffer.from(b).toString('hex');

export const NETWORKS={
 btc:btc.NETWORK,
 btcTest:btc.TEST_NETWORK,
 ltc:{bech32:'ltc',pubKeyHash:0x30,scriptHash:0x32,wif:0xb0},
 ltcTest:{bech32:'tltc',pubKeyHash:0x6f,scriptHash:0x3a,wif:0xef},
};
const net=chain=>{const n=NETWORKS[chain.net];if(!n)throw new Error(`chains.json: ${chain.key} has unknown net ${chain.net}`);return n;};

export const utxoAddress=(publicKey,chain)=>btc.p2wpkh(publicKey,net(chain)).address;
// Any standard address of this network (P2PKH, P2SH, SegWit, Taproot) -> its output script, or null.
export function outScript(address,chain){
 try{const s=btc.OutScript.encode(btc.Address(net(chain)).decode(String(address)));return s.length?s:null;}catch{return null}
}

export function esplora(base,{fetcher=fetch}={}){
 const url=base.replace(/\/$/,'');
 const call=async(path,body)=>{
  const r=await fetcher(url+path,{method:body?'POST':'GET',headers:body?{'content-type':'text/plain'}:{},body,signal:AbortSignal.timeout(20000)});
  const text=await r.text();
  if(r.status===404)return null;
  if(!r.ok)throw new Error(`${path}: HTTP ${r.status} ${/^\s*</.test(text)?r.statusText:text.slice(0,200)}`);
  try{return JSON.parse(text);}catch{return text.trim();}
 };
 return {get:path=>call(path),post:(path,body)=>call(path,body)};
}

// Vsize of a P2WPKH spend: inputs*68 + outputs*31 + 11, rounded up a little.
const vsizeOf=(inputs,outputs)=>11+68*inputs+31*outputs+2;
const DUST=546n;
export async function feeRate(api,chain){
 const est=await api.get('/fee-estimates').catch(()=>null);
 const r=Math.ceil(Number(est?.['3']??est?.['6']??1));
 return Math.min(Math.max(r,1),chain.maxFeeRate);
}

// ---- server side ----
export function makeUtxoWatcher({key,chain,wallet,status,api,log=console,now=()=>Date.now()}){
 const lastPush=new Map(),hotScript=hex(outScript(chain.hot,chain));
 async function check(){
  const g=await api.get('/block-height/0');
  if(g!==chain.genesis)throw new Error(`API for ${key} is another network (genesis ${String(g).slice(0,16)}…)`);
 }
 async function tip(){const h=Number(await api.get('/blocks/tip/height'));if(!Number.isInteger(h))throw new Error('no tip');status.head=h;status.safe=h-chain.confirmations+1;return h;}
 async function scan(){
  const h=await tip();let credited=0;
  for(const {address} of wallet.watchList(key)){
   let txs=await api.get(`/address/${address}/txs`)||[];
   for(let page=0;page<20;page++){
    for(const tx of txs){
     if(!tx.status?.confirmed||h-tx.status.block_height+1<chain.confirmations)continue;
     tx.vout.forEach((o,i)=>{
      if(o.scriptpubkey_address!==address||!(o.value>0))return;
      if(wallet.creditDeposit({chain:key,txid:tx.txid,logIndex:i,block:tx.status.block_height,to:address,tokenAddress:chain.coin,raw:o.value})!==null)credited++;
     });
    }
    // Esplora pages confirmed history 25 at a time; read on only while the page is all new.
    const confirmed=txs.filter(t=>t.status?.confirmed);
    if(confirmed.length<25||wallet.knownDeposit(key,confirmed.at(-1).txid))break;
    txs=await api.get(`/address/${address}/txs/chain/${confirmed.at(-1).txid}`)||[];
   }
  }
  return credited;
 }
 async function follow(){
  const h=status.head;
  for(const w of wallet.inFlight(key)){
   const s=await api.get(`/tx/${w.txid}/status`);
   if(s?.confirmed){if(h-s.block_height+1>=chain.confirmations)wallet.markDone(w.id,true);else if(w.status==='signed')wallet.markSent(w.id);continue;}
   if(s){if(w.status==='signed')wallet.markSent(w.id);continue;}
   if(now()-(lastPush.get(w.id)??0)>=60e3)await push(w).catch(e=>log.error('[crypto] broadcast',w.id,e.message));
  }
 }
 async function push(w){
  lastPush.set(w.id,now());
  try{await api.post('/tx',w.signed_tx);}
  catch(e){if(!/already in block chain|already known|already-in-mempool|txn-already/i.test(e.message))throw e;}
  wallet.markSent(w.id);
 }
 // The signer's transaction: pays exactly the approved amount to the approved
 // address, spends only hot-wallet coins, returns any change to the hot wallet,
 // and pays no more than maxFeeSats in fees.
 async function verify(w,signedTx){
  if(typeof signedTx!=='string'||!/^[0-9a-f]+$/i.test(signedTx)||signedTx.length>200000)throw fail(400,'bad transaction');
  let tx;try{tx=btc.Transaction.fromRaw(Buffer.from(signedTx,'hex'));}catch{throw fail(400,'bad transaction')}
  const dest=hex(outScript(w.to_address,chain)),amount=BigInt(w.raw);
  let paid=0,outTotal=0n;
  for(let i=0;i<tx.outputsLength;i++){
   const o=tx.getOutput(i),s=hex(o.script);outTotal+=o.amount;
   if(s===dest&&o.amount===amount&&!paid)paid++;
   else if(s!==hotScript)throw fail(400,'The transaction does not match the approved withdrawal');
  }
  if(paid!==1||tx.inputsLength<1)throw fail(400,'The transaction does not match the approved withdrawal');
  let inTotal=0n;
  for(let i=0;i<tx.inputsLength;i++){
   const inp=tx.getInput(i),prev=await api.get(`/tx/${hex(inp.txid)}`);
   const o=prev?.vout?.[inp.index];
   if(!o||o.scriptpubkey!==hotScript)throw fail(400,'The transaction spends coins that are not the hot wallet\'s');
   inTotal+=BigInt(o.value);
  }
  const fee=inTotal-outTotal;
  if(fee<0n||fee>BigInt(chain.maxFeeSats))throw fail(400,`The transaction fee ${fee} is above the limit for ${key}`);
  return {txid:tx.id};
 }
 return {check,scan,follow,push,verify};
}

// ---- signer side ----
export function firstInput(signedHex){const i=btc.Transaction.fromRaw(Buffer.from(signedHex,'hex')).getInput(0);return hex(i.txid)+':'+i.index;}
async function spendable(api,address){
 const list=await api.get(`/address/${address}/utxo`)||[];
 return list.map(u=>({txid:u.txid,index:u.vout,amount:BigInt(u.value)})).sort((a,b)=>a.amount>b.amount?-1:a.amount<b.amount?1:0);
}
export async function signUtxoWithdrawal({w,privateKey,publicKey,chain,api,maxAmount}){
 if(w.token!==chain.coin)throw new Error(`${w.id}: network or token does not match chains.json`);
 const dest=outScript(w.to,chain);if(!dest)throw new Error(`${w.id}: bad address`);
 const amount=BigInt(w.raw),max=BigInt(Math.round(Number(maxAmount)*1e8));
 if(amount<DUST||amount>max)throw new Error(`${w.id}: amount outside dust..SIGNER_MAX_${chain.coin}`);
 const hot=btc.p2wpkh(publicKey,net(chain)),rate=BigInt(await feeRate(api,chain));
 const coins=await spendable(api,hot.address),pick=[];let total=0n,fee=0n;
 for(const c of coins){pick.push(c);total+=c.amount;fee=rate*BigInt(vsizeOf(pick.length,2));if(total>=amount+fee)break;}
 if(total<amount+fee)throw new Error(`${w.id}: hot wallet has ${total} sats spendable, needs ${amount+fee}. Top it up from the cold wallet`);
 if(fee>BigInt(chain.maxFeeSats))throw new Error(`${w.id}: fee ${fee} sats is above maxFeeSats; wait for lower fees`);
 const tx=new btc.Transaction();
 for(const c of pick)tx.addInput({txid:c.txid,index:c.index,witnessUtxo:{script:hot.script,amount:c.amount}});
 tx.addOutput({script:dest,amount});
 const change=total-amount-fee;
 if(change>=DUST)tx.addOutput({script:hot.script,amount:change});
 tx.sign(privateKey);tx.finalize();
 return tx.hex;
}

// ---- sweeper: every deposit coin into the hot wallet, in one transaction ----
// onSwept({amount, decimals, coin, txid, inputs}) after it is broadcast, for the log and the alert
export async function sweepUtxo({chain,api,addresses,keyOf,hotAddress,min,log=console,onSwept=null}){
 const hotScript=outScript(hotAddress,chain);if(!hotScript)throw new Error('bad hot wallet address');
 // keyOf(idx) -> {privateKey, publicKey} of deposit address idx
 const tx=new btc.Transaction(),signers=[];let total=0n,n=0;
 for(const {idx,address} of addresses){
  if(n>=200)break;
  const k=keyOf(idx),p=btc.p2wpkh(k.publicKey,net(chain));
  if(p.address!==address)throw new Error(`address ${idx} does not derive from this seed`);
  for(const c of await spendable(api,address)){
   tx.addInput({txid:c.txid,index:c.index,witnessUtxo:{script:p.script,amount:c.amount}});
   signers.push([k.privateKey,n]);total+=c.amount;n++;
  }
 }
 const fee=BigInt(await feeRate(api,chain))*BigInt(vsizeOf(n,1));
 if(!n||total<BigInt(Math.round(Number(min)*1e8))||total-fee<DUST){log.log(chain.key+': nothing to sweep yet ('+total+' sats)');return 0;}
 tx.addOutput({script:hotScript,amount:total-fee});
 for(const [key,i] of signers)tx.signIdx(key,i);
 tx.finalize();
 const txid=await api.post('/tx',tx.hex);
 log.log('swept',total-fee,'sats from',n,'output(s) ->',hotAddress,txid);
 if(onSwept)await onSwept({amount:total-fee,decimals:8,coin:chain.coin,txid,inputs:n});
 return n;
}

const sats=x=>BigInt(Math.round(Number(x)*1e8));
// ---- cold sweep: the hot wallet's balance above `float` goes to the one cold
// wallet address in the signer's settings. Change, if any, stays in the hot wallet.
// Returns {amount, txid, total} when it sent, or {skipped, total, excess} when the
// excess is below `min` (so fees do not eat small sweeps).
export async function coldSweepUtxo({chain,api,privateKey,publicKey,cold,float,min='0'}){
 const hot=btc.p2wpkh(publicKey,net(chain)),dest=outScript(cold,chain);
 if(!dest)throw new Error(`${chain.key}: the cold wallet ${cold} is not a ${chain.name} address`);
 if(hex(dest)===hex(hot.script))throw new Error(`${chain.key}: the cold wallet is the hot wallet`);
 if(!(Number(float)>=0))throw new Error(`${chain.key}: the hot wallet float must be a number of coins`);
 const coins=await spendable(api,hot.address),total=coins.reduce((a,c)=>a+c.amount,0n),excess=total-sats(float);
 if(excess<=0n||excess<sats(min)||excess<DUST)return {skipped:true,total,excess:excess>0n?excess:0n};
 const rate=BigInt(await feeRate(api,chain)),pick=[];let have=0n,fee=0n;
 for(const c of coins){pick.push(c);have+=c.amount;fee=rate*BigInt(vsizeOf(pick.length,2));if(have>=excess+fee)break;}
 // every coin picked and still short: one output, and the fee comes out of the swept amount
 let amount=excess;
 if(have<excess+fee){fee=rate*BigInt(vsizeOf(pick.length,1));amount=have-fee;}
 if(amount<DUST)return {skipped:true,total,excess};
 if(fee>BigInt(chain.maxFeeSats))throw new Error(`${chain.key}: cold sweep fee ${fee} sats is above maxFeeSats; it waits for lower fees`);
 const tx=new btc.Transaction();
 for(const c of pick)tx.addInput({txid:c.txid,index:c.index,witnessUtxo:{script:hot.script,amount:c.amount}});
 tx.addOutput({script:dest,amount});
 const change=have-amount-fee;
 if(change>=DUST)tx.addOutput({script:hot.script,amount:change});
 tx.sign(privateKey);tx.finalize();
 const txid=await api.post('/tx',tx.hex);
 return {amount,txid:typeof txid==='string'&&/^[0-9a-f]{64}$/.test(txid)?txid:tx.id,total};
}
