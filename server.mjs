import {createServer} from 'node:http';
import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeLobby,parseMapPool,FORMATS,KINDS,STAKE_MIN,STAKE_MAX,START_BALANCE} from './tables.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';

const STEAM='https://steamcommunity.com/openid/login';
const NS='http://specs.openid.net/auth/2.0';
const ID=/^\d{17}$/;
const isSteamID=id=>typeof id==='string'&&ID.test(id)&&BigInt(id)>=76561197960265729n&&BigInt(id)<=76561202255233023n;
const random=()=>randomBytes(24).toString('base64url');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const eq=(a,b)=>{const x=Buffer.from(a??''),y=Buffer.from(b??'');return x.length===y.length&&timingSafeEqual(x,y)};
const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/awp.png':['awp.png','image/png'],...Object.fromEntries(['alk-tall-mtavruli','bpg-glaho-web','bpg-glaho-bold','barlow-condensed-latin-600-normal','barlow-condensed-latin-700-normal','inter-latin-400-normal','inter-latin-600-normal'].map(f=>['/fonts/'+f+'.woff2',['fonts/'+f+'.woff2','font/woff2']]))};

// Network-free stand-in for local tests: the server is "ready" at once, results come from /api/mock-result.
function mockProvider(){
 const live=new Map();
 return {slotCount:2,
  async warm(){return {warm:true}},
  async start({slot,matchId}){const providerId=String(100000000000+live.size+Math.floor(Math.random()*1e9));live.set(slot,providerId);return {providerId,address:(slot===1?'192.0.2.11':'192.0.2.12')+':27015',ready:true}},
  async poll({slot,providerId}){if(live.get(slot)!==providerId)throw new Error('unknown mock match');return {ready:true,address:(slot===1?'192.0.2.11':'192.0.2.12')+':27015',status:'ready'}},
  async stop({slot}){return {stopped:live.delete(slot)}},
 };
}

export function build(env=process.env,{fetcher=fetch,provider:givenProvider}={}){
 const origin = new URL(env.APP_ORIGIN||env.RENDER_EXTERNAL_URL||'http://127.0.0.1:3000').origin;
 const secure=origin.startsWith('https:');
 const local=env.LOCAL_TEST_LOGIN==='yes' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) && !env.RENDER && !env.RENDER_EXTERNAL_URL;
 if(!secure&&!local)throw new Error('HTTPS APP_ORIGIN or RENDER_EXTERNAL_URL required (except for explicit loopback tests)');
 const allowed=new Set((env.STEAM_ALLOWLIST||'').split(/[ ,\n]+/).filter(Boolean));
 if(local&&!allowed.size)for(let i=1;i<=10;i++)allowed.add('765611980000001'+String(i).padStart(2,'0'));
 if([...allowed].some(x=>!isSteamID(x)))throw new Error('STEAM_ALLOWLIST must contain only SteamID64 values');
 // Empty STEAM_ALLOWLIST = any Steam account may sign in.
 const open=allowed.size===0;
 if(env.ADMIN_STEAMID&&!isSteamID(env.ADMIN_STEAMID))throw new Error('ADMIN_STEAMID must be a SteamID64');
 // Host: ADMIN_STEAMID, else first allowlisted ID, else the first person who signs in.
 let admin=env.ADMIN_STEAMID||[...allowed][0]||null;
 if(admin&&!open&&!allowed.has(admin))throw new Error('ADMIN_STEAMID must be allowlisted');
 const mode=env.PROVIDER_MODE||'mock';
 if(!['mock','matchzy'].includes(mode))throw new Error('Unknown PROVIDER_MODE (use mock or matchzy)');
 const matchTimeoutMin=Number(env.MATCH_TIMEOUT_MINUTES||60);
 if(!Number.isFinite(matchTimeoutMin)||matchTimeoutMin<10||matchTimeoutMin>240)throw new Error('MATCH_TIMEOUT_MINUTES must be 10-240');
 const provider=givenProvider||(mode==='matchzy'?makeMatchZyProvider({env,origin,fetcher}):mockProvider());
 const sessions=new Map(), balances=new Map(), profiles=new Map(), authFlows=new Map(), nonces=new Map();
 const mapPool=parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8')));
 const allowCustomMap=env.MAPS_ALLOW_CUSTOM!=='no';
 const lobby=makeLobby({provider,mapPool,allowCustomMap,slotCount:provider.slotCount||1,balances,profiles,admin:()=>admin,timeoutMin:matchTimeoutMin,
  prewarm:env.MATCHZY_PREWARM!=='no',idleStopMin:Number(env.SERVER_IDLE_STOP_MINUTES||10)});
 function cookie(req,key){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)}
 function setCookie(name,value,max){return `${name}=${value}; Max-Age=${max}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`}
 function capMap(map,max){for(const [k,v] of map){if(v.expires<Date.now())map.delete(k)}while(map.size>=max)map.delete(map.keys().next().value)}
 function session(req){const x=sessions.get(cookie(req,'sc_session'));return x?.expires>=Date.now()?x.id:null}
 function login(req,res,id){capMap(sessions,300);sessions.delete(cookie(req,'sc_session'));let token=random();sessions.set(token,{id,expires:Date.now()+8*3600e3});if(!balances.has(id))balances.set(id,START_BALANCE);if(!admin)admin=id;res.setHeader('Set-Cookie',[setCookie('sc_session',token,8*3600),setCookie('sc_openid','',0)])}
 function reply(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
 function redirect(res,to){res.writeHead(303,{Location:to});res.end()}
 function enforce(req){if(req.headers.origin!==origin||req.headers['x-spin-action']!=='1')throw fail(403,'მოთხოვნა უარყოფილია')}
 const AVATAR=/^https:\/\/avatars\.(?:akamai\.|fastly\.|cloudflare\.)?steamstatic\.com\/[\w./-]+$/;
 async function loadProfile(id){
  try{
   const r=await fetcher(`https://steamcommunity.com/profiles/${id}/?xml=1`,{redirect:'follow',signal:AbortSignal.timeout(6000)});
   if(!r.ok)return;
   const xml=(await r.text()).slice(0,200000),pick=tag=>{const open='<'+tag+'><![CDATA[',a=xml.indexOf(open),b=a<0?-1:xml.indexOf(']]></'+tag+'>',a);return a<0||b<0?null:xml.slice(a+open.length,b)};
   const name=String(pick('steamID')||'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,32);
   const avatar=pick('avatarMedium');
   if(name)profiles.set(id,{name,avatar:AVATAR.test(avatar||'')?avatar:null});
  }catch{}
 }
 function snapshot(id){
  return {mode,me:id?{id,name:profiles.get(id)?.name||null,avatar:profiles.get(id)?.avatar||null,balance:balances.get(id)??START_BALANCE,host:id===admin}:null,
   canSimulate:mode==='mock',formats:FORMATS,kinds:KINDS,stake:{min:STAKE_MIN,max:STAKE_MAX},
   maps:Object.fromEntries(Object.keys(FORMATS).map(f=>[f,mapPool.filter(m=>m.formats.includes(f)).map(m=>({name:m.name,workshop:/^\d+$/.test(m.map)}))])),allowCustomMap,...lobby.view(id)};
 }
 async function body(req){
  const chunks=[];let bytes=0;
  for await(const buf of req){bytes+=buf.length;if(bytes>65536)throw fail(413,'request too large');chunks.push(buf)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail(400,'invalid JSON')}
 }
 let polling=false;
 const timer=setInterval(async()=>{if(polling)return;polling=true;try{await lobby.tick()}finally{polling=false}},4000).unref();
 const server=createServer({requestTimeout:12000,headersTimeout:10000,maxHeaderSize:16384},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://avatars.steamstatic.com https://avatars.akamai.steamstatic.com https://avatars.fastly.steamstatic.com https://avatars.cloudflare.steamstatic.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  try{
   const u=new URL(req.url,origin),p=u.pathname,method=req.method,params=u.searchParams,id=session(req);
   if(method==='GET'&&assets[p]){const [file,type]=assets[p];if(type==='font/woff2'||type==='image/png')res.setHeader('Cache-Control','public, max-age=604800');res.writeHead(200,{'Content-Type':type});return res.end(await readFile(new URL('./public/'+file,import.meta.url)))}
   if(method==='GET'&&p==='/healthz')return reply(res,200,{ok:true});
   if(method==='GET'&&p==='/api/state')return reply(res,200,snapshot(id));
   if(method==='GET'&&p==='/auth/steam'){
    capMap(authFlows,256);const state=random(),token=random();const callback=`${origin}/auth/steam/callback?state=${state}`;
    authFlows.set(state,{token,callback,expires:Date.now()+8*60e3});
    const steam=new URL(STEAM); for(const [k,v] of Object.entries({ns:NS,mode:'checkid_setup',return_to:callback,realm:origin+'/',claimed_id:NS+'/identifier_select',identity:NS+'/identifier_select'}))steam.searchParams.set('openid.'+k,v);
    res.setHeader('Set-Cookie',setCookie('sc_openid',token,480));return redirect(res,steam.toString());
   }
   if(method==='GET'&&p==='/auth/steam/callback'){
    const state=params.get('state'),flow=authFlows.get(state);
    try{
     if(!flow||flow.expires<Date.now()||!eq(cookie(req,'sc_openid'),flow.token))throw Error();
     authFlows.delete(state);
     const keys=[...params.keys()].filter(k=>k.startsWith('openid.'));
     if(new Set(keys).size!==keys.length)throw Error();
     const k=n=>params.get('openid.'+n),match=k('claimed_id')?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
     const signed=new Set((k('signed')||'').split(','));
     const nonce=k('response_nonce'),nonceMs=Date.parse(nonce?.slice(0,20)??'');
     if(k('ns')!==NS||k('mode')!=='id_res'||k('op_endpoint')!==STEAM||k('return_to')!==flow.callback||k('identity')!==k('claimed_id')||!match||!isSteamID(match[1])||!nonce||Math.abs(Date.now()-nonceMs)>10*60e3||!Number.isFinite(nonceMs)||nonces.has(nonce)||!['op_endpoint','claimed_id','identity','return_to','response_nonce','assoc_handle'].every(x=>signed.has(x)))throw Error();
     const verify=new URLSearchParams(keys.map(x=>[x,params.get(x)]));verify.set('openid.mode','check_authentication');
     const checked=await fetcher(STEAM,{method:'POST',body:verify,redirect:'error',signal:AbortSignal.timeout(8000)});
     if(!checked.ok||!(await checked.text()).split(/\r?\n/).includes('is_valid:true')||nonces.has(nonce))throw Error();
     capMap(nonces,2000);nonces.set(nonce,{expires:Date.now()+10*60e3});
     if(!open&&!allowed.has(match[1]))return redirect(res,'/?login=denied');
     login(req,res,match[1]);void loadProfile(match[1]);return redirect(res,'/');
    }catch{return redirect(res,'/?login=failed')}
   }
   const configRoute=p.match(/^\/api\/matchzy\/config\/(\d{1,18})\.json$/);
   if(method==='GET'&&configRoute){
    if(mode!=='matchzy')throw fail(404,'not found');
    const config=await provider.getConfig({providerId:configRoute[1],authorization:req.headers.authorization});
    if(!config)throw fail(404,'not found');
    return reply(res,200,config);
   }
   if(method==='POST'&&p==='/api/matchzy/webhook'){
    if(mode!=='matchzy')throw fail(404,'not found');
    const result=await provider.acceptEvent({authorization:req.headers.authorization,body:await body(req)});
    if(!result?.accepted)throw fail(401,'invalid event');
    await lobby.event(result.providerId,result.bracketEvent);
    return reply(res,200,{ok:true});
   }
   if(method==='POST'&&p.startsWith('/api/')){
    enforce(req);
    if(local&&p==='/api/test-login'){const {id:given}=await body(req);if(!allowed.has(given))throw fail(403,'denied');login(req,res,given);if(!profiles.has(given))profiles.set(given,{name:['s1mple_fan','NaVi_Zura','gio.awp','dato_ct','luka_ak','nika.hs','sandro_ct','beka_t','tornike','levani'][Number(given.slice(-2))-1]||'tester',avatar:null});return reply(res,200,snapshot(given))}
    if(!id)throw fail(401,'ჯერ Steam-ით შედი');
    if(p==='/api/logout'){sessions.delete(cookie(req,'sc_session'));res.setHeader('Set-Cookie',setCookie('sc_session','',0));return reply(res,200,snapshot(null))}
    const b=['/api/tables','/api/join','/api/mock-result'].includes(p)?await body(req):{};
    if(p==='/api/tables')lobby.create(id,{kind:b.kind,format:b.format,stake:b.stake,map:typeof b.map==='string'?b.map:undefined,customMap:typeof b.customMap==='string'?b.customMap.slice(0,300):undefined});
    else if(p==='/api/join')lobby.join(id,String(b.tableId||''),b.team===0||b.team===1?b.team:undefined);
    else if(p==='/api/leave')lobby.leave(id);
    else if(p==='/api/ready')lobby.ready(id);
    else if(p==='/api/dismiss')lobby.dismiss(id);
    else if(p==='/api/cancel')lobby.cancel(id);
    else if(p==='/api/mock-result'&&mode==='mock')lobby.mockResult(id,b.team);
    else throw fail(404,'not found');
    return reply(res,200,snapshot(id));
   }
   return reply(res,404,{error:'not found'});
  }catch(e){if(!res.headersSent)reply(res,typeof e.code==='number'?e.code:500,{error:typeof e.code==='number'?e.message:'სერვერის შეცდომა'});else res.end()}
 });
 server.on('close',()=>clearInterval(timer));
 return {server,origin,local};
}
if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const {server,local}=build();server.listen(Number(process.env.PORT||3000),local?'127.0.0.1':'0.0.0.0',()=>console.log('SpinCounter test lobby listening'));
}
