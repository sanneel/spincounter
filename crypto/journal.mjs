// The signer's own record of every payout and sweep: one JSON line each, kept on
// the signer machine (SIGNER_LOG). It is also what the daily payout cap counts,
// so the cap holds even if the website is broken into. Entries:
//   payout       a withdrawal signed, written before the website gets it {id, chain, coin, token, raw, amount, to, units, key}
//                key: the nonce or coin the transaction spends. Only one transaction per key can ever be mined
//   payout-sent  the website took it                                    {id, chain, txid, status}
//   held         a withdrawal the signer would not sign                 {id, chain, reason}
//   sweep        deposits moved into the hot wallet                     {chain, coin, amount, to, txid}
//   cold-sweep   hot wallet balance above the float to the cold wallet  {chain, coin, amount, to, txid, float}
//   cold-address the cold wallet address used, when it is new or changed {chain, from, to}
import {appendFileSync,existsSync,readFileSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {dirname,join} from 'node:path';

const DAY=24*3600e3;

export function makeJournal(path=null,{now=()=>Date.now(),create=true}={}){
 const memory=[];
 if(path&&create)mkdirSync(dirname(path),{recursive:true});
 // a required log that vanishes while running stops payouts rather than starting a fresh count
 const gone=()=>new Error(`The payout log ${path} disappeared. Nothing more is paid or swept until it is back`);
 const all=()=>{
  if(!path)return memory;
  if(!existsSync(path)){if(!create)throw gone();return [];}
  return readFileSync(path,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return null}}).filter(Boolean);
 };
 function add(kind,fields){
  const e={at:new Date(now()).toISOString(),kind,...fields};
  if(path&&!create&&!existsSync(path))throw gone();
  if(path)appendFileSync(path,JSON.stringify(e)+'\n',{mode:0o600});else memory.push(e);
  return e;
 }
 const since=(ms,kind)=>{const from=now()-ms;return all().filter(e=>(!kind||e.kind===kind)&&Date.parse(e.at)>=from);};
 // base units of `coin` signed away in the last 24 hours. The withdrawal id comes from the website, so it
 // cannot say two payouts are the same one: only a shared key does.
 function paidToday(coin,exceptKey=null){
  const byKey=new Map();let total=0n;
  for(const e of since(DAY,'payout')){
   if(e.coin!==coin||(exceptKey&&e.key===exceptKey))continue;
   const raw=BigInt(e.raw);
   if(!e.key)total+=raw;else if(raw>(byKey.get(e.key)??0n))byKey.set(e.key,raw);
  }
  return [...byKey.values()].reduce((a,b)=>a+b,total);
 }
 const payoutOf=id=>all().find(e=>e.kind==='payout'&&e.id===id)??null;
 const heldRecently=(id,reason)=>since(DAY,'held').some(e=>e.id===id&&e.reason===reason);
 const last=(kind,chain)=>all().filter(e=>e.kind===kind&&(!chain||e.chain===chain)).at(-1)??null;
 return {add,all,since,paidToday,payoutOf,heldRecently,last,path};
}

// For the signer and sweeper. The log must already be there: deploy/signer/setup.sh
// makes it at install, append-only, so the signer can add lines but not shorten or
// delete it. Missing means someone deleted it (which would reset the 24-hour cap),
// or this machine was not set up: nothing is paid or swept, and you get one alert
// (a marker file next to the log keeps it to one until the log is back).
export async function openRequiredJournal(path,{alert=async()=>{},now}={}){
 if(!path)throw new Error('Set SIGNER_LOG to the payout and sweep log: the 24-hour cap is counted from it');
 const marker=join(dirname(path),'.log-missing-alerted');
 if(!existsSync(path)){
  const msg=`The payout log ${path} is missing. Nothing is paid or swept until it is back: the 24-hour cap is counted from it. If you did not remove it, someone else did. To start a new, empty log on purpose, run: spincounter-signer update <bundle> (or create the file yourself).`;
  if(!existsSync(marker)){try{writeFileSync(marker,new Date().toISOString()+'\n');}catch{}await alert(msg);}
  throw new Error(msg);
 }
 if(existsSync(marker))try{unlinkSync(marker);}catch{}
 return makeJournal(path,{now,create:false});
}
