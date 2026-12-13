// Stand-ins for the networks' public APIs, shared by the crypto tests.
//  fakeEsplora(chain): mempool.space / litecoinspace.org (Esplora) for a BTC or LTC network
//  fakeTron(chain):    TronGrid for a TRON network
import assert from 'node:assert/strict';
import * as btc from '@scure/btc-signer';
import {outScript} from './crypto/utxo.mjs';
import {tronFromHex,decodeSigned} from './crypto/tron.mjs';
const hex=b=>Buffer.from(b).toString('hex');

export function fakeEsplora(chain){
 const e={seed:Math.random().toString(16).slice(2,10),tip:100,txs:new Map(),byId:new Map(),utxos:new Map(),posted:[],n:0,
  // a transaction paying `value` sats to `address`, mined at height (or unconfirmed)
  pay(address,value,height=e.tip){
   const txid=(e.seed+(++e.n).toString(16)).padStart(64,'0'),script=hex(outScript(address,chain));
   const tx={txid,status:height?{confirmed:true,block_height:height}:{confirmed:false},vout:[{scriptpubkey:'0014'+'00'.repeat(20),scriptpubkey_address:'tb1qother',value:1234},{scriptpubkey:script,scriptpubkey_address:address,value}]};
   e.byId.set(txid,tx);if(!e.txs.has(address))e.txs.set(address,[]);e.txs.get(address).unshift(tx);
   if(!e.utxos.has(address))e.utxos.set(address,[]);e.utxos.get(address).push({txid,vout:1,value,status:tx.status});
   return txid;
  },
  async get(path){
   let m;
   if(path==='/block-height/0')return e.genesis??chain.genesis;
   if(path==='/blocks/tip/height')return e.tip;
   if(path==='/fee-estimates')return {'3':5,'6':2};
   if((m=path.match(/^\/address\/([^/]+)\/txs$/)))return e.txs.get(m[1])||[];
   if((m=path.match(/^\/address\/([^/]+)\/txs\/chain\//)))return [];
   if((m=path.match(/^\/address\/([^/]+)\/utxo$/)))return e.utxos.get(m[1])||[];
   if((m=path.match(/^\/tx\/([0-9a-f]{64})\/status$/)))return e.byId.get(m[1])?.status??null;
   if((m=path.match(/^\/tx\/([0-9a-f]{64})$/)))return e.byId.get(m[1])??null;
   throw new Error('fake esplora: '+path);
  },
  async post(path,body){
   assert.equal(path,'/tx');
   const tx=btc.Transaction.fromRaw(Buffer.from(body,'hex'));
   e.posted.push(tx);e.byId.set(tx.id,{txid:tx.id,status:{confirmed:false},vout:[]});
   return tx.id;
  },
 };
 return e;
}

export function fakeTron(chain){
 const USDT=chain.tokens.USDT.address;
 const abiString=s=>'20'.padStart(64,'0')+s.length.toString(16).padStart(64,'0')+Buffer.from(s).toString('hex').padEnd(64,'0');
 const t={autoMine:false,block:5000,transfers:[],broadcast:[],refuse:false,mined:new Set(),solid:new Map(),balances:new Map(),
  deposit(to,value,{token=USDT,type='Transfer'}={}){const id=hex(Buffer.from((t.transfers.length+1).toString().padStart(32,'0')));t.transfers.push({transaction_id:id,token_info:{address:token,decimals:6,symbol:'USDT'},block_timestamp:Date.now(),from:'TVF2Mp9QY7FEGTnr3DBpFLobA6jguHyMvi',to,type,value:String(value)});return id;},
  async get(path){
   const m=path.match(/^\/v1\/accounts\/([^/]+)\/transactions\/trc20\?(.*)$/);
   if(!m)throw new Error('fake tron: '+path);
   const q=new URLSearchParams(m[2]);
   assert.equal(q.get('only_confirmed'),'true');assert.equal(q.get('only_to'),'true');
   return {success:true,data:t.transfers.filter(x=>x.to===m[1]&&x.token_info.address===q.get('contract_address'))};
  },
  async post(path,body){
   switch(path){
    case '/wallet/getblockbynum':return {blockID:chain.genesis};
    case '/wallet/triggerconstantcontract':{
     const f=body.function_selector;
     if(f==='symbol()')return {constant_result:[abiString('USDT')]};
     if(f==='decimals()')return {constant_result:['6'.padStart(64,'0')]};
     if(f==='balanceOf(address)')return {constant_result:[(t.balances.get(tronFromHex('41'+body.parameter.slice(24)))??0n).toString(16).padStart(64,'0')]};
     throw new Error(f);
    }
    case '/walletsolidity/getnowblock':return {block_header:{raw_data:{number:t.block-20}}};
    case '/wallet/getnowblock':return {blockID:'00000000000013880000'+'ab'.repeat(22),block_header:{raw_data:{number:t.block}}};
    case '/wallet/getaccount':return {balance:100_000_000};
    case '/wallet/broadcasthex':if(t.refuse)return {result:false,code:'SERVER_BUSY'};t.broadcast.push(body.transaction);if(t.autoMine)t.mined.add((await decodeSigned(body.transaction)).txid);return {result:true};
    case '/walletsolidity/gettransactioninfobyid':return t.solid.has(body.value)?{id:body.value,receipt:{result:t.solid.get(body.value)}}:{};
    case '/wallet/gettransactioninfobyid':return t.mined.has(body.value)||t.solid.has(body.value)?{id:body.value}:{};
    case '/wallet/gettransactionbyid':return t.broadcast.some(h=>h.includes(body.value))?{txID:body.value}:{};
   }
   throw new Error('fake tron: '+path);
  },
 };
 return t;
}
