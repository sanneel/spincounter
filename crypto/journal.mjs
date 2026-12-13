// The signer's own record of every payout and sweep: one JSON line each, kept on
// the signer machine (SIGNER_LOG). It is also what the daily payout cap counts,
// so the cap holds even if the website is broken into. Entries:
//   payout       a withdrawal signed, written before the website gets it {id, chain, coin, token, raw, amount, to, units}
//   payout-sent  the website took it                                    {id, chain, txid, status}
//   held         a withdrawal the signer would not sign                 {id, chain, reason}
//   sweep        deposits moved into the hot wallet                     {chain, coin, amount, to, txid}
//   cold-sweep   hot wallet balance above the float to the cold wallet  {chain, coin, amount, to, txid, float}
//   cold-address the cold wallet address used, when it is new or changed {chain, from, to}
import {appendFileSync,existsSync,readFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

const DAY=24*3600e3;

export function makeJournal(path=null,{now=()=>Date.now()}={}){
 const memory=[];
 if(path)mkdirSync(dirname(path),{recursive:true});
 const all=()=>{
  if(!path)return memory;
  if(!existsSync(path))return [];
  return readFileSync(path,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return null}}).filter(Boolean);
 };
 function add(kind,fields){
  const e={at:new Date(now()).toISOString(),kind,...fields};
  if(path)appendFileSync(path,JSON.stringify(e)+'\n',{mode:0o600});else memory.push(e);
  return e;
 }
 const since=(ms,kind)=>{const from=now()-ms;return all().filter(e=>(!kind||e.kind===kind)&&Date.parse(e.at)>=from);};
 // base units of `coin` paid out in the last 24 hours; a withdrawal signed again (TRON, expired) counts once
 function paidToday(coin,except=null){
  const seen=new Map();
  for(const e of since(DAY,'payout'))if(e.coin===coin&&e.id!==except)seen.set(e.id,BigInt(e.raw));
  return [...seen.values()].reduce((a,b)=>a+b,0n);
 }
 const heldRecently=(id,reason)=>since(DAY,'held').some(e=>e.id===id&&e.reason===reason);
 const last=(kind,chain)=>all().filter(e=>e.kind===kind&&(!chain||e.chain===chain)).at(-1)??null;
 return {add,all,since,paidToday,heldRecently,last,path};
}
