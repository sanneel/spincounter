// TESTNET ONLY, against a local server started with LOCAL_TEST_LOGIN=yes and
// CRYPTO_PAYMENTS=on and CRYPTO_WITHDRAWALS_ENABLED=true. Walks the whole money path on a real test network:
//   1. a test player gets a deposit address
//   2. "their wallet" (the hot wallet here) sends test USDC to it
//   3. the server credits the balance after the confirmations
//   4. the host approves KYC, the player asks to withdraw, the host approves
//   5. the signer signs, the server broadcasts, the withdrawal confirms
//
//   WALLET_FILE=... SPINCOUNTER_URL=http://127.0.0.1:3000 SIGNER_TOKEN=... node crypto/testnet-check.mjs sepolia 5 2
import {encodeFunctionData,erc20Abi,getAddress} from 'viem';
import {privateKeyToAccount,generatePrivateKey} from 'viem/accounts';
import {parseUnits} from 'viem';
import {readKeyFile,chainFor,server,sleep} from './tools.mjs';
import {runOnce} from './signer.mjs';

const [key='sepolia',depositAmount='5',withdrawUnits='2']=process.argv.slice(2);
const HOST=process.env.ADMIN_STEAMID||'76561198000000101',PLAYER='76561198000000102';
const chain=chainFor(key);
if(!chain.testnet)throw new Error('test networks only');
const base=String(process.env.SPINCOUNTER_URL||'http://127.0.0.1:3000').replace(/\/$/,'');
if(!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base))throw new Error('runs against a local test server only');
const keys=readKeyFile(process.env.WALLET_FILE),hot=privateKeyToAccount(keys.hotPrivateKey),api=server();
const rpc=chain.client,[symbol,token]=Object.entries(chain.tokens)[0];

const jar={};
async function call(id,path,body){
 const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:base,'x-spin-action':'1','content-type':'application/json',cookie:jar[id]||''},body:body?JSON.stringify(body):undefined});
 const b=await r.json().catch(()=>({}));
 if(path==='/api/test-login')jar[id]=r.headers.getSetCookie()[0].split(';')[0];
 if(!r.ok)throw new Error(`${path}: ${r.status} ${b.error||''}`);
 return b;
}
const until=async(what,test,ms=15*60e3)=>{const end=Date.now()+ms;for(;;){const v=await test();if(v)return v;if(Date.now()>end)throw new Error('timed out waiting for '+what);await sleep(10000);}};

await call(HOST,'/api/test-login',{id:HOST});await call(PLAYER,'/api/test-login',{id:PLAYER});
let w=await call(PLAYER,'/api/wallet');
const before=w.balance;
console.log('1. player',PLAYER,'deposit address',w.address,'balance',before);

const value=parseUnits(depositAmount,token.decimals);
const data=encodeFunctionData({abi:erc20Abi,functionName:'transfer',args:[getAddress(w.address),value]});
const fees=await rpc.estimateFeesPerGas();
const hash=await rpc.sendRawTransaction({serializedTransaction:await hot.signTransaction({type:'eip1559',chainId:chain.chainId,to:token.address,data,value:0n,
 nonce:await rpc.getTransactionCount({address:hot.address,blockTag:'pending'}),gas:(await rpc.estimateGas({account:hot.address,to:token.address,data}))*12n/10n,...fees})});
console.log('2. sent',depositAmount,symbol,'to the deposit address:',chain.explorer+'/tx/'+hash);
await rpc.waitForTransactionReceipt({hash,timeout:300000});

w=await until('the deposit to be credited',async()=>{const x=await call(PLAYER,'/api/wallet');return x.deposits.some(d=>d.txid===hash)&&x;});
console.log('3. credited: balance',before,'->',w.balance,'units; deposit',w.deposits.find(d=>d.txid===hash).amount,symbol);

await call(HOST,'/api/admin/kyc',{user:PLAYER,status:'approved',docNumber:'TESTNET-DOC-0001',birthDate:'1995-01-01',note:'testnet check'});
const outside=privateKeyToAccount(generatePrivateKey()).address;
const req=await call(PLAYER,'/api/withdraw',{chain:key,token:symbol,to:outside,units:Number(withdrawUnits)});
console.log('4. withdrawal',req.withdrawal.id,'requested:',withdrawUnits,'units to',outside,'; balance now',req.balance);
await call(HOST,'/api/admin/approve',{id:req.withdrawal.id});
console.log('   host approved');

const n=await runOnce({api,account:hot,chains:()=>chain});
if(!n)throw new Error('the signer found nothing to sign');
const done=await until('the withdrawal to confirm',async()=>{const x=(await call(PLAYER,'/api/wallet')).withdrawals.find(y=>y.id===req.withdrawal.id);if(x.status==='failed')throw new Error('withdrawal failed on chain');return x.status==='confirmed'&&x;});
const got=await rpc.readContract({address:token.address,abi:erc20Abi,functionName:'balanceOf',args:[outside]});
console.log('5. confirmed:',done.explorer,'; receiver now holds',Number(got)/10**token.decimals,symbol);
