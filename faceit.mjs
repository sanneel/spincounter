// FACEIT CS2 level and ELO for a SteamID64, through the FACEIT Data API.
// The API key stays on the server (FACEIT_API_KEY); browsers only get level and ELO.
//
// peek(id) / get(id) return:
//   {status:'ok', level, elo}  a linked CS2 profile
//   {status:'none'}            FACEIT has no CS2 profile for this Steam account
//   null                       not known (never checked, or FACEIT did not answer)
const API='https://open.faceit.com/data/v4/players';

export function makeFaceit({key,fetcher=fetch,ttlMs=10*60e3,max=5000,log=console,now=()=>Date.now()}){
 const cache=new Map(), pending=new Map();
 const peek=id=>cache.get(id)?.value??null;
 function keep(id,value){
  cache.delete(id);cache.set(id,{value,at:now()});
  if(cache.size>max)cache.delete(cache.keys().next().value);
  return value;
 }
 async function ask(id){
  try{
   const r=await fetcher(API+'?game=cs2&game_player_id='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(6000)});
   if(r.status===404)return keep(id,{status:'none'});
   if(!r.ok){log.error('[faceit] lookup failed: HTTP '+r.status);return peek(id);}
   const game=(await r.json())?.games?.cs2;
   const level=Number(game?.skill_level),elo=Number(game?.faceit_elo);
   if(!Number.isInteger(level)||level<1||level>10)return keep(id,{status:'none'});
   return keep(id,{status:'ok',level,elo:Number.isInteger(elo)&&elo>=0?elo:null});
  }catch(e){log.error('[faceit] lookup failed:',String(e?.message||e).slice(0,120));return peek(id);}
 }
 function get(id){
  const hit=cache.get(id);
  if(hit&&now()-hit.at<ttlMs)return Promise.resolve(hit.value);
  if(!pending.has(id))pending.set(id,ask(id).finally(()=>pending.delete(id)));
  return pending.get(id);
 }
 return {peek,get};
}

// Local preview only: fixed levels for the ten test logins (the last one has no FACEIT).
export function fixtureFaceit(){
 const levels=[7,3,9,10,5,1,6,8,4,0];
 const peek=id=>{const level=levels[Number(id.slice(-2))-1];return level?{status:'ok',level,elo:400+level*170}:{status:'none'};};
 return {peek,get:async id=>peek(id)};
}
