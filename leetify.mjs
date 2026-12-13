// Leetify public CS API (api-public.cs-prod.leetify.com, key from leetify.com/app/developer):
// how many CS2 matches an account has played outside FACEIT, its win rate and its ranks.
// csstats.gg has no API and answers servers with a Cloudflare challenge, so Leetify is the
// second source next to FACEIT.
//
// peek(id) / get(id) return:
//   {status:'ok', matches, winRate, firstMatch, premier, faceitLevel, aim}
//   {status:'none'}     Leetify has never seen this account (404)
//   {status:'private'}  the player hides their profile on Leetify
//   null                not known (never checked, no answer, or over the rate limit)
const API='https://api-public.cs-prod.leetify.com/v3/profile';
const num=v=>typeof v==='number'&&Number.isFinite(v)?v:null;

export function readProfile(p){
 if(!p||typeof p!=='object')return null;
 if(p.privacy_mode&&p.privacy_mode!=='public'&&num(p.total_matches)===null)return {status:'private'};
 let winRate=num(p.winrate);
 // Leetify sends a share (0.53); a percentage is kept as is
 if(winRate!==null&&winRate<=1)winRate=Math.round(winRate*1000)/10;
 const first=Date.parse(p.first_match_date||'');
 return {status:'ok',matches:num(p.total_matches),winRate,firstMatch:Number.isFinite(first)?first:null,
  premier:num(p.ranks?.premier),faceitLevel:num(p.ranks?.faceit),aim:num(p.rating?.aim)};
}

// Leetify allows 60 requests a minute per key: this keeps to 50 and answers "not known" past that.
export function makeLeetify({key,fetcher=fetch,ttlMs=12*3600e3,max=5000,perMinute=50,log=console,now=()=>Date.now()}){
 const cache=new Map(), pending=new Map();let windowAt=0,used=0,pauseUntil=0;
 const peek=id=>cache.get(id)?.value??null;
 function keep(id,value){cache.delete(id);cache.set(id,{value,at:now()});if(cache.size>max)cache.delete(cache.keys().next().value);return value;}
 function budget(){
  const t=now();if(t<pauseUntil)return false;
  if(t-windowAt>=60e3){windowAt=t;used=0;}
  if(used>=perMinute)return false;used++;return true;
 }
 async function ask(id){
  if(!budget())return peek(id);
  try{
   const r=await fetcher(API+'?steam64_id='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
   if(r.status===404)return keep(id,{status:'none'});
   if(r.status===429){pauseUntil=now()+1000*Math.min(600,Number(r.headers.get('retry-after'))||60);log.error('[leetify] rate limited');return peek(id);}
   if(!r.ok){log.error('[leetify] lookup failed: HTTP '+r.status);return peek(id);}
   const value=readProfile(await r.json());
   return value?keep(id,value):peek(id);
  }catch(e){log.error('[leetify] lookup failed:',String(e?.message||e).slice(0,120));return peek(id);}
 }
 function get(id,{fresh=false}={}){
  const hit=cache.get(id);
  if(hit&&!fresh&&now()-hit.at<ttlMs)return Promise.resolve(hit.value);
  if(!pending.has(id))pending.set(id,ask(id).finally(()=>pending.delete(id)));
  return pending.get(id);
 }
 return {peek,get};
}

// Local preview only: login 6 is a young account with few matches anywhere.
export function fixtureLeetify(){
 const matches=[640,210,1100,1800,380,9,520,900,260,400];
 const peek=id=>{const m=matches[Number(id.slice(-2))-1];return m===undefined?{status:'none'}:{status:'ok',matches:m,winRate:50,firstMatch:null,premier:null,faceitLevel:null,aim:null};};
 return {peek,get:async id=>peek(id)};
}
