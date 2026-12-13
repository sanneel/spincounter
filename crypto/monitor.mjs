// Watches each network: credits deposits once they are deep enough in the chain,
// broadcasts signed withdrawals and follows them to confirmation.
//
// A chain client needs: getChainId, getBlockNumber, getBlock({blockTag}),
// getLogs({address,event,fromBlock,toBlock}), getTransactionReceipt({hash}),
// sendRawTransaction({serializedTransaction}), readContract (start check only).
// viem's public client has all of them; tests pass a fake.
import {createPublicClient,http,parseAbiItem,erc20Abi} from 'viem';
import {makeWallet} from './wallet.mjs';
import {depositAddresses} from './hd.mjs';

export const TRANSFER=parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const REBROADCAST_MS=60e3, LOOKBACK=2000;

export function rpcClient(chain){return createPublicClient({transport:http(chain.rpc,{timeout:15000,retryCount:2})});}

export function makeCryptoService({config,store,clients={},log=console,now=()=>Date.now()}){
 const wallet=makeWallet({store,config,deriveAddress:depositAddresses(config.xpub),now,log});
 const client=key=>clients[key]??=rpcClient(config.chains[key]);
 const status=Object.fromEntries(Object.keys(config.chains).map(k=>[k,{ready:false,error:null,head:null,safe:null,cursor:null}]));
 const lastPush=new Map();
 let timer=null,busy=false;

 // At start: the RPC really is this network, and each token really is what chains.json says.
 async function check(key){
  const c=config.chains[key],rpc=client(key);
  const id=await rpc.getChainId();
  if(id!==c.chainId)throw new Error(`RPC for ${key} is chain ${id}, expected ${c.chainId}`);
  for(const t of Object.values(c.tokens)){
   const [symbol,decimals]=await Promise.all([rpc.readContract({address:t.address,abi:erc20Abi,functionName:'symbol'}),rpc.readContract({address:t.address,abi:erc20Abi,functionName:'decimals'})]);
   if(Number(decimals)!==t.decimals||!String(symbol).toUpperCase().includes(t.symbol.replace(/\.E$/,'')))throw new Error(`${key} ${t.symbol} at ${t.address} reports ${symbol}/${decimals}`);
  }
  status[key].ready=true;status[key].error=null;
 }

 async function safeBlock(key){
  const c=config.chains[key],rpc=client(key);
  const head=await rpc.getBlockNumber();status[key].head=Number(head);
  const safe=c.finality==='finalized'?(await rpc.getBlock({blockTag:'finalized'})).number:head-BigInt(c.confirmations);
  status[key].safe=Number(safe);return safe;
 }

 // Deposits: scan Transfer logs of our tokens up to the safe block, in chunks; the cursor is the last block scanned.
 async function scan(key){
  const c=config.chains[key],rpc=client(key),safe=await safeBlock(key);
  const metaKey='crypto_cursor:'+key;
  let cursor=store.meta(metaKey)!==null?BigInt(store.meta(metaKey)):(c.startBlock!==null?BigInt(c.startBlock)-1n:safe-BigInt(LOOKBACK));
  const tokens=Object.values(c.tokens).map(t=>t.address);
  let credited=0;
  for(let rounds=0;cursor<safe&&rounds<20;rounds++){
   const from=cursor+1n,to=from+BigInt(c.logRange)-1n<safe?from+BigInt(c.logRange)-1n:safe;
   const logs=await rpc.getLogs({address:tokens,event:TRANSFER,fromBlock:from,toBlock:to});
   for(const l of logs){
    if(l.removed||!wallet.owners.has(String(l.args.to).toLowerCase()))continue;
    if(wallet.creditDeposit({chain:key,txid:l.transactionHash,logIndex:Number(l.logIndex),block:l.blockNumber,to:l.args.to,tokenAddress:l.address,raw:l.args.value})!==null)credited++;
   }
   cursor=to;store.setMeta(metaKey,cursor.toString());
  }
  status[key].cursor=Number(cursor);
  return credited;
 }

 // Withdrawals: push signed transactions to the network (again, if they went missing) and settle them when deep enough.
 async function follow(key){
  const rpc=client(key);
  for(const w of wallet.inFlight(key)){
   const receipt=await rpc.getTransactionReceipt({hash:w.txid}).catch(()=>null);
   if(receipt){
    if(receipt.blockNumber<=BigInt(status[key].safe??0))wallet.markDone(w.id,receipt.status==='success',receipt.status==='success'?null:'transaction reverted');
    else if(w.status==='signed')wallet.markSent(w.id);
    continue;
   }
   if(now()-(lastPush.get(w.id)??0)>=REBROADCAST_MS)await push(w).catch(e=>log.error('[crypto] broadcast',w.id,e.shortMessage||e.message));
  }
 }
 async function push(w){
  lastPush.set(w.id,now());
  try{await client(w.chain).sendRawTransaction({serializedTransaction:w.signed_tx});}
  catch(e){
   const msg=String(e.details||e.shortMessage||e.message);
   // the network already has it: not an error
   if(!/already known|known transaction|already imported/i.test(msg))throw e;
  }
  wallet.markSent(w.id);
 }

 async function tick(){
  if(busy)return;busy=true;
  try{
   for(const key of Object.keys(config.chains)){
    try{
     if(!status[key].ready)await check(key);
     await scan(key);await follow(key);status[key].error=null;
    }catch(e){status[key].error=String(e.shortMessage||e.message).slice(0,200);log.error('[crypto]',key,status[key].error);}
   }
  }finally{busy=false;}
 }

 return {wallet,tick,status,
  // after the signer hands in a transaction: store it, then send it now
  async signed(id,signedTx){const r=await wallet.acceptSigned(id,signedTx);await push(wallet.get(id)).catch(e=>log.error('[crypto] broadcast',id,e.shortMessage||e.message));return {...r,status:wallet.get(id).status};},
  start(){if(!timer){timer=setInterval(()=>void tick(),config.pollMs).unref();void tick();}},
  stop(){clearInterval(timer);timer=null;},
 };
}
