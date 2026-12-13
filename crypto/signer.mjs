// The only program with the hot wallet key. Run it where the key lives (the
// operator's machine or a separate worker), never inside the web server.
//
// It asks the server for withdrawals the host has APPROVED, checks each against
// chains.json and its own ceiling, signs the token transfer and hands the signed
// transaction back. It does not broadcast: the server checks the transaction
// matches the approval, stores it, and sends it, so one approval can never
// become two payments.
//
//   WALLET_FILE=...\wallet.json SPINCOUNTER_URL=https://... SIGNER_TOKEN=... node crypto/signer.mjs [--watch]
//
// SIGNER_MAX_AMOUNT (token amount, default 500): the signer refuses anything above it, whatever the server says.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodeFunctionData,erc20Abi,getAddress,isAddress,parseUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,chainFor,server,sleep} from './tools.mjs';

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

export async function runOnce({api,account,chains,maxAmount,log=console,pause=3000}){
 const {withdrawals,hotWallet}=await api.get('/api/signer/withdrawals');
 if(getAddress(hotWallet)!==account.address)throw new Error(`server's HOT_WALLET_ADDRESS ${hotWallet} is not this key's address ${account.address}`);
 let done=0;
 for(const w of withdrawals){
  const chain=chains(w.chain);
  const signedTx=await signWithdrawal({w,account,chain,maxAmount});
  const r=await api.post('/api/signer/signed',{id:w.id,signedTx});
  log.log('signed',w.id,w.units,w.token,'on',w.chain,'->',w.to,'tx',r.txid,r.status);
  done++;
  // Until the network has it, the next one would reuse the same nonce: stop and let the server retry.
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
 const maxAmount=process.env.SIGNER_MAX_AMOUNT||'500';
 console.log('signer for hot wallet',account.address);
 do{
  try{const n=await runOnce({api,account,chains,maxAmount});if(n||!process.argv.includes('--watch'))console.log(n,'withdrawal(s) signed');}
  catch(e){console.error('signer:',e.shortMessage||e.message);if(!process.argv.includes('--watch'))process.exitCode=1;}
  if(process.argv.includes('--watch'))await sleep(30000);
 }while(process.argv.includes('--watch'));
}
