// TRON (USDT TRC-20): addresses, transactions, the server-side watcher, the
// signer's and sweeper's transaction builders.
//
// No TRON SDK: a TRON address is the Ethereum address of the same key with a
// 0x41 prefix in base58check, and a transaction is a small protobuf message we
// build and read ourselves, so the signer never signs bytes a node handed it.
// The txid is sha256 of the raw_data bytes; the signature is secp256k1 over
// that txid (65 bytes, v = 27/28).
import {createHash,createECDH,ECDH} from 'node:crypto';
import {base58} from '@scure/base';
import {publicKeyToAddress,sign} from 'viem/accounts';
import {recoverPublicKey} from 'viem';

const sha256=b=>new Uint8Array(createHash('sha256').update(b).digest());
const hex=b=>Buffer.from(b).toString('hex');
const bytes=h=>new Uint8Array(Buffer.from(String(h).replace(/^0x/,''),'hex'));
const fail=(code,message)=>Object.assign(new Error(message),{code});

// ---- addresses ----
export function tronFromHex(h21){
 const b=bytes(h21);
 if(b.length!==21||b[0]!==0x41)throw new Error('bad TRON address bytes');
 return base58.encode(new Uint8Array([...b,...sha256(sha256(b)).slice(0,4)]));
}
// base58 T... -> 21 bytes as hex (41...), or null if it is not a TRON address
export function tronToHex(address){
 try{
  if(typeof address!=='string'||!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address))return null;
  const b=base58.decode(address);
  if(b.length!==25||b[0]!==0x41)return null;
  const body=b.slice(0,21),check=sha256(sha256(body)).slice(0,4);
  return check.every((x,i)=>x===b[21+i])?hex(body):null;
 }catch{return null}
}
export const isTronAddress=a=>tronToHex(a)!==null;
// from a public key (33-byte compressed or 65-byte uncompressed)
export function tronAddress(publicKey){
 const pub=publicKey.length===33?ECDH.convertKey(Buffer.from(publicKey),'secp256k1',undefined,'hex','uncompressed'):hex(publicKey);
 return tronFromHex('41'+publicKeyToAddress('0x'+pub).slice(2).toLowerCase());
}

// ---- protobuf, just what a TRON transaction needs ----
function varint(n){
 let v=BigInt(n);if(v<0n)throw new Error('negative varint');
 const out=[];do{let b=Number(v&0x7fn);v>>=7n;if(v)b|=0x80;out.push(b);}while(v);return out;
}
// fields: [[number, value]] in ascending order; value is bigint/number (varint) or Uint8Array/string (length-delimited).
// Zero and empty values are left out, as protobuf does, so the bytes are the ones the node would make.
function message(fields){
 const out=[];
 for(const [n,v] of fields){
  if(v===undefined||v===null)continue;
  if(typeof v==='bigint'||typeof v==='number'){if(BigInt(v)===0n)continue;out.push(...varint(n<<3),...varint(v));}
  else{const b=typeof v==='string'?new TextEncoder().encode(v):v;if(!b.length)continue;out.push(...varint(n<<3|2),...varint(b.length),...b);}
 }
 return new Uint8Array(out);
}
// -> Map(field -> [values]); varints as bigint, the rest as Uint8Array. Other wire types are refused.
function read(b){
 const f=new Map();let i=0;
 const vi=()=>{let r=0n,s=0n;for(;;){if(i>=b.length)throw new Error('truncated');const x=b[i++];r|=BigInt(x&0x7f)<<s;s+=7n;if(!(x&0x80))return r;if(s>63n)throw new Error('varint too long');}};
 while(i<b.length){
  const key=vi(),n=Number(key>>3n),w=Number(key&7n);let v;
  if(w===0)v=vi();
  else if(w===2){const len=Number(vi());if(i+len>b.length)throw new Error('truncated');v=b.slice(i,i+len);i+=len;}
  else throw new Error('unexpected wire type '+w);
  if(!f.has(n))f.set(n,[]);f.get(n).push(v);
 }
 return f;
}
const one=(f,n)=>{const v=f.get(n);if(v&&v.length!==1)throw new Error('repeated field '+n);return v?.[0];};

const TRANSFER=1,TRIGGER=31;
const TYPE_URL={[TRANSFER]:'type.googleapis.com/protocol.TransferContract',[TRIGGER]:'type.googleapis.com/protocol.TriggerSmartContract'};
const TRANSFER_SELECTOR='a9059cbb';

// raw_data of a transaction with one contract call
function rawTx({type,param,refBlock,now,feeLimit}){
 const num=BigInt(refBlock.number),id=bytes(refBlock.id);
 const refBytes=bytes(num.toString(16).padStart(16,'0').slice(-4));
 return message([[1,refBytes],[4,id.slice(8,16)],[8,BigInt(now+10*60e3)],
  [11,message([[1,type],[2,message([[1,TYPE_URL[type]],[2,param]])]])],[14,BigInt(now)],[18,feeLimit?BigInt(feeLimit):undefined]]);
}
export function trc20TransferData(toHex21,amount){
 return TRANSFER_SELECTOR+bytes(toHex21).slice(1).reduce((s,x)=>s+x.toString(16).padStart(2,'0'),'').padStart(64,'0')+BigInt(amount).toString(16).padStart(64,'0');
}
// USDT transfer from `from` to `to` (both T... addresses). refBlock: a recent block {number, id}.
export function buildTrc20Transfer({from,contract,to,amount,refBlock,feeLimit,now=Date.now()}){
 const param=message([[1,bytes(tronToHex(from))],[2,bytes(tronToHex(contract))],[4,bytes(trc20TransferData(tronToHex(to),amount))]]);
 return rawTx({type:TRIGGER,param,refBlock,now,feeLimit});
}
// plain TRX payment (sun), for the sweeper's fee top-ups
export function buildTrxTransfer({from,to,amount,refBlock,now=Date.now()}){
 return rawTx({type:TRANSFER,param:message([[1,bytes(tronToHex(from))],[2,bytes(tronToHex(to))],[3,BigInt(amount)]]),refBlock,now});
}
export const txidOf=raw=>hex(sha256(raw));
// -> hex of the whole signed Transaction message, ready for /wallet/broadcasthex
export async function signTron(raw,privateKey){
 const s=await sign({hash:'0x'+txidOf(raw),privateKey});
 const sig=new Uint8Array([...bytes(s.r.slice(2).padStart(64,'0')),...bytes(s.s.slice(2).padStart(64,'0')),27+Number(s.yParity)]);
 return hex(message([[1,raw],[2,sig]]));
}

// Reads a signed transaction back: what it does, who signed it, when it expires.
export async function decodeSigned(signedHex){
 const tx=read(bytes(signedHex)),raw=one(tx,1),sigs=tx.get(2)||[];
 if(!(raw instanceof Uint8Array)||sigs.length!==1||sigs[0].length!==65)throw new Error('need exactly one signature');
 const r=read(raw),contracts=r.get(11)||[];
 if(contracts.length!==1)throw new Error('need exactly one contract');
 const c=read(contracts[0]),type=Number(one(c,1)),any=read(one(c,2));
 if(new TextDecoder().decode(one(any,1))!==TYPE_URL[type])throw new Error('unexpected contract type');
 const p=read(one(any,2)),txid=txidOf(raw);
 const recovered=await recoverPublicKey({hash:'0x'+txid,signature:'0x'+hex(sigs[0])});
 const out={txid,type,signer:tronAddress(bytes(recovered.slice(2))),expiration:Number(one(r,8)??0n),feeLimit:one(r,18)??0n,
  owner:tronFromHex(hex(one(p,1)))};
 if(type===TRIGGER){
  const data=hex(one(p,4)??new Uint8Array());
  out.contract=tronFromHex(hex(one(p,2)));out.callValue=one(p,3)??0n;
  if(data.length!==136||!data.startsWith(TRANSFER_SELECTOR)||!/^0{24}$/.test(data.slice(8,32)))throw new Error('not a token transfer');
  out.to=tronFromHex('41'+data.slice(32,72));out.amount=BigInt('0x'+data.slice(72));
 }else if(type===TRANSFER){out.to=tronFromHex(hex(one(p,2)));out.amount=one(p,3)??0n;}
 return out;
}

// ---- TronGrid (or any java-tron HTTP API) ----
export function tronApi(base,{apiKey,fetcher=fetch}={}){
 const headers={'content-type':'application/json',...(apiKey?{'TRON-PRO-API-KEY':apiKey}:{})};
 const call=async(path,body)=>{
  const r=await fetcher(base.replace(/\/$/,'')+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  const text=await r.text();
  if(!r.ok)throw new Error(`${path}: HTTP ${r.status} ${/^\s*</.test(text)?r.statusText:text.slice(0,200)}`);
  return JSON.parse(text||'{}');
 };
 return {get:path=>call(path),post:(path,body)=>call(path,body??{})};
}
const abiString=h=>{try{const b=bytes(h),len=Number(BigInt('0x'+hex(b.slice(32,64))));return new TextDecoder().decode(b.slice(64,64+len));}catch{return ''}};
async function constant(api,contract,selector,param=''){
 const r=await api.post('/wallet/triggerconstantcontract',{owner_address:contract,contract_address:contract,function_selector:selector,parameter:param,visible:true});
 if(!r.constant_result?.[0])throw new Error(`${selector} on ${contract}: ${r.result?.message||'no result'}`);
 return r.constant_result[0];
}
export const tokenBalance=async(api,contract,owner)=>BigInt('0x'+(await constant(api,contract,'balanceOf(address)',tronToHex(owner).slice(2).padStart(64,'0'))||'0'));
export const trxBalance=async(api,address)=>BigInt((await api.post('/wallet/getaccount',{address,visible:true})).balance??0);
export async function nowBlock(api){
 const b=await api.post('/wallet/getnowblock');
 if(!b.blockID||b.block_header?.raw_data?.number===undefined)throw new Error('no block');
 return {number:b.block_header.raw_data.number,id:b.blockID};
}
export async function broadcast(api,signedHex){
 const r=await api.post('/wallet/broadcasthex',{transaction:signedHex});
 if(r.result===true||/DUP_TRANSACTION/i.test(r.code||''))return;
 const msg=r.message&&/^[0-9a-f]+$/i.test(r.message)?Buffer.from(r.message,'hex').toString():r.message;
 throw new Error(`broadcast refused: ${r.code||''} ${msg||''}`.trim());
}

// ---- server side: deposits in, withdrawals out ----
export function makeTronWatcher({key,chain,wallet,status,api,log=console,now=()=>Date.now()}){
 const lastPush=new Map();
 async function check(){
  const g=await api.post('/wallet/getblockbynum',{num:0});
  if(g.blockID!==chain.genesis)throw new Error(`API for ${key} is another network (genesis ${String(g.blockID).slice(0,16)}…)`);
  for(const t of Object.values(chain.tokens)){
   const [symbol,decimals]=await Promise.all([constant(api,t.address,'symbol()').then(abiString),constant(api,t.address,'decimals()').then(h=>Number(BigInt('0x'+h)))]);
   if(decimals!==t.decimals||!symbol.toUpperCase().includes(t.symbol))throw new Error(`${key} ${t.symbol} at ${t.address} reports ${symbol}/${decimals}`);
  }
 }
 // Confirmed (solidified) token transfers to the addresses being watched this round.
 async function scan(){
  const solid=await api.post('/walletsolidity/getnowblock');
  status.head=status.safe=solid.block_header?.raw_data?.number??null;
  let credited=0;
  for(const {address} of wallet.watchList(key)){
   for(const t of Object.values(chain.tokens)){
    const r=await api.get(`/v1/accounts/${address}/transactions/trc20?only_to=true&only_confirmed=true&limit=200&contract_address=${t.address}`);
    if(r.success===false)throw new Error(r.error||'TronGrid error');
    for(const x of r.data||[]){
     if(x.to!==address||x.token_info?.address!==t.address||x.type!=='Transfer')continue;
     // One transfer per transaction to the same address is counted (USDT sends make one).
     if(wallet.creditDeposit({chain:key,txid:x.transaction_id,logIndex:0,block:Math.floor((x.block_timestamp||0)/1000),to:address,tokenAddress:t.address,raw:x.value})!==null)credited++;
    }
   }
  }
  return credited;
 }
 async function follow(){
  for(const w of wallet.inFlight(key)){
   const solid=await api.post('/walletsolidity/gettransactioninfobyid',{value:w.txid});
   if(solid?.id){
    const ok=!solid.receipt?.result||solid.receipt.result==='SUCCESS';
    wallet.markDone(w.id,ok,ok?null:'transaction failed: '+solid.receipt.result);continue;
   }
   const seen=await api.post('/wallet/gettransactioninfobyid',{value:w.txid});
   if(seen?.id){if(w.status==='signed')wallet.markSent(w.id);continue;}
   const tx=await decodeSigned(w.signed_tx);
   // Past its expiration and nowhere on the network: it can never be included, so it is safe to sign again.
   if(now()>tx.expiration+120e3){
    const pending=await api.post('/wallet/gettransactionbyid',{value:w.txid});
    if(!pending?.txID){wallet.unsign(w.id,'expired before it was mined; signed again on the next signer round');continue;}
   }
   if(now()-(lastPush.get(w.id)??0)>=60e3)await push(w).catch(e=>log.error('[crypto] broadcast',w.id,e.message));
  }
 }
 async function push(w){lastPush.set(w.id,now());await broadcast(api,w.signed_tx);wallet.markSent(w.id);}

 // The signer's transaction must do exactly what was approved.
 async function verify(w,signedTx){
  if(typeof signedTx!=='string'||!/^[0-9a-f]+$/i.test(signedTx)||signedTx.length>2000)throw fail(400,'bad transaction');
  let tx;try{tx=await decodeSigned(signedTx);}catch{throw fail(400,'bad transaction')}
  const t=chain.tokens[w.token];
  if(tx.type!==TRIGGER||tx.signer!==chain.hot||tx.owner!==chain.hot||tx.contract!==t.address||tx.callValue!==0n
   ||tx.to!==w.to_address||tx.amount!==BigInt(w.raw)||tx.feeLimit>BigInt(chain.feeLimitSun)||tx.expiration<now())throw fail(400,'The transaction does not match the approved withdrawal');
  return {txid:tx.txid};
 }
 return {check,scan,follow,push,verify};
}

// ---- signer side ----
export async function signTronWithdrawal({w,privateKey,chain,api,maxAmount='500',now=Date.now()}){
 const t=chain.tokens[w.token];
 if(!t||w.tokenAddress!==t.address)throw new Error(`${w.id}: network or token does not match chains.json`);
 if(!isTronAddress(w.to))throw new Error(`${w.id}: bad address`);
 const amount=BigInt(w.raw),from=tronAddress(compressedOf(privateKey));
 if(amount<=0n||amount>BigInt(Math.round(Number(maxAmount)*10**t.decimals)))throw new Error(`${w.id}: amount above SIGNER_MAX_AMOUNT`);
 const have=await tokenBalance(api,t.address,from);
 if(have<amount)throw new Error(`${w.id}: hot wallet has ${have} ${w.token} base units, needs ${amount}. Top it up from the cold wallet`);
 const trx=await trxBalance(api,from);
 if(trx<BigInt(chain.feeLimitSun))throw new Error(`${w.id}: hot wallet has ${Number(trx)/1e6} TRX; keep at least ${chain.feeLimitSun/1e6} TRX for fees`);
 const raw=buildTrc20Transfer({from,contract:t.address,to:w.to,amount,refBlock:await nowBlock(api),feeLimit:chain.feeLimitSun,now});
 return signTron(raw,privateKey);
}

// compressed public key of a private key (0x-hex)
export function compressedOf(privateKey){const e=createECDH('secp256k1');e.setPrivateKey(Buffer.from(String(privateKey).replace(/^0x/,''),'hex'));return new Uint8Array(e.getPublicKey(null,'compressed'));}

// ---- sweeper: USDT from deposit addresses to the hot wallet ----
// A deposit address needs TRX to pay for the transfer; the hot wallet tops it up
// to sweepTrx first. keyOf(idx) -> 0x private key of deposit address idx.
async function waitFor(api,txid,{tries=30,pause=3000}={}){
 for(let i=0;i<tries;i++){const r=await api.post('/wallet/gettransactioninfobyid',{value:txid});if(r?.id)return r;await new Promise(f=>setTimeout(f,pause));}
 throw new Error('not mined in time: '+txid);
}
export async function sweepTron({chain,api,addresses,keyOf,hotKey,hotAddress,min,log=console,pause,onSwept=null}){
 const hot=tronAddress(compressedOf(hotKey));
 if(hot!==hotAddress)throw new Error('server hot wallet does not match the key file');
 let moved=0;
 for(const {idx,address} of addresses){
  const key=keyOf(idx);
  if(tronAddress(compressedOf(key))!==address)throw new Error(`address ${idx} does not derive from this seed`);
  for(const [symbol,t] of Object.entries(chain.tokens)){
   const bal=await tokenBalance(api,t.address,address);
   if(bal<BigInt(Math.round(Number(min)*10**t.decimals)))continue;
   const need=BigInt(chain.sweepTrx)*1_000_000n,have=await trxBalance(api,address);
   if(have<need){
    const raw=buildTrxTransfer({from:hot,to:address,amount:need-have,refBlock:await nowBlock(api)});
    const signed=await signTron(raw,hotKey);await broadcast(api,signed);await waitFor(api,txidOf(raw),{pause});
    log.log('TRX',Number(need-have)/1e6,'->',address,txidOf(raw));
   }
   const raw=buildTrc20Transfer({from:address,contract:t.address,to:hot,amount:bal,refBlock:await nowBlock(api),feeLimit:chain.feeLimitSun});
   const signed=await signTron(raw,key);await broadcast(api,signed);
   const info=await waitFor(api,txidOf(raw),{pause});
   if(info.receipt?.result&&info.receipt.result!=='SUCCESS')throw new Error('sweep failed: '+info.receipt.result+' '+txidOf(raw));
   log.log('swept',Number(bal)/10**t.decimals,symbol,'from',address,'->',hot,txidOf(raw));moved++;
   if(onSwept)await onSwept({amount:bal,decimals:t.decimals,coin:symbol,txid:txidOf(raw),from:address});
  }
 }
 return moved;
}

// ---- cold sweep: the hot wallet's tokens above `float` go to the one cold
// wallet address in the signer's settings. TRX stays, for fees.
// -> [{coin, amount, decimals, txid}] for each token sent; tokens below float + min are left.
export async function coldSweepTron({chain,api,hotKey,cold,float,min='0',pause}){
 if(!isTronAddress(cold))throw new Error(`${chain.key}: the cold wallet ${cold} is not a TRON address`);
 const hot=tronAddress(compressedOf(hotKey));
 if(cold===hot)throw new Error(`${chain.key}: the cold wallet is the hot wallet`);
 if(!(Number(float)>=0))throw new Error(`${chain.key}: the hot wallet float must be a number of tokens`);
 const sent=[];
 for(const [symbol,t] of Object.entries(chain.tokens)){
  if(cold===t.address)throw new Error(`${chain.key}: the cold wallet is the ${symbol} contract`);
  const base=x=>BigInt(Math.round(Number(x)*10**t.decimals));
  const bal=await tokenBalance(api,t.address,hot),excess=bal-base(float);
  if(excess<=0n||excess<base(min))continue;
  const trx=await trxBalance(api,hot);
  if(trx<BigInt(chain.feeLimitSun))throw new Error(`${chain.key}: hot wallet has ${Number(trx)/1e6} TRX; keep at least ${chain.feeLimitSun/1e6} TRX for fees`);
  const raw=buildTrc20Transfer({from:hot,contract:t.address,to:cold,amount:excess,refBlock:await nowBlock(api),feeLimit:chain.feeLimitSun});
  await broadcast(api,await signTron(raw,hotKey));
  const info=await waitFor(api,txidOf(raw),{pause});
  if(info.receipt?.result&&info.receipt.result!=='SUCCESS')throw new Error('cold sweep failed: '+info.receipt.result+' '+txidOf(raw));
  sent.push({coin:symbol,amount:excess,decimals:t.decimals,txid:txidOf(raw)});
 }
 return sent;
}
