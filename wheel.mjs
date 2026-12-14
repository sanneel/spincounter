// The SpinCounter wheel: when all four seats are ready it decides the prize, a multiple of one entry.
// Four players pay one entry each, so the pot is 4 entries. Whatever the wheel pays on average
// below 4 entries is the house's share.
//
// Fair by commitment: when a match opens the server picks a secret seed and shows its SHA-256.
// The spin is HMAC-SHA256(seed, match id); after the spin the seed is shown, so anyone can check
// that the result was fixed before anybody sat down.
import {createHash,createHmac,randomBytes} from 'node:crypto';

// Weights are out of 10,000 (basis points). Six segments, one slice each on the wheel:
// 3x 80%, 4x 10.5%, 5x 7.6%, 10x 1.5%, 50x 0.3%, 100x 0.1%.
// Average payout 3.6 entries of a 4-entry pot: 90% back to players, 10% to the house.
export const DEFAULT_WHEEL=Object.freeze({segments:Object.freeze([
 Object.freeze({times:3,weight:8000}),
 Object.freeze({times:4,weight:1050}),
 Object.freeze({times:5,weight:760}),
 Object.freeze({times:10,weight:150}),
 Object.freeze({times:50,weight:30}),
 Object.freeze({times:100,weight:10}),
])});
export const SEATS=4, WEIGHT_TOTAL=10000;

export function parseWheel(raw){
 const list=Array.isArray(raw?.segments)?raw.segments:null;
 if(!list||list.length<1||list.length>12)throw Object.assign(new Error('The wheel needs 1 to 12 segments'),{code:400});
 const segments=list.map(s=>({times:Number(s?.times),weight:Number(s?.weight)}));
 for(const s of segments){
  if(!Number.isInteger(s.times)||s.times<1||s.times>1000)throw Object.assign(new Error('A multiplier must be a whole number from 1 to 1000'),{code:400});
  if(!Number.isInteger(s.weight)||s.weight<1)throw Object.assign(new Error('Every segment needs a chance above 0'),{code:400});
 }
 if(new Set(segments.map(s=>s.times)).size!==segments.length)throw Object.assign(new Error('Each multiplier may appear once'),{code:400});
 const total=segments.reduce((n,s)=>n+s.weight,0);
 if(total!==WEIGHT_TOTAL)throw Object.assign(new Error('Chances must add up to 100% (they add up to '+(total/100)+'%)'),{code:400});
 return {segments:segments.sort((a,b)=>a.times-b.times)};
}
// Average multiple of one entry paid per spin, the share of the pot paid back, and the house edge.
export function wheelMath(wheel){
 const ev=wheel.segments.reduce((n,s)=>n+s.times*s.weight,0)/WEIGHT_TOTAL;
 return {ev,rtp:ev/SEATS,edge:1-ev/SEATS,top:Math.max(...wheel.segments.map(s=>s.times))};
}
export const newSeed=()=>randomBytes(32).toString('hex');
export const seedHash=seed=>createHash('sha256').update(seed).digest('hex');
// The result: a number 0..9999 from the HMAC, then the segment it falls in.
export function spin(wheel,seed,matchId){
 const h=createHmac('sha256',seed).update(String(matchId)).digest();
 const roll=h.readUIntBE(0,6)%WEIGHT_TOTAL;
 let at=0;
 for(const [index,s] of wheel.segments.entries()){at+=s.weight;if(roll<at)return {index,times:s.times,roll};}
 throw new Error('wheel weights do not cover the roll');
}
