import {createServer} from 'node:http';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {gzipSync,brotliCompressSync,constants as zlib} from 'node:zlib';
import {readFileSync,statSync} from 'node:fs';
import {isIPv4} from 'node:net';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DEFAULT_WHEEL,parseWheel,wheelMath} from './wheel.mjs';
import {DEFAULT_RISK,parseRisk,levelAverages,assess,BASELINE} from './risk.mjs';
import {makeLeetify,fixtureLeetify} from './leetify.mjs';
import {makeLobby,parseMapPool,mapsFor,FORMATS,KINDS,STAKE_MIN,STAKE_MAX,START_BALANCE,COMMISSION_DEFAULT,COMMISSION_MAX} from './tables.mjs';
import {parseCryptoConfig} from './crypto/config.mjs';
import {makeCryptoService} from './crypto/monitor.mjs';
import {makeAlerts} from './crypto/alerts.mjs';
import {checkMoneyMode} from './crypto/wallet.mjs';
import {parseNowpayments,makeDeposits,SERVICE_FEE,MIN_USD,MAX_USD} from './nowpayments.mjs';
import {makePayouts,OUT_MIN,OUT_MAX} from './payouts.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';
import {makeFaceit,fixtureFaceit} from './faceit.mjs';
import {parseServers,REGION_NAMES} from './servers.mjs';
import {openStore} from './store.mjs';
import {makePromotions,parsePromo,savedPromo} from './promotions.mjs';
import {makePartners,parseProgram} from './partners.mjs';
import {makeDemo} from './demo.mjs';
import {makePlayerKeys} from './playerkey.mjs';
import {makeFriends} from './friends.mjs';
import {makeClips,sendFile} from './clips.mjs';
import {makePacks,parsePacks} from './packs.mjs';
import {makeCups} from './cups.mjs';
import {makeProgress} from './progress.mjs';
import {makeCsboard,fixtureSupplier,fixtureSeller} from './csboard.mjs';
import {makeSkinDeposits,parseSkinDeposits} from './skin-deposits.mjs';
import {makeStatic} from './static.mjs';
import {makeTelemetry} from './telemetry.mjs';
import {parseSecret,verify as verifyCode} from './totp.mjs';

const STEAM='https://steamcommunity.com/openid/login';
const NS='http://specs.openid.net/auth/2.0';
const ID=/^\d{17}$/;
const isSteamID=id=>typeof id==='string'&&ID.test(id)&&BigInt(id)>=76561197960265729n&&BigInt(id)<=76561202255233023n;
const random=()=>randomBytes(24).toString('base64url');
// The database keeps a hash of each session token, never the token itself.
const hashed=token=>createHash('sha256').update(String(token)).digest('base64url');
// Ceilings that keep memory bounded. Past one, the oldest entry is dropped.
const MAX_SESSIONS=200000, MAX_NONCES=100000, LOGIN_MS=8*60e3, BOARD_MS=15e3;
// Where Steam sign-in may send a player back to.
const RETURN_TO=['/','/partners','/partners/dashboard'];
const REPORT_REASONS=['Cheating','Smurfing','Lost on purpose','Toxic behaviour','Offensive name','Other'], REPORTS_PER_DAY=5;
// A hidden page asks for news every 15 seconds, so this covers two missed ones.
const ONLINE_MS=50e3;
const fail=(code,message)=>Object.assign(new Error(message),{code});
const eq=(a,b)=>{const x=Buffer.from(a??''),y=Buffer.from(b??'');return x.length===y.length&&timingSafeEqual(x,y)};
// The files in public/ the server sends, and nothing else: path -> [file, content type].
const TYPES={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp',avif:'image/avif',woff2:'font/woff2'};
const PUBLIC=[
 ...['app','alerts','clips','coin','deposit','levels','lobby-wallet','daily-bonus','lobby-promos','packs','promo','promo-terms','qr','ticker','wallet','partners','partners-dashboard','cups','admin','admin-cups'].map(f=>f+'.js'),
 ...['style','coin','deposit','lobby','lobby-promos','daily-bonus','packs','promo','terms','wallet','dash','partners','partners-dashboard','cups','admin'].map(f=>f+'.css'),
 'logo.svg','hero-ct.webp','hero-t.webp',...['promo/missions','promo/missions-800','promo/ranks','promo/ranks-800'].map(f=>'assets/'+f+'.webp'),...['promo/promo-hero','promo/invite','promo/cup','promo/cup-800','promo/chip-bonus','banners/operator-ember','banners/operator-ember-480'].map(f=>'assets/'+f+'.avif'),
 ...['edge','winter','winter-sm','armory','armory-sm'].map(f=>'assets/cases/'+f+'.webp'),
 ...['duo1','duo2','duo3'].map(f=>'assets/banners/'+f+'.avif'),
 ...['darryl_royale','ava','ksk','chemhaz','blueberries','gendarm_b','sas_g','squad'].map(f=>'assets/agents/'+f+'.avif'),
 ...['pack-orange','pack-violet','pack-teal','packs'].map(f=>'assets/daily/'+f+'.avif'),
 'assets/partners/poster-1v1.avif',
 ...['dust2','mirage','inferno','nuke','ancient','anubis'].map(f=>'assets/maps/'+f+'.avif'),
 ...['archivo-latin-var','archivo-wide-italic','noto-georgian-var'].map(f=>'fonts/'+f+'.woff2'),
];
const assets=Object.fromEntries([['/','index.html'],['/wallet','wallet.html'],['/terms','terms.html'],['/partners','partners.html'],['/partners/dashboard','partners-dashboard.html'],['/admin','admin.html'],...PUBLIC.map(f=>['/'+f,f])].map(([p,f])=>[p,[f,TYPES[f.split('.').pop()]]]));

const PACKS_RAW=JSON.parse(readFileSync(new URL('./packs.json',import.meta.url),'utf8'));
for(const p of PACKS_RAW){
 assets['/assets/cases/'+p.id+'.webp']=['assets/cases/'+p.id+'.webp','image/webp'];
 for(const s of p.skins)if(s.image.startsWith('/'))assets[s.image]=[s.image.slice(1),'image/webp'];
}
// The lobby's style sheets as one file, in the order they build on each other.
const LOBBY_CSS=['style','coin','promo','lobby','lobby-promos','daily-bonus','packs','deposit','cups'].map(f=>f+'.css');
assets['/site.css']=[LOBBY_CSS,TYPES.css];

// The banner partners put in their videos (the 1v1 duel): a preview for the page, and the files to download
// (.mov with a transparent background, .mp4 on green). Made from promo/banner.
const PARTNER_FILES=new Map(),PARTNER_BANNERS=[['1v1','1v1',4.1]].map(([id,name,seconds])=>{
 const add=(file,type,download)=>{const url=new URL('./public/assets/partners/'+file,import.meta.url);let size=0;try{size=statSync(url).size;}catch{return null}
  const path='/assets/partners/'+file;PARTNER_FILES.set(path,{url,size,type,download});return {url:path,size};};
 return {id,name,seconds,preview:add('preview-'+id+'.mp4','video/mp4'),mov:add('spincounter-'+id+'.mov','video/quicktime',true),mp4:add('spincounter-'+id+'.mp4','video/mp4',true)};
});

const PRIVATE_V4=/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;
export function isPrivateIp(ip){
 const a=String(ip).toLowerCase().replace(/^::ffff:/,'');
 return isIPv4(a)?PRIVATE_V4.test(a):a==='::1'||/^f[cd]|^fe[89ab]/.test(a);
}

// Network-free stand-in for local tests: the server is "ready" at once, results come from /api/mock-result.
// GAME_SERVERS shapes the fake pool too; without it there are two servers that take any format.
function mockProvider(env){
 const live=new Map(), address=slot=>'192.0.2.'+(10+slot)+':27015';
 const pool=env.GAME_SERVERS?parseServers(env).map(({region,slots})=>({region,slots})):[{},{}];
 return {slotCount:pool.length,servers:pool,
  async warm(){return {warm:true}},
  async start({slot}){const providerId=String(100000000000+live.size+Math.floor(Math.random()*1e9));live.set(slot,providerId);return {providerId,address:address(slot),ready:true}},
  async poll({slot,providerId}){if(live.get(slot)!==providerId)throw new Error('unknown mock match');return {ready:true,address:address(slot),status:'ready'}},
  async stop({slot}){return {stopped:live.delete(slot)}},
 };
}

export function build(env=process.env,{fetcher:rawFetcher=fetch,provider:givenProvider,chainClients,cryptoManual=false,skinSupplier,skinSeller,cupNow,cupOrder}={}){
 // every call to an outside service goes through this timed fetch (telemetry.mjs)
 const telemetry=makeTelemetry(env,{fetcher:rawFetcher}),fetcher=telemetry.fetch(rawFetcher);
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
 // Host: ADMIN_STEAMID. Only a local test run falls back to the first allowlisted ID;
 // the live site never picks a host by itself (a reset database would hand it to the first visitor).
 if(!local&&!env.ADMIN_STEAMID)throw new Error('ADMIN_STEAMID is required: the SteamID64 of the host, the only account that can open the back office');
 const admin=env.ADMIN_STEAMID||[...allowed][0]||null;
 // Back office second step: a 6-digit authenticator code (ADMIN_TOTP_SECRET, made with node admin-totp.mjs).
 // Without it the back office opens only on a local test run; on the live site it stays locked.
 const totpKey=env.ADMIN_TOTP_SECRET?parseSecret(env.ADMIN_TOTP_SECRET):null;
 const codeFree=!totpKey&&local;
 const unlockMin=Number(env.ADMIN_UNLOCK_MINUTES||30);
 if(!Number.isInteger(unlockMin)||unlockMin<5||unlockMin>240)throw new Error('ADMIN_UNLOCK_MINUTES must be 5-240');
 if(!totpKey&&!local)console.warn('[admin] ADMIN_TOTP_SECRET is not set: the back office stays locked until it is (node admin-totp.mjs)');
 if(admin&&!open&&!allowed.has(admin))throw new Error('ADMIN_STEAMID must be allowlisted');
 const mode=env.PROVIDER_MODE||'mock';
 if(!['mock','matchzy'].includes(mode))throw new Error('Unknown PROVIDER_MODE (use mock or matchzy)');
 const setting=(key,dflt,min,max)=>{const n=Number(env[key]||dflt);if(!Number.isFinite(n)||n<min||n>max)throw new Error(`${key} must be ${min}-${max}`);return n;};
 const matchTimeoutMin=Number(env.MATCH_TIMEOUT_MINUTES||60);
 if(!Number.isFinite(matchTimeoutMin)||matchTimeoutMin<10||matchTimeoutMin>240)throw new Error('MATCH_TIMEOUT_MINUTES must be 10-240');
 const provider=givenProvider||(mode==='matchzy'?makeMatchZyProvider({env,origin,fetcher}):mockProvider(env));
 // FACEIT levels: with FACEIT_API_KEY, or fixed ones for the local test logins; otherwise off.
 const faceit=env.FACEIT_API_KEY?makeFaceit({key:env.FACEIT_API_KEY,fetcher}):local&&mode==='mock'?fixtureFaceit():null;
 // Leetify (match count outside FACEIT) for the "new account" check: with LEETIFY_API_KEY, fixed answers for local test logins.
 const leetify=env.LEETIFY_API_KEY?makeLeetify({key:env.LEETIFY_API_KEY,fetcher}):local&&mode==='mock'?fixtureLeetify():null;
 // Without DATABASE_PATH (tests) everything lives in memory and ends with the process.
 // CRYPTO_PAYMENTS=on: real deposits and withdrawals (crypto/), new accounts start at 0.
 const cryptoConfig=parseCryptoConfig(env),npConfig=parseNowpayments(env,cryptoConfig),skinConfig=parseSkinDeposits(env,npConfig),realMoney=Boolean(cryptoConfig||npConfig);
 const store=openStore(env.DATABASE_URL||env.DATABASE_PATH||':memory:',{startBalance:realMoney?0:START_BALANCE,durable:realMoney,ca:env.DATABASE_CA||null}),ledger=store.ledger;
 checkMoneyMode(store,{crypto:realMoney,reset:env.CRYPTO_RESET_TEST_BALANCES==='yes'});
 // Promotions (promotions.mjs). The salt for linked-account
 // hashes is made once and kept in the database.
 if(!store.meta('promo_salt'))store.setMeta('promo_salt',randomBytes(24).toString('hex'));
 let promoConfig=(()=>{try{const raw=store.meta('promo');return savedPromo(raw?JSON.parse(raw):{});}catch(e){console.error('[config] ignoring saved promo:',e.message);return parsePromo({});}})();
 const promotions=makePromotions({store,salt:store.meta('promo_salt'),config:()=>promoConfig,creator:u=>partners.creatorOf(u)});
 const walletHooks={onDeposit:(u,n)=>promotions.onDeposit(u,n),onWithdrawal:(u,a)=>promotions.note(u,'payout',a),onKyc:(u,h)=>promotions.note(u,'kyc',h)};
 const crypto=cryptoConfig?makeCryptoService({config:cryptoConfig,store,clients:chainClients,notify:makeAlerts(env,{fetcher}).send,hooks:walletHooks}):null;
 if(crypto&&!cryptoManual)crypto.start();
 const deposits=npConfig?makeDeposits({store,config:npConfig,fetcher,callbackUrl:origin+'/api/webhooks/nowpayments',notify:makeAlerts(env).send,onDeposit:walletHooks.onDeposit}):null;
 // Top-ups with CS2 skins, a second way to pay in the same window. Test payments go with made-up skins.
 const skinDeposits=skinConfig?makeSkinDeposits({store,config:skinConfig,fetcher,seller:skinSeller||(skinConfig.test?fixtureSeller(PACKS_RAW):makeCsboard({key:skinConfig.key,fetcher})),notify:makeAlerts(env).send,onDeposit:walletHooks.onDeposit}):null;
 const payouts=npConfig?.withdrawals?makePayouts({store,config:npConfig,fetcher,notify:makeAlerts(env).send,onWithdrawal:walletHooks.onWithdrawal}):null;
 const walletInfo=realMoney?{testnet:cryptoConfig?.testnet??npConfig.sandbox,withdraw:Boolean(payouts||cryptoConfig?.withdrawals),own:Boolean(crypto)}:null; // own: our chains, with a page of their own (/wallet)
 const signerKey=cryptoConfig?hashed(cryptoConfig.signerToken):null;
 const fromSigner=req=>Boolean(signerKey)&&eq(hashed(String(req.headers.authorization||'').replace(/^Bearer /,'')),signerKey);
 const sessions=new Map(store.sessions().map(x=>[x.token,{id:x.user,expires:x.expires}]));
 const profiles=new Map(store.profiles().map(x=>[x.user,{name:x.name,avatar:x.avatar}]));
 const nonces=new Map(), loginKey=randomBytes(32);
 // Nothing is stored for a sign-in that has only started, so a flood of them cannot push out real ones.
 const loginToken=(state,expires)=>`${state}.${expires}.${createHmac('sha256',loginKey).update(state+'.'+expires).digest('base64url')}`;
 const setProfile=(id,profile)=>{profiles.set(id,profile);store.saveProfile(id,profile);};
 // The newest finished matches, shown on the home page.
 // The demo no longer fakes 1v1 duels (demo.mjs): clear any it saved before.
 store.dropDemoResults('classic','1v1');
 let recent=store.recentResults(8);
 const boards=new Map();
 function leaderboard(period,mode){
  const key=period+' '+mode,hit=boards.get(key);
  if(hit&&Date.now()-hit.at<BOARD_MS)return hit.rows;
  const rows=store.leaderboard({since:period==='week'?Date.now()-7*24*3600e3:0,mode,limit:50});
  boards.set(key,{at:Date.now(),rows});return rows;
 }
 // The X Leaderboard: today's ten biggest wheel wins, one per player. A day starts at 00:00 UTC.
 function xBoard(){
  const since=new Date().setUTCHours(0,0,0,0),hit=boards.get('x');
  if(hit?.since===since&&Date.now()-hit.at<BOARD_MS)return hit.rows;
  const rows=store.topSpins(since);
  boards.set('x',{at:Date.now(),since,rows});return rows;
 }
 const saveResult=r=>{store.saveResult(r);boards.clear();if(!r.private)recent=[r,...recent].slice(0,8);};
 const {keyOf,idOf}=makePlayerKeys(store),friends=makeFriends({store}),seen=new Map();
 const person=id=>({name:profiles.get(id)?.name||'Player',avatar:profiles.get(id)?.avatar||null});
 const mapPool=parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8')));
 const allowCustomMap=env.MAPS_ALLOW_CUSTOM!=='no';
 // The wheel and the smurf rules: the operator changes them in the back office; they are kept in the database.
 const readMeta=(key,parse,fallback)=>{try{const raw=store.meta(key);return raw?parse(JSON.parse(raw)):fallback;}catch(e){console.error('[config] ignoring saved',key+':',e.message);return fallback;}};
 let wheel=readMeta('wheel',parseWheel,DEFAULT_WHEEL), riskConfig=readMeta('risk',parseRisk,{...DEFAULT_RISK});
 // The house's share of a 1v1 or 5v5 pot, in whole percent (tables.mjs): also set in the back office.
 const parseCommission=raw=>{const n=Number(raw?.percent);if(!Number.isInteger(n)||n<0||n>COMMISSION_MAX)throw Object.assign(new Error('Commission must be a whole percent from 0 to '+COMMISSION_MAX),{code:400});return n;};
 let commission=readMeta('commission',parseCommission,COMMISSION_DEFAULT);
 // Set before an update: matches that already have their players go on, nobody can start or join another one.
 // Kept in the database, so it is still on after the restart until the host lifts it.
 let paused=store.meta('tables_paused')==='yes';
 // The partner program (partners.mjs): the smallest view count and payout are set in the back office.
 let program=readMeta('partners',parseProgram,parseProgram({}));
 const partners=makePartners({store,fetcher,program:()=>program,linked:(a,b)=>promotions.linked(a,b)});
 // A creator's code, typed in or from a link: for a player who has not topped up yet.
 function useCode(id,code){
  if(!promotions.canUseCode(id))throw fail(409,'A code works before your first top-up only');
  return partners.useCode(id,code);
 }
 // what a creator's code adds to a player's first top-up, in percent
 const playerBonus=()=>promoConfig.creator.on?promoConfig.creator.percent:0;
 const wheelPublic=()=>({segments:wheel.segments.map(x=>({times:x.times,chance:x.weight/100})),top:wheelMath(wheel).top});
 // Bans and flags, kept in memory for every request and in the database for restarts.
 const bans=new Map(store.bans().map(b=>[b.user,b]));
 const flags=new Map();
 const canPlay=(uid,ctx)=>bans.has(uid)?'Your account is banned from matches: '+bans.get(uid).reason
  :cups.busy(uid)||promotions.canPlay(uid,ctx);
 let averages=null,averagesAt=0;
 const avg=()=>{if(!averages||Date.now()-averagesAt>10*60e3){averages=levelAverages(store.levelRows(riskConfig.minMatches),riskConfig.sampleSize);averagesAt=Date.now();}return averages;};
 function banUser(user,{reason,actor,auto}){
  store.ban(user,{reason,actor,auto});bans.set(user,{user,reason,actor,auto,at:Date.now()});
  store.log(actor,auto?'auto-ban':'ban',user,reason);
  lobby.eject(user,'A player was removed from this match.');
  cups.onBan(user);
 }
 // Look at a player's FACEIT and Leetify profiles, apply the smurf rules and remember the outcome.
 // refetch false: use what is cached (after a match, to check the win rate only).
 async function checkPlayer(user,{refetch=true,fresh=false}={}){
  if(!isSteamID(user))return null;
  const [f,l]=refetch?await Promise.all([faceit?.get(user,{fresh})??null,leetify?.get(user,{fresh})??null]):[faceit?.peek(user)??null,leetify?.peek(user)??null];
  const saved=store.check(user);
  if(!f&&!l&&!saved)return null;
  const fc=f??saved?.faceit??null,lc=l??saved?.leetify??null;
  const out=assess({faceit:fc,leetify:lc,site:store.stats(user),avg:avg(),config:riskConfig,reviewed:saved?.reviewed});
  const before=saved?{warning:JSON.stringify(saved.warning),tag:saved.tag}:null;
  store.saveCheck(user,{level:fc?.status==='ok'?fc.level:null,faceit:fc,leetify:lc,warning:out.warning,tag:out.tag});
  flags.set(user,{warning:out.warning,tag:out.tag});
  if((!before||before.warning!==JSON.stringify(out.warning)||before.tag!==out.tag)&&(out.warning||out.tag))store.log('auto','flag',user,[out.warning?.join('; '),out.tag&&'tag: '+out.tag].filter(Boolean).join(' · '));
  if(out.ban&&!bans.has(user))banUser(user,{reason:out.ban,actor:'auto',auto:true});
  return out;
 }
 const flagOf=user=>{if(!flags.has(user)){const c=store.check(user);flags.set(user,c?{warning:c.warning,tag:c.tag}:null);}return flags.get(user);};
 // Cases (packs.mjs): on with test points, and only with SKIN_PACKS=yes once money is real.
 // Real skins leave only with real money, a CSBoard key and SKIN_DELIVERY=yes.
 const packsOn=realMoney?env.SKIN_PACKS==='yes':env.SKIN_PACKS!=='no',delivery=env.SKIN_DELIVERY==='yes';
 if(delivery&&(!packsOn||!cryptoConfig||cryptoConfig.testnet||!env.CSBOARD_API_KEY))throw new Error('SKIN_DELIVERY=yes needs SKIN_PACKS=yes, real payments and CSBOARD_API_KEY');
 // Missions and ranks (progress.mjs) pay in free cases, so they come and go with the cases.
 const cases=parsePacks(PACKS_RAW),progress=packsOn?makeProgress({store,cases,config:()=>promoConfig,rates:()=>({spin:wheelMath(wheel).edge,duel:commission/100})}):null;
 const packs=packsOn?makePacks({store,packs:cases,delivery,free:progress,playerKey:keyOf,supplier:skinSupplier||(local&&env.PACK_PRICES!=='live'?fixtureSupplier(PACKS_RAW):makeCsboard({key:env.CSBOARD_API_KEY||null,fetcher})),
  canOpen:u=>bans.has(u)?'Your account is banned: '+bans.get(u).reason:null}):null;
 const promoView=id=>({...promotions.view(id),...progress?.view(id)});
 const lobby=makeLobby({provider,mapPool,allowCustomMap,slotCount:provider.slotCount||1,faceit,ledger,profiles,admin:()=>admin,timeoutMin:matchTimeoutMin,
  maxOpen:setting('MAX_OPEN_TABLES',5000,1,1e6),onResult:r=>{const edge=wheelMath(wheel).edge;
   store.surely(()=>saveResult(r));
   for(const u of r.players)try{store.surely(()=>promotions.onResult({...r,players:[u]},edge));}catch(e){console.error('[promo] result:',String(e?.message||e).slice(0,200));}
   if(progress)for(const u of r.players)try{store.surely(()=>progress.onResult({...r,players:[u]},edge));}catch(e){console.error('[missions] result:',String(e?.message||e).slice(0,200));}
   for(const u of r.players)try{store.surely(()=>partners.onResult({...r,players:[u]},edge));}catch(e){console.error('[partners] result:',String(e?.message||e).slice(0,200));}
   try{cups.onResult(r);}catch(e){console.error('[cups] result:',String(e?.message||e).slice(0,200));}
   for(const u of r.players)void checkPlayer(u,{refetch:false}).catch(()=>{});},cupsPlay:()=>cups.playing(),wheel:()=>wheel,commission:()=>commission,canPlay,playerKey:keyOf,tag:u=>flagOf(u)?.tag||null,
  readySeconds:setting('READY_SECONDS',90,1,3600),openExpireMin:setting('OPEN_MATCH_MINUTES',45,1,1440),bots:mode==='mock'?'any':provider.bracketOnOneServer?'bracket':null,prewarm:env.MATCHZY_PREWARM!=='no',idleStopMin:setting('SERVER_IDLE_STOP_MINUTES',10,1,1440)});
 // Free 1v1 cups and the Daily Champion (cups.mjs)
 const cups=makeCups({store,lobby,mapPool,person,keyOf,faceit,linkedTo:promotions.linkedTo,banned:u=>bans.has(u),partner:u=>partners.codeOf(u),held:()=>paused,origin,minOut:OUT_MIN,...(cupNow?{now:cupNow}:{}),...(cupOrder?{shuffle:cupOrder}:{})});
 // A creator's cup works like the creator's link: a visitor brings the code along, a player who has not topped up gets it.
 function cupPage(req,res,id,raw){
  const c=cups.open(raw,{user:id,ip:clientIp(req)}),code=cups.creatorCode(c);
  if(code&&!id)res.setHeader('Set-Cookie',setCookie('sc_ref',code,30*86400));
  return c;
 }
 function cookie(req,key){return String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)}
 function setCookie(name,value,max){return `${name}=${value}; Max-Age=${max}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`}
 // Entries of one map share a lifetime, so the oldest are first: stop at the first one to keep.
 function capMap(map,max){for(const [k,v] of map){if(v.expires>=Date.now()&&map.size<max)break;map.delete(k)}}
 const sessionKey=req=>hashed(cookie(req,'sc_session'));
 function endSession(req){const key=sessionKey(req);sessions.delete(key);unlocks.delete(key);store.dropSession(key);}
 // Unlocked back-office sessions: session key -> when the unlock ends (each admin request moves it on).
 const unlocks=new Map(),failed={count:0,since:0,until:0};
 let lastStep=Number(store.meta('totp_last')??-1);
 function unlocked(req){
  if(codeFree)return true;
  const key=sessionKey(req),until=unlocks.get(key);
  if(!until||until<Date.now()){unlocks.delete(key);return false;}
  unlocks.set(key,Date.now()+unlockMin*60e3);return true;
 }
 // Checks an authenticator code: each code works once; 5 wrong ones in 15 minutes lock the back office for 15 minutes.
 function checkCode(code,actor,what){
  if(codeFree)return;
  if(!totpKey)throw fail(503,'The back office is locked until ADMIN_TOTP_SECRET is set on the server (make one with node admin-totp.mjs).');
  const now=Date.now();
  if(failed.until>now)throw fail(429,'Too many wrong codes. Try again in '+Math.ceil((failed.until-now)/60e3)+' min.');
  const step=verifyCode(totpKey,code,{now,after:lastStep});
  if(step===null){
   const reused=verifyCode(totpKey,code,{now})!==null;
   if(now-failed.since>15*60e3){failed.since=now;failed.count=0;}
   if(++failed.count>=5){failed.until=now+15*60e3;failed.count=0;store.log('auto','code-lockout',null,'5 wrong codes: back office locked for 15 min');}
   store.log(actor,'code-failed',null,what);
   throw fail(401,reused?'That code was already used. Wait for the next one.':'Wrong or expired code');
  }
  lastStep=step;store.setMeta('totp_last',String(step));failed.count=0;
 }
 function session(req){const x=sessions.get(sessionKey(req));return x?.expires>=Date.now()?x.id:null}
 // The visitor's address, for the linked-account check only (kept as a salted hash).
 // Read from the right: the entries on the left are whatever the visitor sent. Private ones are the host's own proxies.
 function clientIp(req){const xff=String(req.headers['x-forwarded-for']||'').split(',').map(x=>x.trim()).filter(Boolean);return (env.RENDER||env.TRUST_PROXY==='yes')&&xff.length?xff.findLast(x=>!isPrivateIp(x))||'':req.socket.remoteAddress||'';}
 const loopback=ip=>/^(127\.|::1$|::ffff:127\.)/.test(ip);
 function login(req,res,id){
  capMap(sessions,MAX_SESSIONS);endSession(req);const token=random(),expires=Date.now()+8*3600e3;sessions.set(hashed(token),{id,expires});store.saveSession(hashed(token),id,expires);
  const isNew=!ledger.exists(id);ledger.ensure(id);if(isNew)cups.newcomer(id);
  const ip=clientIp(req);if(ip&&!loopback(ip))promotions.note(id,'ip',ip);
  // arrived through a link (/r/CODE): a creator's code, or a friend's, which only a brand-new account can use
  const ref=cookie(req,'sc_ref');if(ref)try{if(partners.hasCode(ref))useCode(id,ref);else promotions.attach(id,ref,{isNew});}catch(e){if(!e.code)console.error('[promo] code:',e.message);}
  res.setHeader('Set-Cookie',[setCookie('sc_session',token,8*3600),setCookie('sc_openid','',0),...(ref?[setCookie('sc_ref','',0)]:[])]);
 }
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
 const maps=Object.fromEntries(Object.keys(FORMATS).map(f=>[f,mapsFor(mapPool,'classic',f).map(m=>({name:m.name,workshop:/^\d+$/.test(m.map)}))]));
 // The page asks for this every few seconds: answer "nothing changed" when it can, compress when it cannot.
 function sendState(req,res,id){
  if(id){if(seen.size>=MAX_SESSIONS)seen.clear();seen.set(id,Date.now());}
  const text=JSON.stringify(snapshot(id)),tag='"'+createHash('sha1').update(text).digest('base64url')+'"';
  res.setHeader('ETag',tag);res.setHeader('Vary','Accept-Encoding, Cookie');
  if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end()}
  // Brotli at a fast setting (smaller than gzip for the same time), gzip for older browsers
  const headers={'Content-Type':'application/json; charset=utf-8'},ae=req.headers['accept-encoding']||'';
  const enc=text.length<1400?null:/\bbr\b/.test(ae)?'br':/\bgzip\b/.test(ae)?'gzip':null;
  if(enc)headers['Content-Encoding']=enc;
  res.writeHead(200,headers);res.end(enc==='br'?brotliCompressSync(text,{params:{[zlib.BROTLI_PARAM_QUALITY]:4}}):enc?gzipSync(text,{level:1}):text);
 }
 function snapshot(id){
  const f=id?faceit?.peek(id):null;
  const flag=id?flagOf(id):null;
  return {mode,faceit:Boolean(faceit),regionNames:REGION_NAMES,wallet:walletInfo,me:id?{faceit:f?.status==='ok'?{level:f.level,elo:f.elo,nickname:f.nickname||null,url:f.url||null,stats:f.stats||null}:null,faceitStatus:f?.status??null,id,key:keyOf(id),friends:friends.of(id).friends.length,friendAsks:friends.of(id).asks.length,name:profiles.get(id)?.name||null,avatar:profiles.get(id)?.avatar||null,balance:ledger.balance(id),bonus:ledger.bonus(id),host:id===admin,
    warning:flag?.warning||null,tag:flag?.tag||null,banned:bans.get(id)?.reason||null}:null,
   canSimulate:mode==='mock',formats:FORMATS,kinds:KINDS,wheel:wheelPublic(),stake:{min:STAKE_MIN,max:STAKE_MAX},commission,
   maps,allowCustomMap,clips:clips.list,...lobby.view(id),daily:cups.summary(id),cup:cups.call(id),
   recent:recent.filter(r=>r.winners.length).map(r=>({kind:r.kind,format:r.format,times:r.times??null,stake:r.stake,prize:r.prize,each:r.each,score:r.score,at:r.finishedAt,winners:r.winners.map(w=>({...person(w),key:keyOf(w)}))}))};
 }
 // Only someone who shared a table with a player can report them. where: that table.
 function reportState(id,who){
  const table=lobby.tableOf(id),where=isSteamID(who)?(table&&table===lobby.tableOf(who)?table:store.sharedMatch(id,who)):null;
  const today=where?store.reportedSince(id,Date.now()-24*3600e3):[];
  return {allowed:Boolean(where),done:today.includes(who),full:today.length>=REPORTS_PER_DAY,reasons:REPORT_REASONS,where};
 }
 // The player behind a key, for friends and challenges: real accounts only.
 function playerFrom(key){const who=idOf(String(key||''));if(!who||!isSteamID(who)||!profiles.has(who))throw fail(404,'No such player');return who;}
 function friendsView(id){
  const card=who=>({key:keyOf(who),...person(who),level:faceit?.peek(who)?.level??null}),{friends:list,asks}=friends.of(id);
  const status=who=>lobby.playing(who)?'playing':Date.now()-(seen.get(who)||0)<ONLINE_MS?'online':'offline',order=['online','playing','offline'];
  return {friends:list.map(who=>({...card(who),status:status(who)})).sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)||a.name.localeCompare(b.name)),asks:asks.slice(0,50).map(card)};
 }
 function report(id,b){
  const who=idOf(String(b.player||''));if(!who||!profiles.has(who))throw fail(404,'No such player');
  if(who===id)throw fail(400,'You cannot report yourself');
  const s=reportState(id,who);
  if(!s.allowed)throw fail(403,'You can only report players you shared a match with');
  if(s.done)throw fail(409,'You already reported this player today');
  if(s.full)throw fail(429,'You can send '+REPORTS_PER_DAY+' reports a day. Try again tomorrow.');
  if(!REPORT_REASONS.includes(b.reason))throw fail(400,'Choose a reason');
  store.saveReport({reporter:id,target:who,reason:b.reason,note:String(b.note||'').replace(/\s+/g,' ').trim().slice(0,300),tableId:s.where});
 }
 async function rawBody(req){
  const chunks=[];let bytes=0;
  for await(const buf of req){bytes+=buf.length;if(bytes>65536)throw fail(413,'request too large');chunks.push(buf)}
  return Buffer.concat(chunks);
 }
 async function body(req){const raw=await rawBody(req);try{return JSON.parse(raw.toString('utf8'))}catch{throw fail(400,'invalid JSON')}}
 // Demo matches (demo.mjs): made-up players keep tables open and fill the results. On by default only on
 // Render in simulation mode; DEMO_MATCHES=on or off decides elsewhere. Never with real payments.
 const demoOn=!realMoney&&mode==='mock'&&(env.DEMO_MATCHES==='on'||(env.DEMO_MATCHES!=='off'&&Boolean(env.RENDER)));
 const demo=demoOn?makeDemo({lobby,store,setProfile,profiles,saveResult}):null;
 const demoTimer=demo?setInterval(()=>{try{demo.refill();}catch(e){console.error('[demo]',String(e?.message||e).slice(0,200));}},15000).unref():null;
 const clips=makeClips();
 const files=makeStatic(new URL('./public/',import.meta.url),assets,{fresh:local});
 const packTick=()=>packs?.tick().catch(e=>console.error('[packs]',String(e?.message||e).slice(0,200)));
 void packTick();
 const packTimer=packs?setInterval(packTick,60e3).unref():null;
 const payoutTimer=payouts?setInterval(()=>void payouts.follow().catch(e=>console.error('[withdrawals] follow',String(e?.message||e).slice(0,200))),30e3).unref():null;
 const depositTimer=deposits?setInterval(()=>void Promise.all([deposits.follow(),deposits.refresh()]).catch(e=>console.error('[deposits] follow',String(e?.message||e).slice(0,200))),30e3).unref():null;
 void skinDeposits?.refresh();
 const skinTimer=skinDeposits?setInterval(()=>void skinDeposits.follow().catch(e=>console.error('[skins] follow',String(e?.message||e).slice(0,200))),30e3).unref():null;
 let polling=false;
 const timer=setInterval(async()=>{if(polling)return;polling=true;try{store.flush();try{cups.tick();}catch(e){console.error('[cups] tick:',String(e?.message||e).slice(0,200));}await lobby.tick()}catch(e){console.error('[lobby] tick:',String(e?.message||e).slice(0,200))}finally{polling=false}},4000).unref();
 // Route names for the timings: IDs and codes taken out, so the numbers add up per route.
 function routeName(req){
  const p=String(req.url||'').split('?')[0];
  const name=assets[p]?'static':p.startsWith('/assets/clips/')?'/assets/clips/:file':p.startsWith('/assets/partners/')?'/assets/partners/:file':/^\/api\/table\/[^/]+$/.test(p)?'/api/table/:id'
   :/^\/api\/cup\/[^/]+$/.test(p)?'/api/cup/:code':/^\/cup\/[^/]+$/.test(p)?'/cup/:code':/^\/api\/player\/[^/]+$/.test(p)?'/api/player/:key':/^\/api\/party\/[^/]+$/.test(p)?'/api/party/:code':/^\/r\/[^/]+$/.test(p)?'/r/:code':/^\/api\/matchzy\/config\//.test(p)?'/api/matchzy/config/:id'
   :/^\/(api|auth)\/[\w/-]{1,60}$/.test(p)||p==='/healthz'||p==='/promotions'?p:'(other)';
  return req.method+' '+name;
 }
 const server=createServer({requestTimeout:12000,headersTimeout:10000,maxHeaderSize:16384},(req,res)=>telemetry.handle(req,res,routeName(req),async()=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://avatars.steamstatic.com https://avatars.akamai.steamstatic.com https://avatars.fastly.steamstatic.com https://avatars.cloudflare.steamstatic.com https://community.fastly.steamstatic.com https://community.akamai.steamstatic.com https://community.cloudflare.steamstatic.com https://community.steamstatic.com https://cdn.cs2c.app; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');if(secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
  try{
   const u=new URL(req.url,origin),p=u.pathname,method=req.method,params=u.searchParams,id=session(req);
   // The back office: anyone but the signed-in host gets the same answer as a page that does not exist,
   // so a scan cannot tell it is there. The host then needs an authenticator code (unlock) for the data.
   if(['/admin','/admin.js','/admin-cups.js','/admin.css'].includes(p)||p.startsWith('/api/admin/')){
    if(!id||id!==admin)return reply(res,404,{error:'not found'});
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    if(p.startsWith('/api/admin/')&&p!=='/api/admin/unlock'&&p!=='/api/admin/lock'&&!unlocked(req))throw fail(401,'Enter your authenticator code to unlock the back office');
   }
   if(method==='GET'&&assets[p]){const [file,type]=assets[p];if(files.serve(req,res,file,type,{owner:p.startsWith('/admin')}))return;return reply(res,404,{error:'not found'});}
   if((method==='GET'||method==='HEAD')&&p.startsWith('/assets/clips/')){if(clips.serve(req,res,p))return;return reply(res,404,{error:'not found'});}
   if((method==='GET'||method==='HEAD')&&PARTNER_FILES.has(p)){
    const f=PARTNER_FILES.get(p);if(f.download)res.setHeader('Content-Disposition','attachment; filename="'+p.split('/').pop()+'"');
    return sendFile(req,res,f);
   }
   if(method==='GET'&&p==='/api/partners')return reply(res,200,{program,playerBonus:playerBonus(),banners:PARTNER_BANNERS,me:id?{...person(id),status:partners.status(id)}:null});
   if(method==='GET'&&p==='/api/partners/me'){if(!id)throw fail(401,'Sign in with Steam first');return reply(res,200,{me:person(id),program,playerBonus:playerBonus(),...partners.view(id)});}
   if(method==='GET'&&p==='/healthz'){try{store.ping();}catch{return reply(res,503,{ok:false});}return reply(res,200,{ok:true});}
   // A referral link: remember the code for 30 days, then the lobby.
   const refLink=p.match(/^\/r\/([A-Za-z0-9]{4,12})$/);
   if(method==='GET'&&refLink){res.setHeader('Set-Cookie',setCookie('sc_ref',refLink[1].toUpperCase(),30*86400));return redirect(res,'/');}
   if(method==='GET'&&p==='/api/packs'){if(!packs)throw fail(404,'Cases are off');return reply(res,200,{...packs.view(id),balance:id?ledger.balance(id):null,wallet:realMoney});}
   if(method==='GET'&&p==='/api/drops'){if(!packs)throw fail(404,'Cases are off');return reply(res,200,{drops:packs.drops()});}
   if(method==='GET'&&p==='/api/promo')return reply(res,200,{...(id?{signedIn:true,...promoView(id)}:{...promotions.publicView(),...progress?.view()}),realMoney});
   if(method==='GET'&&p==='/promotions')return redirect(res,'/#/promotions');
   // A cup link opens the cup in the lobby. The answer is the same for every code, so it says nothing about which ones exist.
   const cupLink=p.match(/^\/cup\/([A-Za-z0-9]{1,12})$/);
   if(method==='GET'&&cupLink){const back=params.get('login');return redirect(res,(['failed','denied'].includes(back)?'/?login='+back:'/')+'#/cup/'+cupLink[1].toUpperCase());}
   const cupData=p.match(/^\/api\/cup\/([A-Za-z0-9]{1,12})$/);
   if(method==='GET'&&cupData)return reply(res,200,cups.page(cupPage(req,res,id,cupData[1]),id));
   if(method==='GET'&&p==='/api/state')return sendState(req,res,id);
   const sharedTable=p.match(/^\/api\/table\/([\w-]{8,64})$/);
   if(method==='GET'&&sharedTable){const t=lobby.peek(sharedTable[1],id);if(!t)throw fail(404,'That table has started or no longer exists');return reply(res,200,{table:t});}
   // A party invite link: who is in the party, before joining it.
   const sharedParty=p.match(/^\/api\/party\/([A-Za-z0-9]{4,8})$/);
   if(method==='GET'&&sharedParty){const x=lobby.partyPeek(sharedParty[1]);if(!x)throw fail(404,'No party with that code');return reply(res,200,{party:x});}
   if(method==='GET'&&p==='/api/leaderboard'){
    const period=params.get('period')==='all'?'all':'week',mode=['spin','1v1','5v5'].includes(params.get('mode'))?params.get('mode'):'all';
    return reply(res,200,{period,mode,rows:leaderboard(period,mode).map((x,i)=>({rank:i+1,key:keyOf(x.user),name:x.name||'Player',avatar:x.avatar,played:x.played,wins:x.wins,net:x.net,me:x.user===id}))});
   }
   if(method==='GET'&&p==='/api/x-leaderboard')return reply(res,200,{rows:xBoard().map((x,i)=>({rank:i+1,key:keyOf(x.user),name:x.name||'Player',avatar:x.avatar,times:x.times,won:x.won,me:x.user===id}))});
   const playerPage=p.match(/^\/api\/player\/([\w-]{22})$/);
   if(method==='GET'&&playerPage){
    const who=idOf(playerPage[1]);if(!who||!profiles.has(who))throw fail(404,'No such player');
    const f=faceit?.peek(who),{played,wins}=store.stats(who);
    return reply(res,200,{...person(who),me:who===id,level:f?.status==='ok'?f.level:store.check(who)?.level??null,tag:flagOf(who)?.tag||null,played,wins,
     matches:store.history(who,10).map(r=>({kind:r.kind,format:r.format,won:r.won,score:r.score,at:r.finishedAt})),friend:id&&id!==who&&isSteamID(who)?friends.state(id,who):null,report:id&&id!==who?reportState(id,who):null});
   }
   if(method==='GET'&&p==='/api/friends'){if(!id)throw fail(401,'Sign in with Steam first');return reply(res,200,friendsView(id));}
   if(method==='GET'&&p==='/api/profile'){
    if(!id)throw fail(401,'Sign in with Steam first');
    return reply(res,200,{stats:store.stats(id),matches:store.history(id,30).map(r=>({id:r.tableId.slice(0,8).toUpperCase(),kind:r.kind,format:r.format,stake:r.stake,won:r.won,delta:r.delta,score:r.score,at:r.finishedAt}))});
   }
   // Crypto wallet: the player's deposit address and history; the host's approval queue.
   if(method==='GET'&&p==='/api/wallet'){
    if(!crypto)throw fail(404,'Crypto payments are off');
    if(!id)throw fail(401,'Sign in with Steam first');
    const mine=crypto.wallet.player(id),at=Object.fromEntries(mine.networks.map(n=>[n.key,n]));
    return reply(res,200,{testnet:cryptoConfig.testnet,canWithdraw:cryptoConfig.withdrawals,unitCents:cryptoConfig.unitCents,limits:cryptoConfig.limits,balance:ledger.balance(id),host:id===admin,prices:crypto.prices.view(),
     chains:Object.values(cryptoConfig.chains).map(c=>({key:c.key,family:c.family,name:c.name,testnet:c.testnet,tokens:Object.keys(c.tokens),explorer:c.explorer,
      priced:Object.fromEntries(Object.values(c.tokens).filter(t=>t.price).map(t=>[t.symbol,t.price])),address:at[c.key].address,fee:at[c.key].fee,
      wait:c.family==='tron'?'about a minute (solidified)':c.finality==='finalized'?'finalized':c.confirmations+' confirmations',error:crypto.status[c.key].error?'Network check failing':null})),
     ...mine,bonus:ledger.bonus(id)});
   }
   if(method==='GET'&&p==='/api/withdrawals'){
    if(!payouts)throw fail(404,'Withdrawals are off');
    if(!id)throw fail(401,'Sign in first');
    return reply(res,200,{min:OUT_MIN,max:OUT_MAX,balance:ledger.balance(id),coins:await payouts.coins(),withdrawals:payouts.mine(id)});
   }
   if(method==='GET'&&p==='/api/deposits'){
    if(!deposits)throw fail(404,'Deposits are off');
    if(!id)throw fail(401,'Sign in with Steam first');
    if(params.has('watch')){deposits.watch(id,params.get('watch'));void skinDeposits?.watch(id,params.get('watch'));} // the next poll shows what it finds
    return reply(res,200,{sandbox:npConfig.sandbox,min:MIN_USD,max:MAX_USD,coins:deposits.coins(),serviceFee:SERVICE_FEE,balance:ledger.balance(id),canWithdraw:Boolean(payouts||cryptoConfig?.withdrawals),skins:skinDeposits?.info(id)??null,
     deposits:[...deposits.mine(id),...(skinDeposits?.mine(id)??[])].sort((a,b)=>b.at-a.at)});
   }
   if(method==='GET'&&p==='/api/admin/wallet'){
    if(!crypto)throw fail(404,'Crypto payments are off');
    if(!id||id!==admin)throw fail(403,'Host only');
    return reply(res,200,{...crypto.wallet.admin(),codeRequired:!codeFree,hotWallet:cryptoConfig.hotWallet,hot:Object.fromEntries(Object.values(cryptoConfig.chains).map(c=>[c.key,c.hot])),coldWallet:cryptoConfig.coldWallet,
     networks:crypto.status,prices:crypto.prices.view(),priceError:crypto.priceError()});
   }
   // Back office (host only): money, matches, players and the smurf checks.
   if(method==='GET'&&p.startsWith('/api/admin/')&&p!=='/api/admin/wallet'){
    if(!id||id!==admin)throw fail(403,'Host only');
    if(p==='/api/admin/overview'){
     const day=24*3600e3,at=Date.now(),today=at-at%day;
     // whole days (UTC), today included, so a period and the bars of its days add up to the same
     const periods={today,week:today-6*day,month:today-29*day,all:0},net=new Map(store.houseDays(periods.month).map(d=>[d.day,d.net]));
     return reply(res,200,{periods:Object.fromEntries(Object.entries(periods).map(([k,since])=>[k,store.overview(since)])),
      days:Array.from({length:30},(_,i)=>{const at=periods.month+i*day;return {at,net:net.get(at/day)||0};}),skinsWaiting:packs?packs.requests().filter(r=>r.status==='asked').length:0,
      wheel:{...wheel,...wheelMath(wheel)},commission,commissionMax:COMMISSION_MAX,risk:riskConfig,flags:store.flagCounts(),reports:store.openReports(),paused,lobby:lobby.adminView(),partnersWaiting:partners.waiting(),mode,crypto:Boolean(crypto),deposits:Boolean(deposits),withdrawals:payouts?.waiting()??null,
      sources:{faceit:faceit?(env.FACEIT_API_KEY?'live':'fixture'):'off',leetify:leetify?(env.LEETIFY_API_KEY?'live':'fixture'):'off'},
      averages:avg(),baseline:BASELINE,codeRequired:!codeFree,unlockMinutes:unlockMin});
    }
    if(p==='/api/admin/players'){
     const filter=['all','flagged','banned'].includes(params.get('filter'))?params.get('filter'):'all';
     return reply(res,200,{players:store.players({q:String(params.get('q')||'').slice(0,40),filter,limit:200})});
    }
    if(p==='/api/admin/reports')return reply(res,200,{reports:store.reports()});
    if(p==='/api/admin/player'){
     const user=String(params.get('id')||'');if(!isSteamID(user))throw fail(400,'id must be a SteamID64');
     const c=store.check(user),level=c?.faceit?.status==='ok'?c.faceit.level:null;
     return reply(res,200,{user,profile:person(user),balance:ledger.balance(user),stats:store.stats(user),check:c,average:level?avg()[level]:null,
      ban:bans.get(user)||null,table:lobby.tableOf(user),history:store.history(user,20).map(r=>({id:r.tableId.slice(0,8).toUpperCase(),kind:r.kind,format:r.format,stake:r.stake,won:r.won,delta:r.delta,times:r.times,at:r.finishedAt})),
      ledger:store.ledgerFor(user,30),bonusLedger:store.bonusFor(user,20),promo:promotions.playerAdmin(user),log:store.logs(30,user),reports:store.reports(user,20)});
    }
    if(p==='/api/admin/partners')return reply(res,200,partners.adminView());
    if(p==='/api/admin/cups')return reply(res,200,{...cups.adminView(),paused,partners:partners.adminView().partners.filter(x=>partners.codeOf(x.user)).map(x=>({user:x.user,...person(x.user),...partners.codeOf(x.user)}))});
    if(p==='/api/admin/cup')return reply(res,200,cups.adminOne(String(params.get('id')||'')));
    if(p==='/api/admin/cups/plan')return reply(res,200,cups.plan({size:params.get('size'),firstTo:params.get('firstTo'),region:params.get('region')||'',extra:params.get('extra')==='1'}));
    if(p==='/api/admin/skins')return reply(res,200,{on:Boolean(packs),delivery,codeRequired:!codeFree,skins:packs?packs.requests():[],funds:packs&&env.CSBOARD_API_KEY?await packs.funds():null});
    if(p==='/api/admin/withdrawals'){if(!payouts)throw fail(404,'Withdrawals are off');return reply(res,200,{codeRequired:!codeFree,auto:payouts.auto,withdrawals:(await payouts.admin()).map(w=>({...w,player:person(w.user).name,banned:bans.has(w.user)}))});}
    if(p==='/api/admin/deposits'){if(!deposits)throw fail(404,'Deposits are off');return reply(res,200,{deposits:[...deposits.admin(),...(skinDeposits?.admin()??[])].sort((a,b)=>Boolean(b.review)-Boolean(a.review)||b.at-a.at).map(d=>({...d,player:person(d.user).name})),skins:skinDeposits?.state()??null});}
    if(p==='/api/admin/log')return reply(res,200,{log:store.logs(200)});
    if(p==='/api/admin/speed')return reply(res,200,telemetry.view());
    if(p==='/api/admin/promo')return reply(res,200,{...promotions.adminView(),edge:wheelMath(wheel).edge,codeRequired:!codeFree});
    throw fail(404,'not found');
   }
   // The signer (crypto/signer.mjs) has its own secret, not a player session.
   if(p.startsWith('/api/signer/')){
    if(!crypto||!fromSigner(req))throw fail(401,'signer token required');
    const hot=Object.fromEntries(Object.values(cryptoConfig.chains).map(c=>[c.key,c.hot]));
    if(method==='GET'&&p==='/api/signer/withdrawals')return reply(res,200,{withdrawals:crypto.wallet.approved(),hotWallet:cryptoConfig.hotWallet,hot});
    // ?chain=bitcoin: that network's deposit addresses (all EVM networks share one list)
    if(method==='GET'&&p==='/api/signer/addresses'){const c=cryptoConfig.chains[params.get('chain')||'']||Object.values(cryptoConfig.chains).find(x=>x.family==='evm');if(!c)throw fail(400,'unknown chain');return reply(res,200,{addresses:crypto.wallet.addresses(c.addrKey),hotWallet:c.hot,hot});}
    if(method==='POST'&&p==='/api/signer/signed'){const b=await body(req);return reply(res,200,await crypto.signed(String(b.id||''),b.signedTx));}
    throw fail(404,'not found');
   }
   if(method==='GET'&&p==='/auth/steam'){
    // next: the page to return to, after the signed state: its number in RETURN_TO (the partner pages), or c- and a cup's code
    const back=String(params.get('next')||''),next=RETURN_TO.indexOf(back),cup=back.match(/^\/cup\/([A-Za-z0-9]{1,12})$/)?.[1],state=random()+(next>0?'~'+next:cup?'~c-'+cup.toUpperCase():''),token=loginToken(state,Date.now()+LOGIN_MS),callback=`${origin}/auth/steam/callback?state=${state}`;
    const steam=new URL(STEAM); for(const [k,v] of Object.entries({ns:NS,mode:'checkid_setup',return_to:callback,realm:origin+'/',claimed_id:NS+'/identifier_select',identity:NS+'/identifier_select'}))steam.searchParams.set('openid.'+k,v);
    res.setHeader('Set-Cookie',setCookie('sc_openid',token,LOGIN_MS/1000));return redirect(res,steam.toString());
   }
   if(method==='GET'&&p==='/auth/steam/callback'){
    const state=String(params.get('state')||''),place=state.split('~')[1]||'',next=RETURN_TO[place]||(/^c-[A-Z0-9]{1,12}$/.test(place)?'/cup/'+place.slice(2):'/'),given=String(cookie(req,'sc_openid')||''),expires=Number(given.split('.')[1]);
    try{
     if(!state||!(expires>=Date.now())||!eq(given,loginToken(state,expires)))throw Error();
     const keys=[...params.keys()].filter(k=>k.startsWith('openid.'));
     if(new Set(keys).size!==keys.length)throw Error();
     const k=n=>params.get('openid.'+n),match=k('claimed_id')?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/);
     const signed=new Set((k('signed')||'').split(','));
     const nonce=k('response_nonce'),nonceMs=Date.parse(nonce?.slice(0,20)??'');
     if(k('ns')!==NS||k('mode')!=='id_res'||k('op_endpoint')!==STEAM||k('return_to')!==`${origin}/auth/steam/callback?state=${state}`||k('identity')!==k('claimed_id')||!match||!isSteamID(match[1])||!nonce||Math.abs(Date.now()-nonceMs)>10*60e3||!Number.isFinite(nonceMs)||nonces.has(nonce)||!['op_endpoint','claimed_id','identity','return_to','response_nonce','assoc_handle'].every(x=>signed.has(x)))throw Error();
     const verify=new URLSearchParams(keys.map(x=>[x,params.get(x)]));verify.set('openid.mode','check_authentication');
     const checked=await fetcher(STEAM,{method:'POST',body:verify,redirect:'error',signal:AbortSignal.timeout(8000)});
     if(!checked.ok||!(await checked.text()).split(/\r?\n/).includes('is_valid:true')||nonces.has(nonce))throw Error();
     capMap(nonces,MAX_NONCES);nonces.set(nonce,{expires:Date.now()+10*60e3});
     if(!open&&!allowed.has(match[1]))return redirect(res,next+'?login=denied');
     login(req,res,match[1]);void loadProfile(match[1]);void checkPlayer(match[1]).catch(()=>{});return redirect(res,next);
    }catch{return redirect(res,next+'?login=failed')}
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
   if(method==='POST'&&p==='/api/webhooks/csboard'){
    if(!skinDeposits)throw fail(404,'not found');
    await skinDeposits.webhook(await rawBody(req),req.headers['x-csboard-signature']);
    return reply(res,200,{ok:true});
   }
   if(method==='POST'&&p==='/api/webhooks/nowpayments'){
    if(!deposits)throw fail(404,'not found');
    await deposits.webhook(await body(req),req.headers['x-nowpayments-sig']);
    return reply(res,200,{ok:true});
   }
   if(method==='POST'&&p.startsWith('/api/')){
    enforce(req);
    if(local&&p==='/api/test-login'){const {id:given}=await body(req);if(!allowed.has(given))throw fail(403,'denied');login(req,res,given);void checkPlayer(given).catch(()=>{});if(!profiles.has(given))setProfile(given,{name:['s1mple_fan','NaVi_Zura','gio.awp','dato_ct','luka_ak','nika.hs','sandro_ct','beka_t','tornike','levani'][Number(given.slice(-2))-1]||'tester',avatar:null});return reply(res,200,snapshot(given))}
    if(!id)throw fail(401,'Sign in with Steam first');
    if(p==='/api/logout'){endSession(req);res.setHeader('Set-Cookie',setCookie('sc_session','',0));return reply(res,200,snapshot(null))}
    if(p==='/api/admin/unlock'){
     const b=await body(req);checkCode(b.code,id,'unlock');
     unlocks.set(sessionKey(req),Date.now()+unlockMin*60e3);store.log(id,'unlock',null,'for '+unlockMin+' min');
     return reply(res,200,{ok:true,minutes:unlockMin});
    }
    if(p==='/api/admin/lock'){unlocks.delete(sessionKey(req));return reply(res,200,{ok:true});}
    // Partner program: apply, add videos, payout address
    if(p.startsWith('/api/partners/')){
     const b=await body(req);
     const out=p==='/api/partners/apply'?partners.apply(id,b):p==='/api/partners/video'?await partners.addVideo(id,b.url):p==='/api/partners/video/remove'?partners.removeVideo(id,b.id):p==='/api/partners/address'?partners.setAddress(id,b.address):null;
     if(!out)throw fail(404,'not found');
     return reply(res,200,{me:person(id),program,playerBonus:playerBonus(),...out});
    }
    // Cups: sign up, check in, leave
    if(p.startsWith('/api/cup/')){
     const act=p.slice('/api/cup/'.length);if(!['signup','checkin','leave'].includes(act))throw fail(404,'not found');
     const c=cupPage(req,res,id,(await body(req)).code);
     if(act==='leave')cups.signOff(c,id);
     else{
      if(c.cfg.levels&&faceit)await faceit.get(id);
      if(act==='checkin')cups.checkIn(c,id);
      else{cups.signUp(c,id);const code=cups.creatorCode(c);if(code&&promotions.canUseCode(id))try{useCode(id,code);}catch(e){if(!e.code)throw e;}}
     }
     return reply(res,200,cups.page(c,id));
    }
    if(p.startsWith('/api/admin/cups/')){
     if(id!==admin)throw fail(403,'Host only');
     const b=await body(req),act=p.slice('/api/admin/cups/'.length),cup=String(b.id||''),user=String(b.user||'');let open=cup;
     if(act==='save')open=cups.save(id,b);
     else if(act==='open')cups.publish(id,cup);
     else if(act==='pause')cups.pause(id,cup,b.on===true);
     else if(act==='cancel')cups.cancel(id,cup,b.reason);
     else if(act==='remove')cups.remove(id,cup,user);
     else if(act==='move-up')cups.moveUp(id,cup,user);
     else if(act==='replay')cups.replay(id,cup,b.match);
     else if(act==='result')cups.setResult(id,cup,b.match,user,b.reason);
     else if(act==='daily'){cups.saveDaily(id,b);open=null;}
     else if(act==='skip'){cups.skipDay(id,String(b.day||''),b.on===true);open=null;}
     else throw fail(404,'not found');
     return reply(res,200,open?cups.adminOne(open):{ok:true});
    }
    if(p.startsWith('/api/admin/partners/')){
     if(id!==admin)throw fail(403,'Host only');
     const b=await body(req);
     if(p==='/api/admin/partners/decide')partners.decide(id,String(b.user||''),b);
     else if(p==='/api/admin/partners/count')partners.count(id,b.id,b.views);
     else if(p==='/api/admin/partners/decline-video')partners.declineVideo(id,b.id,b.note);
     else if(p==='/api/admin/partners/pay')partners.pay(id,String(b.user||''),b);
     else if(p==='/api/admin/partners/program'){const next=parseProgram(b);store.setMeta('partners',JSON.stringify(next));program=next;store.log(id,'partner-program',null,JSON.stringify(next));}
     else throw fail(404,'not found');
     return reply(res,200,partners.adminView());
    }
    if(p.startsWith('/api/packs/')){
     if(!packs)throw fail(404,'Cases are off');
     const b=await body(req);let out={};
     if(p==='/api/packs/open')out=packs.open(id,{pack:b.pack,rev:b.rev,next:b.next,count:b.count,gift:b.gift===true});
     else if(p==='/api/packs/sell')out=packs.sell(id,b.ids??b.id);
     else if(p==='/api/packs/send')packs.send(id,b.id,b.tradeUrl);
     else if(p==='/api/packs/cancel')packs.cancelSend(id,b.id);
     else throw fail(404,'not found');
     return reply(res,200,{...out,view:{...packs.view(id),balance:ledger.balance(id),wallet:realMoney}});
    }
    if(p==='/api/promo/code'){useCode(id,(await body(req)).code);return reply(res,200,promoView(id));}
    if(p==='/api/promo/daily'){const r=promotions.openPack(id,(await body(req)).choice);return reply(res,200,{...r,view:promoView(id)});}
    if(p.startsWith('/api/admin/')&&!['/api/admin/approve','/api/admin/reject','/api/admin/kyc'].includes(p)){
     if(id!==admin)throw fail(403,'Host only');
     const b=await body(req),user=String(b.user||'');
     const needUser=()=>{if(!isSteamID(user))throw fail(400,'user must be a SteamID64');};
     if(p==='/api/admin/ban'){needUser();const reason=String(b.reason||'').trim().slice(0,200)||'Banned by the operator';banUser(user,{reason,actor:id,auto:false});}
     else if(p==='/api/admin/unban'){needUser();if(store.unban(user)){bans.delete(user);store.log(id,'unban',user,String(b.note||'').slice(0,200)||null);}
      // lifted by hand: the automatic ban will not come back for the same flags
      store.setReviewed(user,true);}
     else if(p==='/api/admin/review'){needUser();store.setReviewed(user,Boolean(b.on));store.log(id,b.on?'reviewed':'unreviewed',user,b.on?'Auto-ban off for this player':null);}
     else if(p==='/api/admin/report-close'){const who=store.closeReport(Number(b.id)||0);if(!who)throw fail(404,'That report is already closed');store.log(id,'report-closed',who,'report '+Number(b.id));}
     else if(p==='/api/admin/recheck'){needUser();await checkPlayer(user,{fresh:true});store.log(id,'recheck',user);}
     else if(p==='/api/admin/cancel-table'){lobby.adminCancel(String(b.tableId||''));store.log(id,'cancel-match',null,String(b.tableId||'').slice(0,8).toUpperCase());}
     else if(p==='/api/admin/unblock-server'){lobby.unblock(b.slot);store.log(id,'unblock-server',null,'slot '+Number(b.slot));}
     else if(p==='/api/admin/wheel'){const next=parseWheel(b);store.setMeta('wheel',JSON.stringify(next));wheel=next;const m=wheelMath(next);store.log(id,'wheel',null,next.segments.map(x=>x.times+'x '+x.weight/100+'%').join(', ')+' · RTP '+(m.rtp*100).toFixed(1)+'%');}
     else if(p==='/api/admin/promo'){const next=parsePromo(b.config);store.setMeta('promo',JSON.stringify(next));promoConfig=next;store.log(id,'promo-settings',null,JSON.stringify(next));}
     else if(p==='/api/admin/promo/void'){needUser();promotions.voidOffer(user,String(b.reason||'').slice(0,200)||'voided by the operator',id);}
     else if(p==='/api/admin/promo/referral'){promotions.setReferralStatus(id,String(b.friend||''),String(b.status||''),b.note);}
     // money leaves the house: an authenticator code, as for withdrawals
     else if(p==='/api/admin/promo/pay'){checkCode(b.code,id,'pay referrals');return reply(res,200,promotions.payReferrals(id));}
     else if(p==='/api/admin/commission'){const next=parseCommission(b);store.setMeta('commission',JSON.stringify({percent:next}));store.log(id,'commission',null,commission+'% → '+next+'%');commission=next;}
     else if(p==='/api/admin/pause'){paused=b.on===true;store.setMeta('tables_paused',paused?'yes':'no');store.log(id,paused?'matches-paused':'matches-open');}
     else if(p==='/api/admin/risk'){const next=parseRisk({...riskConfig,...b.config});store.setMeta('risk',JSON.stringify(next));riskConfig=next;averages=null;store.log(id,'risk-settings',null,JSON.stringify(next));}
     else if(p==='/api/admin/deposit-reviewed'){if(!deposits)throw fail(404,'Deposits are off');const d=skinDeposits?.reviewed(b.id)||deposits.reviewed(b.id);store.log(id,'deposit-reviewed',d.user_id,d.id+': '+d.review);}
     else if(p.startsWith('/api/admin/withdrawal-')){
      if(!payouts)throw fail(404,'Withdrawals are off');
      const what=p.slice('/api/admin/withdrawal-'.length);let w;
      if(what==='approve'){checkCode(b.code,id,'approve withdrawal');w=payouts.approve(id,b.id);}
      else if(what==='send')w=await payouts.send(b.id);
      else if(what==='confirm')w=await payouts.confirm(b.id,b.code);
      else if(what==='reject')w=await payouts.reject(id,b.id,b.note);
      else if(what==='paid')w=await payouts.paid(id,b.id,b.txid);
      else throw fail(404,'not found');
      store.log(id,'withdrawal-'+what,w.user_id,'S$'+w.units+' in '+w.pay_currency+' to '+w.address);
     }
     // a real skin leaves: KYC, then a fresh code, as for withdrawals
     else if(p==='/api/admin/skin-approve'){
      if(!packs||!delivery)throw fail(404,'Sending skins is off');
      const owner=packs.owner(b.id);if(!owner||crypto.wallet.kycOf(owner).status!=='approved')throw fail(409,'The player needs KYC first');
      if(bans.has(owner))throw fail(409,'That player is banned');
      checkCode(b.code,id,'send skin');store.log(id,'skin-approved',owner,String(b.id).slice(0,8));await packs.approve(b.id);
     }
     else if(p==='/api/admin/skin-reject'){if(!packs)throw fail(404,'Cases are off');const owner=packs.owner(b.id);packs.reject(b.id,b.note);store.log(id,'skin-rejected',owner,String(b.id).slice(0,8));}
     else if(p==='/api/admin/skin-release'){if(!packs)throw fail(404,'Cases are off');const owner=packs.owner(b.id);checkCode(b.code,id,'release skin');await packs.release(b.id);store.log(id,'skin-released',owner,String(b.id).slice(0,8));}
     else throw fail(404,'not found');
     return reply(res,200,{ok:true});
    }
    if(payouts&&p.startsWith('/api/withdraw')){
     const b=await body(req);
     if(p==='/api/withdraw')return reply(res,200,{withdrawal:await payouts.request(id,{address:b?.address,units:b?.units})});
     if(p==='/api/withdraw/cancel'){payouts.cancel(id,b?.id);return reply(res,200,{ok:true});}
     throw fail(404,'not found');
    }
    if(p.startsWith('/api/deposits/skins/')){
     if(!skinDeposits)throw fail(404,'Top-ups with skins are off');
     const b=await body(req);
     if(p==='/api/deposits/skins/cancel')return reply(res,200,{deposit:await skinDeposits.cancel(id,b?.id)});
     if(bans.has(id))throw fail(403,'Your account is banned: '+bans.get(id).reason);
     if(p==='/api/deposits/skins/quote')return reply(res,200,await skinDeposits.quote(id,b?.tradeUrl));
     if(p==='/api/deposits/skins/create')return reply(res,200,{deposit:await skinDeposits.create(id,b?.items)});
     throw fail(404,'not found');
    }
    if(p==='/api/deposits/create'){
     if(!deposits)throw fail(404,'Deposits are off');
     if(bans.has(id))throw fail(403,'Your account is banned: '+bans.get(id).reason);
     const b=await body(req);return reply(res,200,{deposit:await deposits.create(id,{amount:b?.amount,currency:b?.currency})});
    }
    if(p.startsWith('/api/withdraw')||p.startsWith('/api/admin/')){
     if(!crypto)throw fail(404,'Crypto payments are off');
     const b=await body(req);
     if(p==='/api/withdraw'){const w=crypto.wallet.requestWithdrawal(id,{chain:String(b.chain||''),token:String(b.token||''),to:b.to,units:b.units});return reply(res,200,{withdrawal:w,balance:ledger.balance(id)});}
     if(p==='/api/withdraw/cancel'){crypto.wallet.cancelWithdrawal(id,b.id);return reply(res,200,{ok:true,balance:ledger.balance(id)});}
     if(id!==admin)throw fail(403,'Host only');
     // money leaves the house: a fresh authenticator code for every approval
     if(p==='/api/admin/approve'){checkCode(b.code,id,'approve withdrawal');crypto.wallet.approve(id,b.id);}
     else if(p==='/api/admin/reject')crypto.wallet.reject(id,b.id,b.note);
     else if(p==='/api/admin/kyc'){if(!isSteamID(String(b.user||'')))throw fail(400,'user must be a SteamID64');crypto.wallet.setKyc(id,String(b.user),{status:b.status,docNumber:b.docNumber,birthDate:b.birthDate,note:b.note});}
     else throw fail(404,'not found');
     return reply(res,200,crypto.wallet.admin());
    }
    if(p==='/api/report'){report(id,await body(req));return reply(res,200,{ok:true});}
    if(p==='/api/friend'){
     const b=await body(req),who=playerFrom(b.player);
     if(b.action==='add'){if(bans.has(id))throw fail(403,'Your account is banned');friends.add(id,who);}
     else if(b.action==='decline')friends.decline(id,who);
     else if(b.action==='remove')friends.remove(id,who);
     else throw fail(400,'Unknown action');
     return reply(res,200,friendsView(id));
    }
    // Parties (5v5 squads): the leader creates or joins a 5v5 table and the whole party sits on one team.
    if(p==='/api/party/create'){lobby.partyCreate(id);return reply(res,200,snapshot(id));}
    if(p==='/api/party/join'){const b=await body(req);lobby.partyJoin(id,String(b.code||'').slice(0,8));return reply(res,200,snapshot(id));}
    if(p==='/api/party/leave'){lobby.partyLeave(id);return reply(res,200,snapshot(id));}
    if(p==='/api/party/kick'){const b=await body(req);lobby.partyKick(id,String(b.member||'').slice(0,16));return reply(res,200,snapshot(id));}
    const b=['/api/tables','/api/join','/api/play','/api/mock-result','/api/remove-bot','/api/challenge','/api/challenge/decline'].includes(p)?await body(req):{};
    if(paused&&['/api/tables','/api/join','/api/play','/api/challenge'].includes(p))throw fail(503,'New matches are paused for a short update. Matches that are already running go on');
    // A level limit is checked against a fresh (cached 10 min) FACEIT answer, and the smurf rules run on it.
    // A party leader's members are checked too, since they may sit down with the leader.
    if(p==='/api/tables'||p==='/api/join'||p==='/api/play'||p==='/api/challenge'){if(faceit)await Promise.all(lobby.partyMembers(id).filter(m=>m!==id).map(m=>faceit.get(m).catch(()=>null)).concat(faceit.get(id)));await checkPlayer(id).catch(()=>{});}
    if(p==='/api/tables')lobby.create(id,{minLevel:b.minLevel,maxLevel:b.maxLevel,region:typeof b.region==='string'&&b.region?b.region:undefined,kind:b.kind,format:b.format,stake:b.stake,map:typeof b.map==='string'?b.map:undefined,customMap:typeof b.customMap==='string'?b.customMap.slice(0,300):undefined,pay:b.pay==='leader'?'leader':'each'});
    else if(p==='/api/challenge'){
     // besides friends: the player who just knocked you out of a cup, once
     const invited=b.player?playerFrom(b.player):null,revenge=invited?cups.revenge(id,invited):null;
     if(invited&&!revenge&&!friends.are(id,invited))throw fail(403,'You can only challenge your friends. Send anyone else a challenge link.');
     const t=lobby.challenge(id,{stake:b.stake,invited,revenge:Boolean(revenge)});
     if(revenge)cups.noteRevenge(revenge,t.id,id,invited);
    }
    else if(p==='/api/challenge/decline')lobby.decline(id,String(b.tableId||''));
    else if(p==='/api/play')lobby.play(id,{kind:b.kind,format:b.format,stake:b.stake});
    else if(p==='/api/join')lobby.join(id,String(b.tableId||''),b.team===0||b.team===1?b.team:undefined,b.pay==='leader'?'leader':'each');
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
  }catch(e){
   // other errors carry numeric codes too (a timed-out fetch has 23), and an invalid status would end the process
   const known=Number.isInteger(e?.code)&&e.code>=400&&e.code<600;
   if(!known&&!req.destroyed)console.error('[http]',req.method,String(req.url).split('?')[0].slice(0,120),String(e?.message||e).slice(0,200));
   if(!res.headersSent)reply(res,known?e.code:500,{error:known?e.message:'Server error'});else res.end();
  }
 }));
 const sweep=setInterval(()=>{try{store.expireSessions();promotions.expire();}catch(e){console.error('[sweep]',String(e?.message||e).slice(0,200));}},3600e3).unref();
 let sent;
 server.on('close',()=>{clearInterval(timer);clearInterval(sweep);clearInterval(demoTimer);clearInterval(packTimer);clearInterval(payoutTimer);clearInterval(depositTimer);clearInterval(skinTimer);crypto?.stop();sent=telemetry.flush().finally(()=>telemetry.close());});
 // Before an update or a restart: answers what is already asked (a payout may be on its way), then lets go of the database.
 const stop=()=>new Promise(done=>{
  const end=()=>{clearTimeout(late);server.closeAllConnections();store.close();void Promise.resolve(sent).finally(done);},late=setTimeout(end,15e3);
  server.close(end);server.closeIdleConnections();
 });
 return {server,origin,local,store,lobby,cups,crypto,demo,deposits,skinDeposits,payouts,files,stop};
}
if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const {server,local,files,stop}=build({DATABASE_PATH:fileURLToPath(new URL('./data/spincounter.db',import.meta.url)),...process.env});server.listen(Number(process.env.PORT||3000),process.env.LISTEN_HOST||(local?'127.0.0.1':'0.0.0.0'),()=>{console.log('SpinCounter listening');files.warm();});
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{console.log('Stopping');void stop().finally(()=>process.exit(0));});
}
