import {createServer} from 'node:http';
import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeProvider,parseDatHostWebhook} from './provider.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';

const STEAM='https://steamcommunity.com/openid/login';
const NS='http://specs.openid.net/auth/2.0';
const ID=/^\d{17}$/;
const isSteamID=id=>typeof id==='string'&&ID.test(id)&&BigInt(id)>=76561197960265729n&&BigInt(id)<=76561202255233023n;
const random=()=>randomBytes(24).toString('base64url');
const fail=(code,message)=>Object.assign(new Error(message),{code});
const eq=(a,b)=>{const x=Buffer.from(a??''),y=Buffer.from(b??'');return x.length===y.length&&timingSafeEqual(x,y)};
const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/awp.png':['awp.png','image/png'],...Object.fromEntries(['alk-tall-mtavruli','bpg-glaho-web','bpg-glaho-bold','barlow-condensed-latin-600-normal','barlow-condensed-latin-700-normal','inter-latin-400-normal','inter-latin-600-normal'].map(f=>['/fonts/'+f+'.woff2',['fonts/'+f+'.woff2','font/woff2']]))};

export function build(env=process.env,{fetcher=fetch,provider:givenProvider}={}){
 const origin = new URL(env.APP_ORIGIN||env.RENDER_EXTERNAL_URL||'http://127.0.0.1:3000').origin;
 const secure=origin.startsWith('https:');
 const local=env.LOCAL_TEST_LOGIN==='yes' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin) && !env.RENDER && !env.RENDER_EXTERNAL_URL;
 if(!secure&&!local)throw new Error('HTTPS APP_ORIGIN or RENDER_EXTERNAL_URL required (except for explicit loopback tests)');
 const allowed=new Set((env.STEAM_ALLOWLIST||'').split(/[ ,\n]+/).filter(Boolean));
 if(local&&!allowed.size)for(let i=1;i<=4;i++)allowed.add('7656119800000010'+i);
 if([...allowed].some(x=>!isSteamID(x)))throw new Error('STEAM_ALLOWLIST must contain only SteamID64 values');
 // Empty STEAM_ALLOWLIST = any Steam account may sign in.
 const open=allowed.size===0;
 if(env.ADMIN_STEAMID&&!isSteamID(env.ADMIN_STEAMID))throw new Error('ADMIN_STEAMID must be a SteamID64');
 // Host: ADMIN_STEAMID, else first allowlisted ID, else the first person who signs in.
 let admin=env.ADMIN_STEAMID||[...allowed][0]||null;
 if(admin&&!open&&!allowed.has(admin))throw new Error('ADMIN_STEAMID must be allowlisted');
 const mode=env.PROVIDER_MODE||'mock';
 const requiredSeats=env.MATCHZY_SMOKE_TWO_PLAYERS==='yes'&&['mock','matchzy'].includes(mode)?2:4;
 if(!['mock','dathost','matchzy'].includes(mode))throw new Error('Unknown PROVIDER_MODE');
 // One server for four players: semifinal A, then semifinal B, then the final, all on server slot 1.
 const oneServer=requiredSeats===4&&env.MATCHZY_ONE_SERVER==='yes'&&['mock','matchzy'].includes(mode);
 const matchTimeoutMin=Number(env.MATCH_TIMEOUT_MINUTES||60);
 if(!Number.isFinite(matchTimeoutMin)||matchTimeoutMin<10||matchTimeoutMin>240)throw new Error('MATCH_TIMEOUT_MINUTES must be 10-240');
 const provider=givenProvider||(mode==='matchzy'?makeMatchZyProvider({env,origin,fetcher}):makeProvider({mode,env,origin,fetcher}));
 const sessions=new Map(), balances=new Map(), profiles=new Map(), authFlows=new Map(), nonces=new Map();
 const newTable=()=>({id:random(),phase:'open',seats:[],prize:null,matches:[],error:null,startSlots:new Set(),pending:[],cleanup:Promise.resolve(true),uncertain:false,startedAt:0});
 let table=newTable();
 function cookie(req,key){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)}
 function setCookie(name,value,max){return `${name}=${value}; Max-Age=${max}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`}
 function capMap(map,max){for(const [k,v] of map){if(v.expires<Date.now())map.delete(k)}while(map.size>=max)map.delete(map.keys().next().value)}
 function session(req){const x=sessions.get(cookie(req,'sc_session'));return x?.expires>=Date.now()?x.id:null}
 function login(req,res,id){capMap(sessions,300);sessions.delete(cookie(req,'sc_session'));let token=random();sessions.set(token,{id,expires:Date.now()+8*3600e3});if(!balances.has(id))balances.set(id,100);if(!admin)admin=id;res.setHeader('Set-Cookie',[setCookie('sc_session',token,8*3600),setCookie('sc_openid','',0)])}
 function reply(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))}
 function redirect(res,to){res.writeHead(303,{Location:to});res.end()}
 function enforce(req){if(req.headers.origin!==origin||req.headers['x-spin-action']!=='1')throw fail(403,'მოთხოვნა უარყოფილია')}
 function label(id){return profiles.get(id)?.name||'მოთამაშე '+(table.seats.findIndex(s=>s.id===id)+1)}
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
  const index=table.seats.findIndex(x=>x.id===id),self=table.seats[index],match=[...table.matches].reverse().find(x=>x.players.includes(id));
  return {mode,requiredSeats,oneServer,canCancel:id===admin&&['provisioning','playing'].includes(table.phase),canSimulate:mode==='mock'&&id===admin,simMatches:mode==='mock'&&id===admin?table.matches.map(x=>({label:x.label,ready:x.ready,done:x.done})):[],canReset:id===admin&&['complete','error'].includes(table.phase),me:id?{id,name:profiles.get(id)?.name||null,avatar:profiles.get(id)?.avatar||null,balance:balances.get(id)??100,seat:index<0?null:index+1,ready:self?.ready??false}:null,phase:table.phase,
   seats:id?table.seats.map((x,i)=>({label:profiles.get(x.id)?.name||'მოთამაშე '+(i+1),avatar:profiles.get(x.id)?.avatar||null,ready:x.ready,me:x.id===id})):[],prize:id?table.prize:null,
   match:match?{label:match.label,address:match.ready&&!match.done?match.address:null,score:match.score,simulated:mode==='mock',queued:!match.launchedAt,done:match.done,won:match.done?match.winner===id:null}:null,error:id?table.error:null};
 }
 function createMatch(t,label,slot,players){const m={id:random(),label,slot,players,token:random(),providerId:null,address:null,ready:false,done:false,score:null,winner:null,launchedAt:0};t.matches.push(m);return m}
 async function start(t,m){
  t.startSlots.add(m.slot);const out=await provider.start({slot:m.slot,matchId:m.id,players:m.players,webhookToken:m.token});
  if(t.phase==='error')return;
  if(t!==table)return;
  m.providerId=String(out.providerId);
  m.address=out.address??null;m.ready=Boolean(out.ready&&m.address);
  if(m.ready)t.phase='playing';
 }
 function clean(t){if(!provider.stop)return Promise.resolve(true);t.cleanup=Promise.allSettled(t.pending).then(()=>Promise.allSettled([...t.startSlots].map(slot=>provider.stop({slot})))).then(rows=>!t.uncertain&&rows.every(x=>x.status==='fulfilled'));return t.cleanup}
 function launch(t,m){m.launchedAt=Date.now();const work=start(t,m).catch(e=>{if(e.uncertain)t.uncertain=true;throw e;});t.pending.push(work);void work.catch(e=>{console.error('[match] start failed:',String(e?.message||e).slice(0,200));abort(t,startFailure(e));});}
 // Tell the host why the server did not start. Provider messages hold no secrets (HTTP status, state checks only).
 function startFailure(e){
  const msg=String(e?.message||''),code=e?.httpStatus,tail=' სატესტო შენატანები დაბრუნდა.';
  if(code===401||code===403)return 'DatHost-მა email ან პაროლი არ მიიღო (HTTP '+code+'). შეამოწმე DATHOST_EMAIL და DATHOST_PASSWORD Render-ზე.'+tail;
  if(code===404)return 'DatHost-ზე სერვერი ამ ID-ით ვერ მოიძებნა (HTTP 404). შეამოწმე DATHOST_SERVER_1_ID.'+tail;
  if(/must be stopped/.test(msg))return 'DatHost სერვერი უკვე ჩართულია ან ჯერ ირთვება. გააჩერე ის DatHost-ის პანელში და სცადე თავიდან.'+tail;
  if(e?.uncertain)return 'არ ვიცით, ჩაირთო თუ არა DatHost სერვერი. შეამოწმე პანელში და საჭიროებისას გააჩერე.'+tail;
  if(code)return 'DatHost-მა მოთხოვნა უარყო (HTTP '+code+').'+tail;
  return 'სერვერი ვერ ჩაირთო: '+msg.slice(0,140)+tail;
 }
 function abort(t,why='მატჩი ვერ დასრულდა. სატესტო შენატანები დაბრუნდა.'){if(t!==table||!['playing','provisioning'].includes(t.phase))return;t.phase='error';t.error=why;for(const s of t.seats)balances.set(s.id,balances.get(s.id)+10);void clean(t)}
 async function keep(t,m,knownReady=false){
  if(t!==table||m.done||!m.providerId||typeof provider.poll!=='function'||!['playing','provisioning'].includes(t.phase))return;
  const d=await provider.poll({slot:m.slot,providerId:m.providerId,ready:knownReady||m.ready});
  if(t!==table||m.done||!['playing','provisioning'].includes(t.phase))return;
  if(d.ready&&d.address){m.ready=true;m.address=d.address;t.phase='playing'}
  if(d.status==='review'){console.error('[match] needs review: server did not report ready or MatchZy rejected the config');abort(t,m.ready?'MatchZy-ს შედეგი არ დაემთხვა ან შეწყდა. სატესტო შენატანები დაბრუნდა.':'სერვერი 3 წუთში არ გამზადდა ან MatchZy-მ მატჩი ვერ ჩატვირთა. შეამოწმე DatHost-ის კონსოლი (MatchZy დაყენებულია?).'+' სატესტო შენატანები დაბრუნდა.');return}
  if(d.status==='canceled'||d.cancelled||d.canceled){abort(t,'მატჩი გაუქმდა გამარჯვებულის გარეშე. სატესტო შენატანები დაბრუნდა.');return}
  const side=m.players.indexOf(d.winner)+1;
  if(d.status==='finished'&&side>0)finish(t,m,side,Array.isArray(d.scores)?d.scores.join(' : '):null);
 }
 function begin(t){
  if(t.phase!=='open'||t.seats.length!==requiredSeats||!t.seats.every(x=>x.ready))return;
  t.phase='provisioning';t.startedAt=Date.now();t.prize=[25,40,50,60,75,100][randomInt(6)];
  for(const s of t.seats)balances.set(s.id,balances.get(s.id)-10);
  const ids=t.seats.map(s=>s.id);
  if(requiredSeats===2){launch(t,createMatch(t,'1v1 სატესტო მატჩი',1,ids));return;}
  for(const [i,lab] of ['ნახევარფინალი A','ნახევარფინალი B'].entries()){
   const m=createMatch(t,lab,oneServer?1:i+1,ids.slice(i*2,i*2+2));
   if(!oneServer||i===0)launch(t,m);
  }
 }
 function finish(t,m,side,score){
  if(t!==table||!['playing','provisioning'].includes(t.phase)||m.done||![1,2].includes(side))return false;
  m.done=true;m.winner=m.players[side-1];m.score=typeof score==='string'&&/^\d{1,3}\s*:\s*\d{1,3}$/.test(score)?score:label(m.winner);
  if(requiredSeats===2||(t.matches.length===3&&t.matches[2]===m)){
   balances.set(m.winner,balances.get(m.winner)+t.prize);t.phase='complete';void clean(t);
  }else if(oneServer&&t.matches.length===2&&!t.matches[1].launchedAt){
   launch(t,t.matches[1]);
  }else if(t.matches.length===2&&t.matches.every(x=>x.done)){
   const final=createMatch(t,'ფინალი',1,t.matches.map(x=>x.winner));launch(t,final);
  }
  return true;
 }
 async function body(req){
  const chunks=[];let bytes=0;
  for await(const buf of req){bytes+=buf.length;if(bytes>65536)throw fail(413,'request too large');chunks.push(buf)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail(400,'invalid JSON')}
 }
 let polling=false;
 const timer=setInterval(async()=>{
  if(polling)return;const t=table;if(!t.startedAt||!['provisioning','playing'].includes(t.phase))return;
  if(t.matches.some(m=>m.launchedAt&&!m.done&&Date.now()-m.launchedAt>matchTimeoutMin*60e3)){abort(t,'მატჩმა დროის ლიმიტს გადააჭარბა. სატესტო შენატანები დაბრუნდა.');return;}
  polling=true;try{for(const r of await Promise.allSettled(t.matches.map(m=>keep(t,m))))if(r.status==='rejected')console.error('[match] poll failed:',String(r.reason?.message||r.reason).slice(0,200))}finally{polling=false}
 },4500).unref();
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
    const t=table, result=await provider.acceptEvent({authorization:req.headers.authorization,body:await body(req)});
    if(!result?.accepted)throw fail(401,'invalid event');
    const m=t.matches.find(x=>x.providerId===String(result.providerId));
    if(m)await keep(t,m);
    return reply(res,200,{ok:true});
   }
   if(method==='POST'&&p==='/api/dathost/webhook'){
    if(mode!=='dathost')throw fail(404,'not found');
    const auth=String(req.headers.authorization||''),t=table,m=t.matches.find(x=>eq(auth,'Bearer '+x.token));
    if(!m)throw fail(401,'unauthorized');
    const hint=parseDatHostWebhook(await body(req));if(!hint)throw fail(400,'invalid event');
    if(hint.providerId===m.providerId&&['server_ready_for_players','match_ended','match_canceled'].includes(hint.type))await keep(t,m,hint.type==='server_ready_for_players');
    return reply(res,200,{ok:true});
   }
   if(method==='POST'&&p.startsWith('/api/')){
    enforce(req);
    if(local&&p==='/api/test-login'){const {id:given}=await body(req);if(!allowed.has(given))throw fail(403,'denied');login(req,res,given);if(!profiles.has(given))profiles.set(given,{name:['s1mple_fan','NaVi_Zura','gio.awp','dato_ct'][Number(given.slice(-1))-1]||'tester',avatar:null});return reply(res,200,snapshot(given))}
    if(!id)throw fail(401,'ჯერ Steam-ით შედი');
    if(p==='/api/logout'){sessions.delete(cookie(req,'sc_session'));res.setHeader('Set-Cookie',setCookie('sc_session','',0));return reply(res,200,snapshot(null))}
    if(p==='/api/join'){
     if(!table.seats.some(s=>s.id===id)){
      if(table.phase!=='open'||table.seats.length>=requiredSeats)throw fail(409,'მაგიდა დაკავებულია');
      if(balances.get(id)<10)throw fail(409,'სატესტო ქულა არ კმარა');
      table.seats.push({id,ready:false});
     }
    }else if(p==='/api/leave'){
     if(table.phase!=='open')throw fail(409,'მატჩი უკვე დაიწყო');
     table.seats=table.seats.filter(s=>s.id!==id);
    }else if(p==='/api/cancel'){
     if(id!==admin||!['provisioning','playing'].includes(table.phase))throw fail(403,'მხოლოდ მასპინძელს შეუძლია მიმდინარე მატჩის გაუქმება');
     abort(table,'მასპინძელმა მატჩი გააუქმა. სატესტო შენატანები დაბრუნდა.');
    }else if(p==='/api/ready'){
     const s=table.seats.find(x=>x.id===id);if(!s||table.phase!=='open')throw fail(409,'ჯერ მაგიდას შეუერთდი ან დაელოდე');
     s.ready=true;begin(table);
    }else if(p==='/api/reset'){
     if(id!==admin||!['complete','error'].includes(table.phase))throw fail(403,'მხოლოდ მასპინძელს შეუძლია დასრულებული მაგიდის გადატვირთვა');
     const previous=table;if(!(await table.cleanup))throw fail(409,'ჰოსტზე სერვერის გაჩერება ჯერ გადაამოწმე');if(table!==previous)throw fail(409,'უკვე გადაიტვირთა');table=newTable();
    }else if(p==='/api/mock-result'&&mode==='mock'){
     if(id!==admin)throw fail(403,'მხოლოდ მასპინძელი');
     const {label:which,side}=await body(req);const m=table.matches.find(x=>x.label===which);
     if(!m?.ready||!finish(table,m,side,side===1?'13 : 7':'7 : 13'))throw fail(409,'ეს შედეგი ვერ ჩაითვლება');
    }else throw fail(404,'not found');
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
