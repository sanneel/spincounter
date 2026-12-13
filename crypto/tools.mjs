// Shared by the offline tools (keygen, signer, sweeper). Never imported by server.mjs.
import {createPublicClient,http} from 'viem';
import {PRESETS,envName} from './config.mjs';
import {esplora} from './utxo.mjs';
import {tronApi} from './tron.mjs';
import {openKeyFile} from './keyfile.mjs';

// The key file keygen.mjs writes, opened with its passphrase (keyfile.mjs). It lives outside the repository.
export function readKeyFile(path,env=process.env){
 const k=openKeyFile(path,{env});
 if(!/^0x[0-9a-f]{64}$/i.test(k.hotPrivateKey||''))throw new Error('key file has no hotPrivateKey');
 return k;
}
// A key file made for test networks never signs on a real one.
export function checkKeyNetwork(keys,chain){
 if(keys.network==='testnet'&&!chain.testnet)throw new Error(`${chain.key} is a real network, and this is a testnet key file`);
}

// The tools trust chains.json, not the server: a hacked server cannot point them at another token or network.
export function chainFor(key,env=process.env){
 const p=PRESETS[key];
 if(!p||key==='help')throw new Error('unknown network '+key);
 if(!p.testnet&&env.CRYPTO_MAINNET!=='yes')throw new Error(`${key} is a real network; set CRYPTO_MAINNET=yes on purpose`);
 const rpc=env['RPC_URL_'+envName(key)]||p.rpc,family=p.family||'evm';
 const base={...p,key,family,rpc};
 if(family==='utxo')return {...base,api:esplora(rpc)};
 if(family==='tron')return {...base,api:tronApi(rpc,{apiKey:env.TRONGRID_API_KEY})};
 return {...base,client:createPublicClient({transport:http(rpc,{timeout:20000,retryCount:2})})};
}

export function server(env=process.env){
 const base=String(env.SPINCOUNTER_URL||'').replace(/\/$/,''),token=env.SIGNER_TOKEN||'';
 if(!/^https?:\/\//.test(base))throw new Error('Set SPINCOUNTER_URL');
 if(token.length<32)throw new Error('Set SIGNER_TOKEN');
 if(base.startsWith('http://')&&!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base))throw new Error('SPINCOUNTER_URL must be https (http only for localhost)');
 const call=async(path,body)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(`${path}: HTTP ${r.status} ${data.error||''}`);
  return data;
 };
 return {get:path=>call(path),post:(path,body)=>call(path,body)};
}

export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
