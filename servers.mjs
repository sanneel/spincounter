// The game server pool.
//
// GAME_SERVERS="<datHostServerId>:<region>:<slots>, ..."   e.g. "64ab…:de:12, 64cd…:de:5"
// region is a short code shown to players; slots is the player limit bought for that server.
// Without GAME_SERVERS the older DATHOST_SERVER_1_ID / _2_ID are used, with no region or slot limit.
export const REGION_NAMES=Object.freeze({de:'Germany',fr:'France',nl:'Netherlands',pl:'Poland',se:'Sweden',fi:'Finland',
 uk:'United Kingdom',es:'Spain',tr:'Turkey',ae:'Dubai',us:'USA',use:'US East',usw:'US West',br:'Brazil',sg:'Singapore',au:'Australia'});
const safeId=/^[A-Za-z0-9_-]{1,128}$/;

export function parseServers(env){
 const raw=String(env.GAME_SERVERS||'').trim();
 if(!raw)return [env.DATHOST_SERVER_1_ID,env.DATHOST_SERVER_2_ID].filter(Boolean).map(id=>({id,region:null,slots:null}));
 const list=raw.split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean).map((entry,i)=>{
  const [id,region,slots,...rest]=entry.split(':').map(x=>x.trim()),n=Number(slots);
  if(rest.length||!safeId.test(id||'')||!/^[a-z][a-z0-9-]{1,15}$/.test(region||'')||!Number.isInteger(n)||n<2||n>64)
   throw new Error('GAME_SERVERS entry '+(i+1)+' must be "serverId:region:slots", e.g. "abc123:de:12".');
  return {id,region,slots:n};
 });
 if(new Set(list.map(s=>s.id)).size!==list.length)throw new Error('GAME_SERVERS lists the same server twice.');
 return list;
}
