// Demo matches for the simulation site: made-up players keep a few tables open and leave a short
// history of finished matches, so the lobby, recent results and leaderboard are never empty.
// Their IDs sit below the SteamID64 range, so nobody can ever sign in as one of them.
import {randomInt} from 'node:crypto';
import {DEFAULT_WHEEL,WEIGHT_TOTAL} from './wheel.mjs';

export const DEMO_NAMES=Object.freeze([
 'gio.awp','dato_ct','luka_ak','nika.hs','sandro_ct','beka_t','tornike','levani','zura.exe','mari_hs',
 'ani.flick','saba_entry','irakli.sg','keti_rush','toko_lurk','dachi.dink','giorgi_ace','nino.clutch','vako_peek','lasha.ct',
 'otar.one','tamuna_k','rezi.spray','misho_b','tako.tap','guga.wide','eka_smoke','shota.lurk','dito_ace','nodar.ct',
]);
export const demoId=i=>'765611900000'+String(10000+i);
export const isDemoId=id=>/^7656119000001\d{4}$/.test(String(id));
const IDS=DEMO_NAMES.map((_,i)=>demoId(i));

// Tables kept open, and how many of their seats demo players take. Never all of them: the last seat is for a real player.
export const DEMO_TABLES=Object.freeze([
 {kind:'spin',format:'1v1',stake:10,fill:2},
 {kind:'spin',format:'1v1',stake:25,fill:3},
 {kind:'spin',format:'1v1',stake:100,fill:1},
 {kind:'classic',format:'1v1',stake:5,fill:1},
 {kind:'classic',format:'1v1',stake:25,fill:1},
 {kind:'classic',format:'1v1',stake:50,fill:1},
 {kind:'classic',format:'5v5',stake:10,map:'Mirage',fill:6},
 {kind:'classic',format:'5v5',stake:25,map:'Dust II',fill:3},
]);

const pick=list=>list[randomInt(list.length)];
const shuffle=list=>{const a=[...list];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;};
// A wheel spin at the default odds.
const wheelRoll=()=>{let r=randomInt(WEIGHT_TOTAL);for(const s of DEFAULT_WHEEL.segments){if(r<s.weight)return s.times;r-=s.weight;}return DEFAULT_WHEEL.segments[0].times;};

// One made-up finished match, in the shape the store and the home page use.
export function demoResult(finishedAt,players=IDS){
 const r=randomInt(10),stake=pick([5,10,10,25,25,50,100]);
 if(r<4){
  const seats=shuffle(players).slice(0,4),times=wheelRoll(),prize=stake*times;
  return {kind:'spin',format:'1v1',times,pot:stake*4,stake,prize,each:prize,winners:[seats[0]],players:seats,score:pick(['3 : 1','3 : 2','3 : 0']),finishedAt};
 }
 if(r<7){
  const seats=shuffle(players).slice(0,2);
  return {kind:'classic',format:'1v1',times:null,pot:stake*2,stake,prize:stake*2,each:stake*2,winners:[seats[0]],players:seats,score:pick(['10 : 6','10 : 8','10 : 4','10 : 9']),finishedAt};
 }
 const seats=shuffle(players).slice(0,10);
 return {kind:'classic',format:'5v5',times:null,pot:stake*10,stake,prize:stake*10,each:stake*2,winners:seats.slice(0,5),players:seats,score:'13 : '+pick([3,5,7,9,10,11]),finishedAt};
}

export function makeDemo({lobby,store,setProfile,profiles,saveResult,now=()=>Date.now(),log=console,historySize=24,historyEveryMin=6}){
 for(const [i,id] of IDS.entries())if(!profiles.has(id))setProfile(id,{name:DEMO_NAMES[i],avatar:null});
 let seq=0;
 const record=at=>saveResult({tableId:'demo-'+at.toString(36)+'-'+(seq++),...demoResult(at)});
 // A history spread over the last six days, once per database.
 if(!store.meta('demo_seeded')){
  const at=now();
  const times=Array.from({length:historySize},()=>at-randomInt(60e3,6*24*3600e3)).sort((a,b)=>a-b);
  for(const t of times)record(t);
  store.setMeta('demo_seeded',String(at));
 }
 const open=new Map(); // DEMO_TABLES index -> table id
 let lastResult=now();

 function fill(spec){
  const free=shuffle(IDS.filter(id=>lobby.tableOf(id)===null&&store.ledger.balance(id)>=spec.stake));
  if(free.length<spec.fill)return null;
  const [host,...rest]=free.slice(0,spec.fill);
  const t=lobby.create(host,{kind:spec.kind,format:spec.format,stake:spec.stake,map:spec.map});
  lobby.ready(host);
  for(const id of rest){lobby.join(id,t.id);lobby.ready(id);}
  return t.id;
 }
 // Keep every demo table open, let demo players leave finished ones, and now and then add a finished match.
 function refill(){
  for(const id of IDS)if(lobby.tableOf(id)!==null){try{lobby.dismiss(id);}catch{}}
  for(const [i,spec] of DEMO_TABLES.entries()){
   const id=open.get(i);
   if(id&&lobby.peek(id))continue;
   open.delete(i);
   try{const made=fill(spec);if(made)open.set(i,made);}
   catch(e){log.error('[demo] could not open a table:',String(e?.message||e).slice(0,200));}
  }
  if(now()-lastResult>historyEveryMin*60e3){lastResult=now();record(lastResult);}
 }
 refill();
 return {refill,ids:IDS};
}
