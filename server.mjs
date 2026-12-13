import {createServer} from 'node:http';
import {createHash,randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PRIZE_COLORS,parseColorConfig,colorAt} from './prize-colors.mjs';
import {makeLobby,parseMapPool,FORMATS,KINDS,STAKE_MIN,STAKE_MAX,START_BALANCE} from './tables.mjs';
import {parseCryptoConfig} from './crypto/config.mjs';
import {makeCryptoService} from './crypto/monitor.mjs';
import {checkMoneyMode} from './crypto/wallet.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';
import {makeFaceit,fixtureFaceit} from './faceit.mjs';
import {parseServers,REGION_NAMES} from './servers.mjs';
import {openStore} from './store.mjs';
import {makeDemo} from './demo.mjs';

const STEAM='https://steamcommunity.com/openid/login';
const NS='http://specs.openid.net/auth/2.0';
const ID=/^\d{17}$/;
const isSteamID=id=>typeof id==='string'&&ID.test(id)&&BigInt(id)>=76561197960265729n&&BigInt(id)<=76561202255233023n;
const random=()=>randomBytes(24).toString('base64url');
// The database keeps a hash of each session token, never the token itself.
const hashed=token=>createHash('sha256').update(String(token)).digest('base64url');
// Ceilings that keep memory bounded. Past one, the oldest entry is dropped.
const MAX_SESSIONS=200000, MAX_AUTH_FLOWS=20000, MAX_NONCES=100000;
const fail=(code,message)=>Object.assign(new Error(message),{code});
const eq=(a,b)=>{const x=Buffer.from(a??''),y=Buffer.from(b??'');return x.length===y.length&&timingSafeEqual(x,y)};
const assets={'/':['index.html','text/html; charset=utf-8'],'/wallet':['wallet.html','text/html; charset=utf-8'],'/wallet.js':['wallet.js','text/javascript; charset=utf-8'],'/wallet.css':['wallet.css','text/css; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/logo.svg':['logo.svg','image/svg+xml'],'/cups':['cups.html','text/html; charset=utf-8'],'/cups.css':['cups.css','text/css; charset=utf-8'],'/cups.js':['cups.js','text/javascript; charset=utf-8'],'/hero-ct.webp':['hero-ct.webp','image/webp'],'/hero-t.webp':['hero-t.webp','image/webp'],'/theme.js':['theme.js','text/javascript; charset=utf-8'],'/promo.js':['promo.js','text/javascript; charset=utf-8'],'/promo.css':['promo.css','text/css; charset=utf-8'],'/lobby.css':['lobby.css','text/css; charset=utf-8'],...Object.fromEntries(['darryl_royale','ava','ksk','chemhaz','blueberries','gendarm_b','sas_g'].map(f=>['/assets/agents/'+f+'.png',['assets/agents/'+f+'.png','image/png']])),...Object.fromEntries(['Pack','duo1','duo2','duo3'].map(f=>['/assets/banners/'+f+'.png',['assets/banners/'+f+'.png','image/png']])),'/fonts/archivo-latin-var.woff2':['fonts/archivo-latin-var.woff2','font/woff2'],...Object.fromEntries(['mark','reticle','op-ct','op-t','grain'].map(f=>['/assets/'+f+'.svg',['assets/'+f+'.svg','image/svg+xml']])),...Object.fromEntries(['dust2','mirage','inferno','nuke','ancient'].map(f=>['/assets/maps/'+f+'.jpg',['assets/maps/'+f+'.jpg','image/jpeg']])),...Object.fromEntries(['alk-tall-mtavruli','bpg-glaho-web','bpg-glaho-bold','barlow-condensed-latin-600-normal','barlow-condensed-latin-700-normal','inter-latin-400-normal','inter-latin-600-normal'].map(f=>['/fonts/'+f+'.woff2',['fonts/'+f+'.woff2','font/woff2']]))};

// Network-free stand-in for local tests: the server is "ready" at once, results come from /api/mock-result.
// GAME_SERVERS shapes the fake pool too; without it there are two servers that take any format.
function mockProvider(env){
 const live=new Map(), address=slot=>'192.0.2.'+(10+slot)+':27015';
 const pool=env.GAME_SERVERS?parseServers(env).map(({region,slots})=>({region,slots})):[{},{}];
 return {slotCount:pool.length,servers:pool,
  async warm(){return {warm:true}},
  async start({slot,matchId}){const providerId=String(100000000000+live.size+Math.floor(Math.random()*1e9));live.set(slot,providerId);return {providerId,address:address(slot),ready:true}},
  async poll({slot,providerId}){if(live.get(slot)!==providerId)throw new Error('unknown mock match');return {ready:true,address:address(slot),status:'ready'}},
  async stop({slot}){return {stopped:live.delete(slot)}},
 };
}

export function build(env=process.env,{fetcher=fetch,provider:givenProvider,chainClients,cryptoManual=false}={}){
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
 const provider=givenProvider||(mode==='matchzy'?makeMatchZyProvider({env,origin,fetcher}):mockProvider(env));
 // FACEIT levels: with FACEIT_API_KEY, or fixed ones for the local test logins; otherwise off.
 const faceit=env.FACEIT_API_KEY?makeFaceit({key:env.FACEIT_API_KEY,fetcher}):local&&mode==='mock'?fixtureFaceit():null;
 // Without DATABASE_PATH (tests) everything lives in memory and ends with the process.
 // CRYPTO_PAYMENTS=on: real deposits and withdrawals (crypto/), new accounts start at 0.
 const cryptoConfig=parseCryptoConfig(env);
 const store=openStore(env.DATABASE_PATH||':memory:',{startBalance:cryptoConfig?0:START_BALANCE}),ledger=store.ledger;
 checkMoneyMode(store,{crypto:Boolean(cryptoConfig),reset:env.CRYPTO_RESET_TEST_BALANCES==='yes'});
 const crypto=cryptoConfig?makeCryptoService({config:cryptoConfig,store,clients:chainClients}):null;
 if(crypto&&!cryptoManual)crypto.start();
 const signerKey=cryptoConfig?hashed(cryptoConfig.signerToken):null;
 const fromSigner=req=>Boolean(signerKey)&&eq(hashed(String(req.headers.authorization||'').replace(/^Bearer /,'')),signerKey);
 const sessions=new Map(store.sessions().map(x=>[x.token,{id:x.user,expires:x.expires}]));
 const profiles=new Map(store.profiles().map(x=>[x.user,{name:x.name,avatar:x.avatar}]));
 const authFlows=new Map(), nonces=new Map();
 const setProfile=(id,profile)=>{profiles.set(id,profile);store.saveProfile(id,profile);};
 // The newest finished matches, shown on the home page.
 let recent=store.recentResults(8);
 const saveResult=r=>{store.saveResult(r);recent=[r,...recent].slice(0,8);};
 const person=id=>({name:profiles.get(id)?.name||'Player',avatar:profiles.get(id)?.avatar||null});
 admin??=store.meta('admin');
 const mapPool=parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8')));
 const allowCustomMap=env.MAPS_ALLOW_CUSTOM!=='no';
 const colorConfig=parseColorConfig(JSON.parse(readFileSync(new URL('./prize-colors.json',import.meta.url),'utf8')));
 const prizeColor=ms=>colorAt(colorConfig,ms);
 // For the colour guide: what each colour pays.
 const colors=Object.entries(PRIZE_COLORS).map(([key,c])=>({key,label:c.label,times:c.times}));
 const lobby=makeLobby({provider,mapPool,allowCustomMap,slotCount:provider.slotCount||1,faceit,ledger,profiles,admin:()=>admin,timeoutMin:matchTimeoutMin,
  maxOpen:Number(env.MAX_OPEN_TABLES||5000),onResult:saveResult,prizeColor,bots:mode==='mock'?'any':provider.bracketOnOneServer?'bracket':null,prewarm:env.MATCHZY_PREWARM!=='no',idleStopMin:Number(env.SERVER_IDLE_STOP_MINUTES||10)});
 function cookie(req,key){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)}
 function setCookie(name,value,max){return `${name}=${value}; Max-Age=${max}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`}
 // Entries of one map share a lifetime, so the oldest are first: stop at the first one to keep.
 function capMap(map,max){for(const [k,v] of map){if(v.expires>=Date.now()&&map.size<max)break;map.delete(k)}}
 const sessionKey=req=>hashed(cookie(req,'sc_session'));
 function endSession(req){const key=sessionKey(req);sessions.delete(key);store.dropSession(key);}
 function session(req){const x=sessions.get(sessionKey(req));return x?.expires>=Date.now()?x.id:null}
 function login(req,res,id){capMap(sessions,MAX_SESSIONS);endSession(req);const token=random(),expires=Date.now()+8*3600e3;sessions.set(hashed(token),{id,expires});store.saveSession(hashed(token),id,expires);ledger.ensure(id);if(!admin){admin=id;store.setMeta('admin',id);}res.setHeader('Set-Cookie',[setCookie('sc_session',token,8*3600),setCookie('sc_openid','',0)])}
 function reply(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
 function redirect(res,to){res.writeHead(303,{Location:to});res.end()}
 function enforce(req){if(req.headers.origin!==origin||req.headers['x-spin-action']!=='1')throw fail(403,'Request rejected')}
 const AVATAR=/^https:\/\/avatars\.(?:akamai\.|fastly\.|cloudflare\.)?steamstatic\.com\/[\w./-]+$/;
 async function loadProfile(id){
  try{
   const r=await fetcher(`https://steamcommunity.com/profiles/${id}/?xml=1`,{redirect:'follow',signal:AbortSignal.timeout(6000)});
   if(!r.ok)return;
   const xml=(await r.text()).slice(0,200000),pick=tag=>{const open='<'+tag+'><![CDATA[',a=xml.indexOf(open),b=a<0?-1:xml.indexOf(']]></'+tag+'>',a);return a<0||b<0?null:xml.slice(a+open.length,b)};
   const name=String(pick('steamID')||'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,32);
   const avatar=pick('avatarMedium');
   if(name)setProfile(id,{name,avatar:AVATAR.test(avatar||'')?avatar:null});
  }catch{}
 }
 const maps=Object.fromEntries(Object.keys(FORMATS).map(f=>[f,mapPool.filter(m=>m.formats.includes(f)).map(m=>({name:m.name,workshop:/^\d+$/.test(m.map)}))]));
 // The page asks for this every few seconds: answer "nothing changed" when it can, compress when it cannot.
 function sendState(req,res,id){
  const text=JSON.stringify(snapshot(id)),tag='"'+createHash('sha1').update(text).digest('base64url')+'"';
  res.setHeader('ETag',tag);res.setHeader('Vary','Accept-Encoding, Cookie');
  if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end()}
  const headers={'Content-Type':'application/json; charset=utf-8'};
  const gzip=text.length>1400&&/\bgzip\b/.test(req.headers['accept-encoding']||'');
  if(gzip)headers['Content-Encoding']='gzip';
  res.writeHead(200,headers);res.end(gzip?gzipSync(text,{level:1}):text);
 }
 function snapshot(id){
  const f=id?faceit?.peek(id):null;
  return {mode,faceit:Boolean(faceit),regionNames:REGION_NAMES,wallet:crypto?{testnet:cryptoConfig.testnet}:null,me:id?{faceit:f?.status==='ok'?{level:f.level,elo:f.elo}:null,faceitStatus:f?.status??null,id,name:profiles.get(id)?.name||null,avatar:profiles.get(id)?.avatar||null,balance:ledger.balance(id),host:id===admin}:null,
   canSimulate:mode==='mock',formats:FORMATS,kinds:KINDS,colors,nextColor:prizeColor(Date.now()),stake:{min:STAKE_MIN,max:STAKE_MAX},
   maps,allowCustomMap,...lobby.view(id),
   recent:recent.map(r=>({kind:r.kind,format:r.format,color:r.color,stake:r.stake,prize:r.prize,each:r.each,score:r.score,at:r.finishedAt,winners:r.winners.map(person)}))};
 }
 async function body(req){
  const chunks=[];let bytes=0;
  for await(const buf of req){bytes+=buf.length;if(bytes>65536)throw fail(413,'request too large');chunks.push(buf)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail(400,'invalid JSON')}
 }
 // Demo matches (demo.mjs): made-up players keep tables open and fill the results. On by default only on
 // Render in simulation mode; DEMO_MATCHES=on or off decides elsewhere. Never with real payments.
 const demoOn=!cryptoConfig&&mode==='mock'&&(env.DEMO_MATCHES==='on'||(env.DEMO_MATCHES!=='off'&&Boolean(env.RENDER)));
 const demo=demoOn?makeDemo({lobby,store,setProfile,profiles,saveResult}):null;
 const demoTimer=demo?setInterval(()=>demo.refill(),15000).unref():null;
 let polling=false;
 const timer=setInterval(async()=>{if(polling)return;polling=true;try{await lobby.tick()}finally{polling=false}},4000).unref();
 const server=createServer({requestTimeout:12000,headersTimeout:10000,maxHeaderSize:16384},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://avatars.steamstatic.com https://avatars.akamai.steamstatic.com https://avatars.fastly.steamstatic.com https://avatars.cloudflare.steamstatic.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  try{
   const u=new URL(req.url,origin),p=u.pathname,method=req.method,params=u.searchParams,id=session(req);
   if(method==='GET'&&assets[p]){const [file,type]=assets[p];const data=await readFile(new URL('./public/'+file,import.meta.url)).catch(()=>null);
    // a picture that has not been added yet must not be cached as missing
    if(!data)return reply(res,404,{error:'not found'});
    if(!/^text\//.test(type))res.setHeader('Cache-Control','public, max-age=604800');res.writeHead(200,{'Content-Type':type});return res.end(data)}
   if(method==='GET'&&p==='/healthz')return reply(res,200,{ok:true});
   if(method==='GET'&&p==='/api/state')return sendState(req,res,id);
   const sharedTable=p.match(/^\/api\/table\/([\w-]{8,64})$/);
   if(method==='GET'&&sharedTable){const t=lobby.peek(sharedTable[1],id);if(!t)throw fail(404,'That table has started or no longer exists');return reply(res,200,{table:t});}
   if(method==='GET'&&p==='/api/leaderboard'){
    const period=params.get('period')==='all'?'all':'week',mode=['spin','1v1','5v5'].includes(params.get('mode'))?params.get('mode'):'all';
    const since=period==='week'?Date.now()-7*24*3600*1000:0;
    return reply(res,200,{period,mode,rows:store.leaderboard({since,mode,limit:50}).map((x,i)=>({rank:i+1,name:x.name||'Player',avatar:x.avatar,played:x.played,wins:x.wins,net:x.net,me:x.user===id}))});
   }
   if(method==='GET'&&p==='/api/profile'){
    if(!id)throw fail(401,'Sign in with Steam first');
    return reply(res,200,{stats:store.stats(id),matches:store.history(id,30).map(r=>({id:r.tableId.slice(0,8).toUpperCase(),kind:r.kind,format:r.format,stake:r.stake,won:r.won,delta:r.delta,score:r.score,at:r.finishedAt}))});
   }
   // Crypto wallet: the player's deposit address and history; the host's approval queue.
   if(method==='GET'&&p==='/api/wallet'){
    if(!crypto)throw fail(404,'Crypto payments are off');
    if(!id)throw fail(401,'Sign in with Steam first');
    return reply(res,200,{testnet:cryptoConfig.testnet,unitCents:cryptoConfig.unitCents,limits:cryptoConfig.limits,balance:ledger.balance(id),host:id===admin,
     chains:Object.values(cryptoConfig.chains).map(c=>({key:c.key,name:c.name,testnet:c.testnet,tokens:Object.keys(c.tokens),explorer:c.explorer,
      wait:c.finality==='finalized'?'finalized':c.confirmations+' confirmations',error:crypto.status[c.key].error?'Network check failing':null})),
     ...crypto.wallet.player(id)});
   }
   if(method==='GET'&&p==='/api/admin/wallet'){
    if(!crypto)throw fail(404,'Crypto payments are off');
    if(!id||id!==admin)throw fail(403,'Host only');
    return reply(res,200,{...crypto.wallet.admin(),hotWallet:cryptoConfig.hotWallet,coldWallet:cryptoConfig.coldWallet,networks:crypto.status});
   }
   // The signer (crypto/signer.mjs) has its own secret, not a player session.
   if(p.startsWith('/api/signer/')){
    if(!crypto||!fromSigner(req))throw fail(401,'signer token required');
    if(method==='GET'&&p==='/api/signer/withdrawals')return reply(res,200,{withdrawals:crypto.wallet.approved(),hotWallet:cryptoConfig.hotWallet});
    if(method==='GET'&&p==='/api/signer/addresses')return reply(res,200,{addresses:crypto.wallet.addresses(),hotWallet:cryptoConfig.hotWallet});
    if(method==='POST'&&p==='/api/signer/signed'){const b=await body(req);return reply(res,200,await crypto.signed(String(b.id||''),b.signedTx));}
    throw fail(404,'not found');
   }
   if(method==='GET'&&p==='/auth/steam'){
    capMap(authFlows,MAX_AUTH_FLOWS);const state=random(),token=random();const callback=`${origin}/auth/steam/callback?state=${state}`;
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
     capMap(nonces,MAX_NONCES);nonces.set(nonce,{expires:Date.now()+10*60e3});
     if(!open&&!allowed.has(match[1]))return redirect(res,'/?login=denied');
     login(req,res,match[1]);void loadProfile(match[1]);void faceit?.get(match[1]);return redirect(res,'/');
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
    if(local&&p==='/api/test-login'){const {id:given}=await body(req);if(!allowed.has(given))throw fail(403,'denied');login(req,res,given);if(!profiles.has(given))setProfile(given,{name:['s1mple_fan','NaVi_Zura','gio.awp','dato_ct','luka_ak','nika.hs','sandro_ct','beka_t','tornike','levani'][Number(given.slice(-2))-1]||'tester',avatar:null});return reply(res,200,snapshot(given))}
    if(!id)throw fail(401,'Sign in with Steam first');
    if(p==='/api/logout'){endSession(req);res.setHeader('Set-Cookie',setCookie('sc_session','',0));return reply(res,200,snapshot(null))}
    if(p.startsWith('/api/withdraw')||p.startsWith('/api/admin/')){
     if(!crypto)throw fail(404,'Crypto payments are off');
     const b=await body(req);
     if(p==='/api/withdraw'){const w=crypto.wallet.requestWithdrawal(id,{chain:String(b.chain||''),token:String(b.token||''),to:b.to,units:b.units});return reply(res,200,{withdrawal:w,balance:ledger.balance(id)});}
     if(p==='/api/withdraw/cancel'){crypto.wallet.cancelWithdrawal(id,b.id);return reply(res,200,{ok:true,balance:ledger.balance(id)});}
     if(id!==admin)throw fail(403,'Host only');
     if(p==='/api/admin/approve')crypto.wallet.approve(id,b.id);
     else if(p==='/api/admin/reject')crypto.wallet.reject(id,b.id,b.note);
     else if(p==='/api/admin/kyc'){if(!isSteamID(String(b.user||'')))throw fail(400,'user must be a SteamID64');crypto.wallet.setKyc(id,String(b.user),{status:b.status,docNumber:b.docNumber,birthDate:b.birthDate,note:b.note});}
     else throw fail(404,'not found');
     return reply(res,200,crypto.wallet.admin());
    }
    const b=['/api/tables','/api/join','/api/play','/api/mock-result','/api/remove-bot'].includes(p)?await body(req):{};
    // A level limit is checked against a fresh (cached 10 min) FACEIT answer.
    if(faceit&&(p==='/api/tables'||p==='/api/join'||p==='/api/play'))await faceit.get(id);
    if(p==='/api/tables')lobby.create(id,{minLevel:b.minLevel,maxLevel:b.maxLevel,region:typeof b.region==='string'&&b.region?b.region:undefined,kind:b.kind,format:b.format,stake:b.stake,map:typeof b.map==='string'?b.map:undefined,customMap:typeof b.customMap==='string'?b.customMap.slice(0,300):undefined,color:typeof b.color==='string'?b.color:undefined});
    else if(p==='/api/play')lobby.play(id,{kind:b.kind,format:b.format,stake:b.stake});
    else if(p==='/api/join')lobby.join(id,String(b.tableId||''),b.team===0||b.team===1?b.team:undefined);
    else if(p==='/api/leave')lobby.leave(id);
    else if(p==='/api/ready')lobby.ready(id);
    else if(p==='/api/add-bot')lobby.addBot(id);
    else if(p==='/api/remove-bot')lobby.removeBot(id,String(b.botId||''));
    else if(p==='/api/dismiss')lobby.dismiss(id);
    else if(p==='/api/cancel')lobby.cancel(id);
    else if(p==='/api/mock-result'&&mode==='mock')lobby.mockResult(id,b.team);
    else throw fail(404,'not found');
    return reply(res,200,snapshot(id));
   }
   return reply(res,404,{error:'not found'});
  }catch(e){if(!res.headersSent)reply(res,typeof e.code==='number'?e.code:500,{error:typeof e.code==='number'?e.message:'Server error'});else res.end()}
 });
 const sweep=setInterval(()=>store.expireSessions(),3600e3).unref();
 server.on('close',()=>{clearInterval(timer);clearInterval(sweep);clearInterval(demoTimer);crypto?.stop();});
 return {server,origin,local,store,crypto,demo};
}
if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const {server,local}=build({DATABASE_PATH:fileURLToPath(new URL('./data/spincounter.db',import.meta.url)),...process.env});server.listen(Number(process.env.PORT||3000),local?'127.0.0.1':'0.0.0.0',()=>console.log('SpinCounter test lobby listening'));
}
