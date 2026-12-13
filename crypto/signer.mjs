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
// The same hot key pays on every network: its EVM, Bitcoin, Litecoin and TRON addresses.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodeFunctionData,erc20Abi,getAddress,isAddress,parseUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,chainFor,server,sleep} from './tools.mjs';
import {addressOfKey} from './hd.mjs';
import {signUtxoWithdrawal} from './utxo.mjs';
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

// privateKey (0x hex) is needed for BTC, LTC and TRON; account (viem) for EVM.
export async function runOnce({api,account,privateKey,chains,maxAmount,maxCoin={},log=console,pause=3000}){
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
  const signedTx=family==='utxo'?await signUtxoWithdrawal({w,privateKey:Buffer.from(privateKey.slice(2),'hex'),publicKey:pub,chain,api:chain.api,maxAmount:maxCoin[chain.coin]??(chain.coin==='BTC'?'0.01':'10')})
   :family==='tron'?await signTronWithdrawal({w,privateKey,chain,api:chain.api,maxAmount})
   :await signWithdrawal({w,account,chain,maxAmount});
  const r=await api.post('/api/signer/signed',{id:w.id,signedTx});
  log.log('signed',w.id,'S$'+w.units,w.token,'on',w.chain,'->',w.to,'tx',r.txid,r.status);
  done++;
  // Until the network has it, the next one would reuse the same nonce (EVM) or coins (BTC/LTC): stop and let the server retry.
  if(r.status!=='sent'){log.log('not broadcast yet; stopping this round');break;}
  // let the RPC count the pending nonce
  await sleep(pause);
 }
 return done;
}

if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const keys=readKeyFile(process.env.WALLET_FILE);
 const account=privateKeyToAccount(keys.hotPrivateKey),api=server(),cache={};
 const chains=key=>cache[key]??=chainFor(key);
 const maxAmount=process.env.SIGNER_MAX_AMOUNT||'500',maxCoin={BTC:process.env.SIGNER_MAX_BTC||'0.01',LTC:process.env.SIGNER_MAX_LTC||'10'};
 const quiet=process.argv.includes('--quiet');
 if(!quiet)console.log('signer for hot wallet',account.address);
 do{
  try{const n=await runOnce({api,account,privateKey:keys.hotPrivateKey,chains,maxAmount,maxCoin});if(n||(!quiet&&!process.argv.includes('--watch')))console.log(n,'withdrawal(s) signed');}
  catch(e){console.error('signer:',e.shortMessage||e.message);if(!process.argv.includes('--watch'))process.exitCode=1;}
  if(process.argv.includes('--watch'))await sleep(30000);
 }while(process.argv.includes('--watch'));
}
