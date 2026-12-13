// Moves tokens from players' deposit addresses to the hot wallet. Needs the
// deposit seed (WALLET_FILE), so it runs with the signer, never in the web server.
// Balances in the game are not touched: they were credited when the deposit
// confirmed. A deposit address needs a little native coin (ETH) for gas; the hot
// wallet sends it first.
//
//   WALLET_FILE=... SPINCOUNTER_URL=... SIGNER_TOKEN=... CRYPTO_CHAINS=sepolia node crypto/sweeper.mjs
//
// SWEEP_MIN (token amount, default 20): smaller balances wait, so gas does not eat them.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodeFunctionData,erc20Abi,getAddress,parseUnits,formatUnits} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,chainFor,server} from './tools.mjs';
import {depositAccount} from './hd.mjs';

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

if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const keys=readKeyFile(process.env.WALLET_FILE),api=server();
 const {addresses,hotWallet}=await api.get('/api/signer/addresses');
 for(const key of String(process.env.CRYPTO_CHAINS||'').split(/[ ,]+/).filter(Boolean)){
  const n=await sweep({chain:chainFor(key),keys,addresses,hotWallet,min:process.env.SWEEP_MIN||'20'});
  console.log(key+':',n,'sweep(s)');
 }
}
