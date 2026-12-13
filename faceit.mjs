// FACEIT CS2 level, ELO and lifetime stats for a SteamID64, through the FACEIT Data API
// (open.faceit.com/data/v4). The API key stays on the server (FACEIT_API_KEY).
//
// peek(id) / get(id) return:
//   {status:'ok', level, elo, nickname, url, stats:{matches, winRate, kd, hs, adr}|null}
//   {status:'none'}  FACEIT has no CS2 profile for this Steam account
//   null             not known (never checked, or FACEIT did not answer)
const API='https://open.faceit.com/data/v4';

// FACEIT sends lifetime stats as strings under readable names; a missing one is null.
const num=v=>{const n=Number(String(v??'').replace(',','.'));return v===undefined||v===null||v===''||!Number.isFinite(n)?null:n;};
export function readLifetime(lifetime){
 const l=lifetime&&typeof lifetime==='object'?lifetime:{};
 const pickN=(...keys)=>{for(const k of keys){const n=num(l[k]);if(n!==null)return n;}return null;};
 const matches=pickN('Matches','Total Matches');
 if(matches===null)return null;
 return {matches:Math.round(matches),winRate:pickN('Win Rate %','Win Rate'),kd:pickN('Average K/D Ratio','K/D Ratio'),
  hs:pickN('Average Headshots %','Total Headshots %','Headshots %'),adr:pickN('ADR','Average Damage per Round')};
}

export function makeFaceit({key,fetcher=fetch,ttlMs=10*60e3,max=5000,log=console,now=()=>Date.now()}){
 const cache=new Map(), pending=new Map();
 const peek=id=>cache.get(id)?.value??null;
 const headers={Authorization:'Bearer '+key,Accept:'application/json'};
 const call=url=>fetcher(url,{headers,redirect:'error',signal:AbortSignal.timeout(6000)});
 function keep(id,value){
  cache.delete(id);cache.set(id,{value,at:now()});
  if(cache.size>max)cache.delete(cache.keys().next().value);
  return value;
 }
 async function ask(id){
  try{
   const r=await call(API+'/players?game=cs2&game_player_id='+encodeURIComponent(id));
   if(r.status===404)return keep(id,{status:'none'});
   if(!r.ok){log.error('[faceit] lookup failed: HTTP '+r.status);return peek(id);}
   const player=await r.json(),game=player?.games?.cs2;
   const level=Number(game?.skill_level),elo=Number(game?.faceit_elo);
   if(!Number.isInteger(level)||level<1||level>10)return keep(id,{status:'none'});
   const nickname=typeof player.nickname==='string'?player.nickname.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,32):null;
   let stats=peek(id)?.stats??null;
   if(typeof player.player_id==='string'&&/^[\w-]{8,64}$/.test(player.player_id)){
    try{
     const s=await call(API+'/players/'+player.player_id+'/stats/cs2');
     if(s.ok)stats=readLifetime((await s.json())?.lifetime);
     else if(s.status===404)stats=null;
     else log.error('[faceit] stats failed: HTTP '+s.status);
    }catch(e){log.error('[faceit] stats failed:',String(e?.message||e).slice(0,120));}
   }
   return keep(id,{status:'ok',level,elo:Number.isInteger(elo)&&elo>=0?elo:null,nickname,
    url:nickname?'https://www.faceit.com/en/players/'+encodeURIComponent(nickname):null,stats});
  }catch(e){log.error('[faceit] lookup failed:',String(e?.message||e).slice(0,120));return peek(id);}
 }
 function get(id,{fresh=false}={}){
  const hit=cache.get(id);
  if(hit&&!fresh&&now()-hit.at<ttlMs)return Promise.resolve(hit.value);
  if(!pending.has(id))pending.set(id,ask(id).finally(()=>pending.delete(id)));
  return pending.get(id);
 }
 return {peek,get};
}

// Local preview only: fixed levels and stats for the ten test logins (the last one has no FACEIT).
// Login 6 (level 1) plays like a much stronger player on a young account: the smurf case.
export function fixtureFaceit(){
 const levels=[7,3,9,10,5,1,6,8,4,0];
 const stats=[
  {matches:812,winRate:52,kd:1.08,hs:49,adr:82},{matches:240,winRate:49,kd:0.97,hs:44,adr:71},{matches:1430,winRate:54,kd:1.15,hs:51,adr:86},
  {matches:2210,winRate:56,kd:1.22,hs:53,adr:90},{matches:510,winRate:50,kd:1.01,hs:46,adr:76},{matches:34,winRate:86,kd:1.92,hs:61,adr:112},
  {matches:620,winRate:51,kd:1.04,hs:47,adr:78},{matches:1190,winRate:53,kd:1.11,hs:50,adr:84},{matches:330,winRate:48,kd:0.95,hs:45,adr:73}];
 const peek=id=>{const i=Number(id.slice(-2))-1,level=levels[i];
  return level?{status:'ok',level,elo:400+level*170,nickname:null,url:null,stats:stats[i]}:{status:'none'};};
 return {peek,get:async id=>peek(id)};
}
