// Moves coins from players' deposit addresses to the hot wallet. Needs the
// deposit seed (WALLET_FILE), so it runs with the signer, never in the web server.
// Balances in the game are not touched: they were credited when the deposit
// confirmed.
//  - EVM: a deposit address needs a little native coin (ETH) for gas; the hot wallet sends it first.
//  - BTC/LTC: every deposit output goes to the hot wallet in one transaction, once they add up to sweepMin.
//  - TRON: a deposit address needs TRX for the transfer; the hot wallet tops it up to sweepTrx first.
//
//   WALLET_FILE=... SPINCOUNTER_URL=... SIGNER_TOKEN=... CRYPTO_CHAINS=sepolia node crypto/sweeper.mjs
//
// SWEEP_MIN (stablecoin amount on EVM, default 20): smaller balances wait, so gas does not eat them.
// BTC/LTC/TRON use sweepMin from chains.json (SWEEP_MIN_<KEY> overrides, e.g. SWEEP_MIN_BITCOIN=0.005).
//
// Cold sweep (BTC/LTC/TRON): after the deposits, everything in the hot wallet above
// HOT_FLOAT_<KEY> goes to COLD_WALLET_<KEY>, the one cold wallet address for that
// network. Both come from the signer's own settings, never from the website.
// COLD_SWEEP_MIN_<KEY> (default sweepMin) skips sweeps too small to be worth the fee.
// e.g. COLD_WALLET_BTC_TESTNET4=tb1q... HOT_FLOAT_BTC_TESTNET4=0.005
// A changed cold address is logged and alerted the first time it is used.
// Every sweep is written to SIGNER_LOG and sent as an alert.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodeFunctionData,erc20Abi,getAddress,parseUnits,formatUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,checkKeyNetwork,chainFor,server} from './tools.mjs';
import {makeJournal} from './journal.mjs';
import {makeAlerts} from './alerts.mjs';
import {txLink} from './signer.mjs';
import {depositAccount,addressOfKey} from './hd.mjs';
import {envName} from './config.mjs';
import {sweepUtxo,coldSweepUtxo,outScript} from './utxo.mjs';
import {sweepTron,coldSweepTron,compressedOf,isTronAddress} from './tron.mjs';

async function send(chain,account,tx){
 const rpc=chain.client;
 const nonce=await rpc.getTransactionCount({address:account.address,blockTag:'pending'});
 const fees=await rpc.estimateFeesPerGas();
 const signed=await account.signTransaction({type:'eip1559',chainId:chain.chainId,nonce,maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas,value:0n,...tx});
 const hash=await rpc.sendRawTransaction({serializedTransaction:signed});
 const receipt=await rpc.waitForTransactionReceipt({hash,timeout:180000});
 if(receipt.status!=='success')throw new Error('reverted: '+hash);
 return hash;
}

export async function sweep({chain,keys,addresses,hotWallet,min='20',log=console}){
 const hot=privateKeyToAccount(keys.hotPrivateKey),deposit=depositAccount(keys.depositMnemonic);
 if(getAddress(hotWallet)!==hot.address)throw new Error('server hot wallet does not match the key file');
 if(deposit.xpub!==keys.depositXpub)throw new Error('key file: mnemonic and xpub do not match');
 const rpc=chain.client;let moved=0;
 for(const {idx,address} of addresses){
  const from=privateKeyToAccount(deposit.key(idx));
  if(from.address!==getAddress(address))throw new Error(`address ${idx} does not derive from this seed`);
  for(const [symbol,t] of Object.entries(chain.tokens)){
   const bal=await rpc.readContract({address:t.address,abi:erc20Abi,functionName:'balanceOf',args:[from.address]});
   if(bal<parseUnits(String(min),t.decimals))continue;
   const data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[hot.address,bal]});
   const gas=(await rpc.estimateGas({account:from.address,to:t.address,data}))*12n/10n;
   const need=gas*(await rpc.estimateFeesPerGas()).maxFeePerGas*2n, eth=await rpc.getBalance({address:from.address});
   // gas from the estimate, not a fixed 21000: a transfer to a fresh account can cost more on newer forks
   if(eth<need){const value=need-eth,h=await send(chain,hot,{to:from.address,value,gas:(await rpc.estimateGas({account:hot.address,to:from.address,value}))*12n/10n});log.log('gas',formatUnits(need-eth,18),'->',from.address,h);}
   const h=await send(chain,from,{to:t.address,data,gas});
   log.log('swept',formatUnits(bal,t.decimals),symbol,'from',from.address,'->',hot.address,h);moved++;
  }
 }
 return moved;
}

// The hot wallet's balance above the float, to the cold wallet. -> number of transactions sent.
export async function coldSweep({chain,keys,env=process.env,addresses=[],journal,alert=async()=>{},log=console,pause}){
 const k=envName(chain.key),cold=String(env['COLD_WALLET_'+k]||'').trim(),float=env['HOT_FLOAT_'+k];
 if(!cold)return 0;
 if(chain.family==='evm')throw new Error(chain.key+': cold sweep is for BTC, LTC and TRON');
 if(float===undefined||float===''||!(Number(float)>=0))throw new Error(`${chain.key}: set HOT_FLOAT_${k}, the amount the hot wallet keeps (COLD_WALLET_${k} is set)`);
 if(addresses.some(a=>a.address===cold))throw new Error(`${chain.key}: the cold wallet ${cold} is a player's deposit address`);
 const min=env['COLD_SWEEP_MIN_'+k]||chain.sweepMin||'0',name=chain.name||chain.key;
 // checked before anything is recorded: the one allowed destination must be a valid, outside address of this network
 const hot=addressOfKey(compressedOf(keys.hotPrivateKey),chain),script=a=>Buffer.from(outScript(a,chain)??[]).toString('hex');
 if(chain.family==='utxo'?!script(cold):!isTronAddress(cold))throw new Error(`${chain.key}: the cold wallet ${cold} is not a ${name} address`);
 if(chain.family==='utxo'?script(cold)===script(hot):cold===hot)throw new Error(`${chain.key}: the cold wallet is the hot wallet`);
 // a different cold address than last time: on the record, and you hear about it
 const prev=journal.last('cold-address',chain.key);
 if(prev?.to!==cold){
  journal.add('cold-address',{chain:chain.key,from:prev?.to??null,to:cold});
  await alert(prev?`Cold wallet for ${name} CHANGED from ${prev.to} to ${cold}. If you did not change it, stop the signer now: spincounter-signer stop`:`Cold wallet for ${name} set to ${cold}`);
 }
 const sent=[];
 if(chain.family==='utxo'){
  const r=await coldSweepUtxo({chain,api:chain.api,privateKey:Buffer.from(keys.hotPrivateKey.slice(2),'hex'),publicKey:compressedOf(keys.hotPrivateKey),cold,float,min});
  if(r.skipped)log.log(chain.key+': hot wallet within float + '+min+' (excess '+formatUnits(r.excess,8)+' '+chain.coin+')');
  else sent.push({coin:chain.coin,amount:r.amount,decimals:8,txid:r.txid});
 }else sent.push(...await coldSweepTron({chain,api:chain.api,hotKey:keys.hotPrivateKey,cold,float,min,pause}));
 for(const x of sent){
  const amount=formatUnits(x.amount,x.decimals);
  journal.add('cold-sweep',{chain:chain.key,coin:x.coin,amount,raw:x.amount.toString(),to:cold,txid:x.txid,float:String(float)});
  log.log('cold sweep',amount,x.coin,'->',cold,x.txid);
  await alert(`Cold sweep: ${amount} ${x.coin} on ${name} from the hot wallet to ${cold} (the hot wallet keeps ${float}). ${txLink(chain,x.txid)}`);
 }
 return sent.length;
}

// One network: deposits into the hot wallet, then the hot wallet above the float to the cold wallet.
// api: the website (signer token). Every sweep goes to the journal and to alert().
export async function sweepChain({chain,keys,api,journal,alert=async()=>{},env=process.env,log=console,pause}){
 const key=chain.key,name=chain.name||key;
 checkKeyNetwork(keys,chain);
 const {addresses,hotWallet}=await api.get('/api/signer/addresses?chain='+encodeURIComponent(key));
 const onSwept=async x=>{
  const amount=formatUnits(x.amount,x.decimals);
  journal.add('sweep',{chain:key,coin:x.coin,amount,raw:x.amount.toString(),to:hotWallet,txid:x.txid,inputs:x.inputs??null,from:x.from??null});
  await alert(`Deposit sweep: ${amount} ${x.coin} on ${name} into the hot wallet${x.inputs?' ('+x.inputs+' deposit outputs)':''}. ${txLink(chain,x.txid)}`);
 };
 let deposits;
 if(chain.family==='evm')return {deposits:await sweep({chain,keys,addresses,hotWallet,min:env.SWEEP_MIN||'20',log}),cold:0};
 const account=depositAccount(keys.depositMnemonic,chain.path),min=env['SWEEP_MIN_'+envName(key)]||chain.sweepMin;
 if(keys.xpubs?.[chain.xpubEnv]&&keys.xpubs[chain.xpubEnv]!==account.xpub)throw new Error('key file: mnemonic and '+chain.xpubEnv+' do not match');
 if(addressOfKey(compressedOf(keys.hotPrivateKey),chain)!==hotWallet)throw new Error(key+': server hot wallet does not match the key file');
 if(chain.family==='utxo')deposits=await sweepUtxo({chain,api:chain.api,addresses,keyOf:i=>account.node(i),hotAddress:hotWallet,min,log,onSwept});
 else deposits=await sweepTron({chain,api:chain.api,addresses,keyOf:i=>'0x'+Buffer.from(account.node(i).privateKey).toString('hex'),hotKey:keys.hotPrivateKey,hotAddress:hotWallet,min,log,pause,onSwept});
 return {deposits,cold:await coldSweep({chain,keys,env,addresses,journal,alert,log,pause})};
}

if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const keys=readKeyFile(process.env.WALLET_FILE),api=server();
 if(!process.env.SIGNER_LOG)throw new Error('Set SIGNER_LOG to the payout and sweep log file');
 const journal=makeJournal(process.env.SIGNER_LOG),alerts=makeAlerts(process.env);
 for(const key of String(process.env.CRYPTO_CHAINS||'').split(/[ ,]+/).filter(Boolean)){
  try{
   const r=await sweepChain({chain:chainFor(key),keys,api,journal,alert:alerts.send});
   console.log(key+':',r.deposits,'deposit sweep(s),',r.cold,'cold sweep(s)');
  }catch(e){
   process.exitCode=1;
   console.error(key+':',e.shortMessage||e.message);
   await alerts.send(`Sweep on ${key} failed: ${e.shortMessage||e.message}`);
  }
 }
}
