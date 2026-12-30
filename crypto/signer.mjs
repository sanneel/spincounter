// The only program with the hot wallet key. Run it where the key lives (the
// operator's machine or a separate worker), never inside the web server.
//
// It asks the server for withdrawals the host has APPROVED, checks each against
// chains.json and its own ceiling, signs the token transfer and hands the signed
// transaction back. It does not broadcast: the server checks the transaction
// matches the approval, stores it, and sends it, so one approval can never
// become two payments.
//
//   WALLET_FILE=...\wallet.json SPINCOUNTER_URL=https://... SIGNER_TOKEN=... node crypto/signer.mjs [--watch] [--quiet]
//
// --quiet: say nothing when there is nothing to sign (for a timer that runs it every minute).
//
// SIGNER_MAX_AMOUNT (stablecoin amount, default 500), SIGNER_MAX_BTC (default 0.01),
// SIGNER_MAX_LTC (default 10): the signer refuses anything above them, whatever the server says.
// SIGNER_DAILY_MAX_USD (stablecoins, default 1000), SIGNER_DAILY_MAX_BTC (default 0.02),
// SIGNER_DAILY_MAX_LTC (default 20): the most it signs in any 24 hours, counted from its
// own log (SIGNER_LOG, journal.mjs). A withdrawal over the cap waits, and you get an alert.
// Every payout is written to SIGNER_LOG and sent as an alert (alerts.mjs).
// The same hot key pays on every network: its EVM, Bitcoin, Litecoin and TRON addresses.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodeFunctionData,erc20Abi,getAddress,isAddress,parseTransaction,parseUnits,formatUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,checkKeyNetwork,chainFor,server,sleep} from './tools.mjs';
import {makeJournal,openRequiredJournal} from './journal.mjs';
import {makeAlerts} from './alerts.mjs';
import {addressOfKey} from './hd.mjs';
import {signUtxoWithdrawal,firstInput} from './utxo.mjs';
import {signTronWithdrawal,compressedOf} from './tron.mjs';

// One withdrawal -> signed transaction. Throws if anything does not add up.
export async function signWithdrawal({w,account,chain,maxAmount='500'}){
 const token=Object.entries(chain.tokens).find(([s])=>s===w.token)?.[1];
 if(!token)throw new Error(`${w.id}: ${w.token} is not a token of ${chain.key}`);
 if(w.chainId!==chain.chainId||getAddress(w.tokenAddress)!==getAddress(token.address))throw new Error(`${w.id}: network or token does not match chains.json`);
 if(!isAddress(w.to))throw new Error(`${w.id}: bad address`);
 const amount=BigInt(w.raw);
 if(amount<=0n||amount>parseUnits(String(maxAmount),token.decimals))throw new Error(`${w.id}: amount above SIGNER_MAX_AMOUNT`);
 const rpc=chain.client;
 const have=await rpc.readContract({address:token.address,abi:erc20Abi,functionName:'balanceOf',args:[account.address]});
 if(have<amount)throw new Error(`${w.id}: hot wallet has ${have} ${w.token} base units, needs ${amount}. Top it up from the cold wallet`);
 const data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[getAddress(w.to),amount]});
 const nonce=await rpc.getTransactionCount({address:account.address,blockTag:'pending'});
 const gas=await rpc.estimateGas({account:account.address,to:token.address,data});
 const fees=await rpc.estimateFeesPerGas();
 return account.signTransaction({type:'eip1559',chainId:chain.chainId,to:getAddress(token.address),data,value:0n,nonce,gas:gas*12n/10n,
  maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
}

// What a withdrawal counts against: BTC, LTC, or USD for stablecoins; with its decimals.
function capOf(w,chain){
 if(chain.family==='utxo')return {group:chain.coin,decimals:8};
 return {group:'USD',decimals:chain.tokens[w.token]?.decimals??6};
}
// What the signed transaction uses up: a nonce (EVM) or a coin (BTC/LTC). TRON has neither, so each signature counts.
function spendKey(family,chain,signedTx){
 if(family==='evm')return chain+':nonce:'+(parseTransaction(signedTx).nonce??0);
 if(family==='utxo')return chain+':'+firstInput(signedTx);
 return null;
}
export const txLink=(chain,txid)=>chain.explorer?chain.explorer+(chain.txPath||'/tx/')+txid:txid;

// privateKey (0x hex) is needed for BTC, LTC and TRON; account (viem) for EVM.
// journal + dailyMax ({USD,BTC,LTC} in whole coins): the 24-hour cap; alert(text): a message to the operator.
export async function runOnce({api,account,privateKey,chains,maxAmount,maxCoin={},log=console,pause=3000,journal=makeJournal(),dailyMax={},alert=async()=>{}}){
 const {withdrawals,hotWallet,hot={}}=await api.get('/api/signer/withdrawals');
 if(hotWallet&&getAddress(hotWallet)!==account.address)throw new Error(`server's HOT_WALLET_ADDRESS ${hotWallet} is not this key's address ${account.address}`);
 const pub=privateKey?compressedOf(privateKey):null;
 let done=0;
 for(const w of withdrawals){
  const chain=chains(w.chain),family=chain.family||'evm';
  if(family!=='evm'){
   if(!pub)throw new Error(`${w.id}: the signer needs the hot private key for ${w.chain}`);
   if(addressOfKey(pub,chain)!==hot[w.chain])throw new Error(`server's hot wallet on ${w.chain} ${hot[w.chain]} is not this key's address ${addressOfKey(pub,chain)}`);
  }
  const cap=capOf(w,chain),raw=BigInt(w.raw);
  const limit=dailyMax[cap.group]!=null?parseUnits(String(dailyMax[cap.group]),cap.decimals):null;
  const hold=async(reason,text)=>{
   if(!journal.heldRecently(w.id,reason)){
    journal.add('held',{id:w.id,chain:w.chain,reason,raw:w.raw,units:w.units});
    await alert(`Withdrawal ${w.id} (S$${w.units}, ${formatUnits(raw,cap.decimals)} ${w.token} on ${chain.name||w.chain}) ${text}`);
   }
   log.log('held',w.id,reason);
  };
  const holdAtCap=()=>hold('daily cap',`is waiting: it would pass the signer's 24-hour cap of ${dailyMax[cap.group]} ${cap.group}. It goes out when the cap allows, or raise SIGNER_DAILY_MAX_${cap.group}.`);
  const before=journal.payoutOf(w.id);
  if(before&&['chain','token','raw','to'].some(k=>before[k]!==w[k])){
   await hold('changed',`is refused: the same withdrawal was already signed for ${before.amount} ${before.token} to ${before.to}, and the website now says ${w.to}. The website may be broken into: run spincounter-signer lock and check it.`);
   continue;
  }
  if(limit!==null&&journal.paidToday(cap.group,before?.key)+raw>limit){await holdAtCap();continue;}
  const signedTx=family==='utxo'?await signUtxoWithdrawal({w,privateKey:Buffer.from(privateKey.slice(2),'hex'),publicKey:pub,chain,api:chain.api,maxAmount:maxCoin[chain.coin]??(chain.coin==='BTC'?'0.01':'10')})
   :family==='tron'?await signTronWithdrawal({w,privateKey,chain,api:chain.api,maxAmount})
   :await signWithdrawal({w,account,chain,maxAmount});
  const key=spendKey(family,w.chain,signedTx);
  if(limit!==null&&journal.paidToday(cap.group,key)+raw>limit){await holdAtCap();continue;}
  // written before the website sees it, so the cap counts it even if the answer is lost
  const amount=formatUnits(raw,cap.decimals);
  journal.add('payout',{id:w.id,chain:w.chain,coin:cap.group,token:w.token,raw:w.raw,amount,to:w.to,units:w.units,...(key?{key}:{})});
  const r=await api.post('/api/signer/signed',{id:w.id,signedTx});
  journal.add('payout-sent',{id:w.id,chain:w.chain,txid:r.txid,status:r.status});
  await alert(`Payout: ${amount} ${w.token} on ${chain.name||w.chain} to ${w.to} (S$${w.units}). ${r.status==='sent'?'Sent':'Signed, not broadcast yet'}: ${txLink(chain,r.txid)}`);
  log.log('signed',w.id,'S$'+w.units,w.token,'on',w.chain,'->',w.to,'tx',r.txid,r.status);
  done++;
  // Until the network has it, the next one would reuse the same nonce (EVM) or coins (BTC/LTC): stop and let the server retry.
  if(r.status!=='sent'){log.log('not broadcast yet; stopping this round');break;}
  // let the RPC count the pending nonce
  await sleep(pause);
 }
 return done;
}

// One round of the signer: the payout log is looked for every round, not only at start, so a log
// that disappears while the signer runs (--watch) stops payouts AND sends its one alert.
export async function signerRound({logPath,alert=async()=>{},now,...rest}){
 const journal=await openRequiredJournal(logPath,{alert,now});
 return runOnce({...rest,journal,alert});
}

if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const keys=readKeyFile(process.env.WALLET_FILE);
 const account=privateKeyToAccount(keys.hotPrivateKey),api=server(),cache={};
 const chains=key=>{if(!cache[key]){const c=chainFor(key);checkKeyNetwork(keys,c);cache[key]=c;}return cache[key];};
 const alerts=makeAlerts(process.env),logPath=process.env.SIGNER_LOG;
 // checked at start too: a missing log stops the signer before it waits for anything
 await openRequiredJournal(logPath,{alert:alerts.send});
 const dailyMax={USD:process.env.SIGNER_DAILY_MAX_USD||'1000',BTC:process.env.SIGNER_DAILY_MAX_BTC||'0.02',LTC:process.env.SIGNER_DAILY_MAX_LTC||'20'};
 const maxAmount=process.env.SIGNER_MAX_AMOUNT||'500',maxCoin={BTC:process.env.SIGNER_MAX_BTC||'0.01',LTC:process.env.SIGNER_MAX_LTC||'10'};
 const quiet=process.argv.includes('--quiet');
 if(!quiet)console.log('signer for hot wallet',account.address);
 do{
  if(!alerts.configured&&!quiet)console.log('No alert channel set (ALERT_TELEGRAM_BOT_TOKEN/ALERT_TELEGRAM_CHAT_ID or ALERT_WEBHOOK_URL): payouts are only logged');
  try{const n=await signerRound({logPath,api,account,privateKey:keys.hotPrivateKey,chains,maxAmount,maxCoin,dailyMax,alert:alerts.send});if(n||(!quiet&&!process.argv.includes('--watch')))console.log(n,'withdrawal(s) signed');}
  catch(e){console.error('signer:',e.shortMessage||e.message);if(!process.argv.includes('--watch'))process.exitCode=1;}
  if(process.argv.includes('--watch'))await sleep(30000);
 }while(process.argv.includes('--watch'));
}
