// TESTNET ONLY. Plays "a player's own wallet": sends test tokens from the hot
// wallet in the key file to an address, so a deposit can be tried end to end.
// With no address it prints the hot wallet's balances (what the faucets sent).
//
//   WALLET_FILE=... node crypto/testnet-send.mjs sepolia [0xTo amount]
import {encodeFunctionData,erc20Abi,formatUnits,parseUnits,getAddress} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {readKeyFile,chainFor} from './tools.mjs';

const [key,to,amount]=process.argv.slice(2);
const chain=chainFor(key||'');
if(!chain.testnet)throw new Error('testnet-send works on test networks only');
const hot=privateKeyToAccount(readKeyFile(process.env.WALLET_FILE).hotPrivateKey),rpc=chain.client;
const [symbol,t]=Object.entries(chain.tokens)[0];
const eth=await rpc.getBalance({address:hot.address});
const bal=await rpc.readContract({address:t.address,abi:erc20Abi,functionName:'balanceOf',args:[hot.address]});
console.log(chain.name,'hot wallet',hot.address,':',formatUnits(eth,18),'ETH,',formatUnits(bal,t.decimals),symbol);
if(to){
 const value=parseUnits(String(amount),t.decimals);
 const data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[getAddress(to),value]});
 const hash=await rpc.sendRawTransaction({serializedTransaction:await hot.signTransaction({type:'eip1559',chainId:chain.chainId,to:t.address,data,value:0n,
  nonce:await rpc.getTransactionCount({address:hot.address,blockTag:'pending'}),gas:(await rpc.estimateGas({account:hot.address,to:t.address,data}))*12n/10n,...await rpc.estimateFeesPerGas()})});
 console.log('sent',amount,symbol,'->',to,chain.explorer+'/tx/'+hash);
 const r=await rpc.waitForTransactionReceipt({hash,timeout:180000});
 console.log('mined in block',r.blockNumber,r.status);
}
