// Cups: free 1v1 knockouts on aim maps, run by the host from the back office. CUPS.md has the rules in plain words.
//
// - A code cup is listed nowhere: players come in with /cup/<code> or the code field on the Promotions page.
// - The Daily Champion is public and repeats from one template: the day's winner then plays the current champion.
// - Everything is in the database. Only the match that is being played is not, so after a restart it is played again.
// - Servers come from the queue in tables.mjs: a full group of four is one SpinBracket run, anything else a single 1v1.
// - Prizes are paid by the house, each one once: a row in cup_prizes and the money are written in the same tx().
// - A prize is paid when it can no longer change: once the winner's next match starts, or when the cup is over.
import {randomBytes,randomInt} from 'node:crypto';
import {mapsFor} from './tables.mjs';

const MIN=60e3, HOUR=60*MIN, DAY=24*HOUR;
export const SIZES=[8,16,32], ZONE='Europe/Berlin', DAILY='DAILY';
const CHECKIN_OPENS=20*MIN, CHECKIN_CLOSES=5*MIN, LATE=30*MIN;
const TRIES=3, RETRY=MIN, MAX_SIGNUPS=300, LIVE=['draft','signup','checkin','running'];
// wrong codes in 15 minutes, per account and per address (a whole house or dormitory can share one)
const GUESS={user:10,ip:30,window:15*MIN};
const fail=(code,message)=>Object.assign(new Error(message),{code});
const text=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const int=(v,lo,hi,name)=>{const n=typeof v==='string'&&!v.trim()?NaN:Number(v);if(!Number.isInteger(n)||n<lo||n>hi)throw fail(400,`${name} must be a whole number from ${lo} to ${hi}`);return n;};
export const cleanCode=v=>String(v??'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,13);

// ---- time: everything the host types is Berlin time, summer time included ----
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const wall=at=>{const p=Object.fromEntries(clock.formatToParts(at).map(x=>[x.type,x.value]));return {day:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,ms:Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)};};
const offset=at=>wall(at).ms-Math.floor(at/1000)*1000;
export const berlinDay=at=>wall(at).day;
export const berlinClock=at=>wall(at).time;
// A day and a time in Berlin as a moment. An hour that the clock skips in spring becomes the hour after it.
export function berlinTime(day,time){
 const want=Date.parse(day+'T'+time+':00Z');if(!Number.isFinite(want))throw fail(400,'That is not a date and time');
 const first=want-offset(want);return want-offset(first);
}
export const addDays=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
const daysBetween=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY);
const isDay=v=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString().startsWith(v);
const sayTime=at=>new Date(at).toLocaleString('en-GB',{timeZone:ZONE,weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZoneName:'short'});

// ---- the bracket ----
// Seat n goes to the place its bits say backwards, so empty seats are spread over different matches.
const spread=(n,size)=>{let out=0;for(let b=1;b<size;b*=2){out=out*2+(n&b?1:0);}return out;};
export const keyOfMatch=(r,i)=>'r'+r+'-'+i;
const isAim=m=>/^\d+$/.test(m.map)||m.map.startsWith('aim_');

// How long a cup takes, in minutes: an estimate from the first to N and the servers it can use.
export function estimate({size,firstTo,servers,extra}){
 const match=1+.8*firstTo,single=match+2,group=2*match+2,at=servers.groups||servers.all;if(!at)return null;
 let min=0,left=size;
 while(left>1){
  if(left>=4&&servers.groups){min+=Math.ceil(left/4/at)*group;left/=4;}
  else{min+=Math.ceil(left/2/at)*single;left/=2;}
 }
 return Math.round((min+(extra?single:0))/5)*5;
}

// Seats in sign-up order. In the daily cup half the seats are for anyone and half for players with a paid match.
export function seatsOf(list,size,split){
 const room={open:split?size-Math.floor(size/2):size,paid:split?Math.floor(size/2):0},seated=[],waiting=[];
 for(const p of list){
  if(p.paid&&room.paid){room.paid--;seated.push(p);}
  else if(room.open){room.open--;seated.push(p);}
  else waiting.push(p);
 }
 return {seated,waiting,room};
}

export const DEFAULT_PRIZES={8:{bounty:2,crown:5,boss:5},16:{bounty:2,crown:10,boss:10},32:{bounty:1,crown:9,boss:10}};
export const DEFAULT_DAILY=Object.freeze({on:false,time:'19:00',size:16,firstTo:7,map:'',region:'',levels:null,day:5,title:5,min:8,skips:[]});

export function makeCups({store,lobby,mapPool,person,keyOf,faceit=null,linkedTo=()=>[],banned=()=>false,partner=()=>null,held=()=>false,origin='',minOut=10,now=()=>Date.now(),shuffle=null,log=console}){
 const {db,tx,credit,journal}=store.money;
 db.exec(`
  -- kind: code or daily. state: draft, signup, checkin, running, finished, canceled, and skipped for a daily cup that did not run.
  -- day: the Berlin date of a daily cup, so no day can run twice. cfg: size, first to N, map, prizes and so on.
  -- carried_in: boss money from an earlier cup; carried_out: what this one leaves, until carried_to takes it.
  CREATE TABLE IF NOT EXISTS cups(id TEXT PRIMARY KEY,kind TEXT NOT NULL,code TEXT UNIQUE,day TEXT UNIQUE,name TEXT NOT NULL,state TEXT NOT NULL,cfg TEXT NOT NULL,
   starts INTEGER NOT NULL,planned INTEGER NOT NULL,opens INTEGER NOT NULL,closes INTEGER NOT NULL,closed INTEGER NOT NULL DEFAULT 0,reopened INTEGER NOT NULL DEFAULT 0,paused INTEGER NOT NULL DEFAULT 0,
   carried_in INTEGER NOT NULL DEFAULT 0,carried_out INTEGER NOT NULL DEFAULT 0,carried_to TEXT,winner TEXT,note TEXT,created INTEGER NOT NULL,signup_at INTEGER,ended INTEGER);
  CREATE INDEX IF NOT EXISTS cups_state ON cups(state);
  CREATE INDEX IF NOT EXISTS cups_kind ON cups(kind,ended);
  -- paid: finished a paid match in the day before, or moved up by the host. seat: the place in the bracket after the draw.
  CREATE TABLE IF NOT EXISTS cup_players(cup_id TEXT NOT NULL,user TEXT NOT NULL,seq INTEGER NOT NULL,at INTEGER NOT NULL,paid INTEGER NOT NULL DEFAULT 0,checked INTEGER,removed INTEGER NOT NULL DEFAULT 0,seat INTEGER,PRIMARY KEY(cup_id,user));
  CREATE INDEX IF NOT EXISTS cup_players_user ON cup_players(user);
  -- how: played, left (forfeit after the start), forfeit (never came), nobody, bye, removed, set (by the host)
  CREATE TABLE IF NOT EXISTS cup_matches(cup_id TEXT NOT NULL,match_key TEXT NOT NULL,a TEXT,b TEXT,done INTEGER NOT NULL DEFAULT 0,winner TEXT,how TEXT,score TEXT,started INTEGER,at INTEGER,PRIMARY KEY(cup_id,match_key));
  -- one row per prize, never edited: the key makes sure none is paid twice
  CREATE TABLE IF NOT EXISTS cup_prizes(cup_id TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL,user TEXT NOT NULL,amount INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(cup_id,kind,ref));
  CREATE TABLE IF NOT EXISTS cup_champions(id INTEGER PRIMARY KEY,user TEXT NOT NULL,cup_id TEXT NOT NULL,since TEXT NOT NULL,until TEXT,how TEXT);
  -- first sign-in of accounts made after cups came, to count the new ones
  CREATE TABLE IF NOT EXISTS cup_newcomers(user TEXT PRIMARY KEY,at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS cup_revenges(table_id TEXT PRIMARY KEY,cup_id TEXT NOT NULL,user TEXT NOT NULL,opponent TEXT NOT NULL,at INTEGER NOT NULL);`);
 const q={
  live:db.prepare("SELECT * FROM cups WHERE state IN ('draft','signup','checkin','running') ORDER BY created"),
  get:db.prepare('SELECT * FROM cups WHERE id=?'),
  byCode:db.prepare('SELECT id,state FROM cups WHERE code=?'),
  list:db.prepare("SELECT id FROM cups WHERE kind='code' ORDER BY (ended IS NULL) DESC,starts DESC LIMIT 60"),
  lastDaily:db.prepare("SELECT id FROM cups WHERE kind='daily' AND state='finished' ORDER BY ended DESC LIMIT 1"),
  dayTaken:db.prepare('SELECT 1 FROM cups WHERE day=?'),
  dailies:db.prepare("SELECT * FROM cups WHERE kind='daily' AND planned>=? ORDER BY planned DESC"),
  add:db.prepare('INSERT INTO cups(id,kind,code,day,name,state,cfg,starts,planned,opens,closes,carried_in,created,signup_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING'),
  save:db.prepare('UPDATE cups SET code=?,name=?,state=?,cfg=?,starts=?,planned=?,opens=?,closes=?,closed=?,reopened=?,paused=?,carried_in=?,carried_out=?,winner=?,note=?,signup_at=?,ended=? WHERE id=?'),
  carries:db.prepare("SELECT id,name,carried_out AS amount FROM cups WHERE carried_out>0 AND carried_to IS NULL ORDER BY ended DESC"),
  takeCarry:db.prepare('UPDATE cups SET carried_to=? WHERE id=? AND carried_out>0 AND carried_to IS NULL'),
  dropCarry:db.prepare('UPDATE cups SET carried_to=NULL WHERE carried_to=?'),
  players:db.prepare('SELECT * FROM cup_players WHERE cup_id=? ORDER BY seq'),
  player:db.prepare('INSERT INTO cup_players(cup_id,user,seq,at,paid,checked,removed,seat) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(cup_id,user) DO UPDATE SET seq=excluded.seq,paid=excluded.paid,checked=excluded.checked,removed=excluded.removed,seat=excluded.seat'),
  dropPlayer:db.prepare('DELETE FROM cup_players WHERE cup_id=? AND user=?'),
  matches:db.prepare('SELECT * FROM cup_matches WHERE cup_id=?'),
  match:db.prepare('INSERT INTO cup_matches(cup_id,match_key,a,b,done,winner,how,score,started,at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(cup_id,match_key) DO UPDATE SET a=excluded.a,b=excluded.b,done=excluded.done,winner=excluded.winner,how=excluded.how,score=excluded.score,started=excluded.started,at=excluded.at'),
  prize:db.prepare('INSERT INTO cup_prizes(cup_id,kind,ref,user,amount,at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING'),
  prizes:db.prepare('SELECT kind,ref,user,amount,at FROM cup_prizes WHERE cup_id=? ORDER BY at,kind'),
  paidOut:db.prepare('SELECT COALESCE(SUM(amount),0) AS n FROM cup_prizes WHERE cup_id=?'),
  cost:db.prepare("SELECT COALESCE(SUM(p.amount),0) AS n FROM cup_prizes p JOIN cups c ON c.id=p.cup_id WHERE c.kind='daily' AND p.at>=?"),
  champion:db.prepare('SELECT * FROM cup_champions WHERE until IS NULL ORDER BY id DESC LIMIT 1'),
  champions:db.prepare('SELECT * FROM cup_champions ORDER BY id DESC'),
  crown:db.prepare('INSERT INTO cup_champions(user,cup_id,since) VALUES(?,?,?)'),
  uncrown:db.prepare('UPDATE cup_champions SET until=?,how=? WHERE until IS NULL'),
  paidMatch:db.prepare('SELECT 1 FROM player_results p JOIN results r ON r.id=p.result_id WHERE p.user=? AND p.finished>=? AND p.finished<? AND r.stake>0 LIMIT 1'),
  newcomer:db.prepare('INSERT INTO cup_newcomers(user,at) VALUES(?,?) ON CONFLICT DO NOTHING'),
  newAt:db.prepare('SELECT at FROM cup_newcomers WHERE user=?'),
  firstDeposit:db.prepare("SELECT MIN(at) AS at FROM ledger WHERE user=? AND kind='deposit'"),
  beatenBy:db.prepare("SELECT m.cup_id AS id FROM cup_matches m JOIN cups c ON c.id=m.cup_id WHERE m.done=1 AND m.winner=? AND (m.a=? OR m.b=?) AND m.how IN ('played','left','forfeit','set') AND (c.ended IS NULL OR c.ended>=?) ORDER BY m.at DESC"),
  revenge:db.prepare('INSERT INTO cup_revenges(table_id,cup_id,user,opponent,at) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING'),
  revenged:db.prepare('SELECT 1 FROM cup_revenges v JOIN results r ON r.id=v.table_id WHERE v.cup_id=? AND v.user=? AND v.opponent=? LIMIT 1'),
  revenges:db.prepare('SELECT COUNT(*) AS n FROM cup_revenges v JOIN results r ON r.id=v.table_id WHERE v.cup_id=?'),
 };

 // ---- memory: cups that are not over, and the last few that are ----
 const live=new Map(), ended=new Map();
 const match=(key,r,i,x={})=>({key,r,i,a:x.a??null,b:x.b??null,done:Boolean(x.done),winner:x.winner??null,how:x.how??null,score:x.score??null,started:x.started??null,at:x.at??null,tries:0,retryAt:0,solo:false,stuckAt:0});
 function load(row){
  const c={id:row.id,kind:row.kind,code:row.code,day:row.day,name:row.name,state:row.state,cfg:JSON.parse(row.cfg),starts:Number(row.starts),planned:Number(row.planned),opens:Number(row.opens),closes:Number(row.closes),
   closed:Boolean(row.closed),reopened:Boolean(row.reopened),paused:Boolean(row.paused),carriedIn:row.carried_in,carriedOut:row.carried_out,winner:row.winner,note:row.note,created:Number(row.created),signupAt:row.signup_at===null?null:Number(row.signup_at),ended:row.ended===null?null:Number(row.ended),
   players:new Map(),matches:new Map(),jobs:new Map()};
  for(const p of q.players.all(c.id))c.players.set(p.user,{user:p.user,seq:p.seq,at:Number(p.at),paid:Boolean(p.paid),checked:p.checked===null?null:Number(p.checked),removed:Boolean(p.removed),seat:p.seat});
  for(const m of q.matches.all(c.id)){const k=m.match_key.match(/^r(\d+)-(\d+)$/);c.matches.set(m.match_key,match(m.match_key,k?Number(k[1]):null,k?Number(k[2]):0,m));}
  return c;
 }
 for(const row of q.live.all())live.set(row.id,load(row));
 const rest=c=>{live.delete(c.id);ended.delete(c.id);ended.set(c.id,c);if(ended.size>20)ended.delete(ended.keys().next().value);};
 function find(id){
  const c=live.get(id)||ended.get(id);if(c)return c;
  const row=q.get.get(String(id||''));if(!row)return null;
  const old=load(row);rest(old);return old;
 }
 const need=id=>{const c=find(id);if(!c)throw fail(404,'No such cup');return c;};
 const daily=()=>[...live.values()].find(c=>c.kind==='daily')||null;

 // ---- saving ----
 const saveCup=c=>q.save.run(c.code,c.name,c.state,JSON.stringify(c.cfg),c.starts,c.planned,c.opens,c.closes,c.closed?1:0,c.reopened?1:0,c.paused?1:0,c.carriedIn,c.carriedOut,c.winner,c.note,c.signupAt,c.ended,c.id);
 const savePlayer=(c,p)=>q.player.run(c.id,p.user,p.seq,p.at,p.paid?1:0,p.checked,p.removed?1:0,p.seat);
 const saveMatch=(c,m)=>q.match.run(c.id,m.key,m.a,m.b,m.done?1:0,m.winner,m.how,m.score,m.started,m.at);
 // A change of a running cup is made in memory first. If the database is away for a moment it is written later, in order.
 const later=work=>store.surely(()=>tx(work));
 const KINDS={bounty:'cup_bounty',rest:'cup_bounty',crown:'cup_crown',boss:'cup_boss',day:'cup_day',title:'cup_title'};
 // Inside tx(). list: [kind, ref, player, whole S$]
 function payPrizes(c,list){
  for(const [kind,ref,user,amount] of list){
   if(!(amount>0)||!user||!q.prize.run(c.id,kind,ref,user,amount,now()).changes)continue;
   credit(user,amount,KINDS[kind],c.id);journal('#house',-amount,'cup',c.id);
  }
 }

 // ---- settings ----
 const aimMaps=mapsFor(mapPool,'classic','1v1').filter(isAim),twin=mapsFor(mapPool,'spin','1v1').find(m=>m.kinds&&isAim(m))||null;
 // '' : groups of four on the two-arena map, single matches on aim_map. Or the name of one aim map for everything.
 const MAPS=[{id:'',name:[twin?.name,aimMaps[0]?.name].filter(Boolean).join(' and ')},...(twin?aimMaps:aimMaps.slice(1)).map(m=>({id:m.name,name:m.name+' only'}))];
 const mapOf=(cfg,group)=>{const one=aimMaps.find(m=>m.name===cfg.map);return one||(group&&twin)||aimMaps[0]||null;};
 function parseShared(raw,d){
  const size=Number(raw?.size??d.size);if(!SIZES.includes(size))throw fail(400,'The size must be 8, 16 or 32');
  const firstTo=int(raw?.firstTo??d.firstTo,1,16,'First to'),map=String(raw?.map??d.map??''),region=String(raw?.region??d.region??'');
  if(!MAPS.some(m=>m.id===map))throw fail(400,'Cups are played on aim maps only');
  if(region&&!lobby.regions.includes(region))throw fail(400,'There is no server in that region');
  const given=raw?.levels===undefined?d.levels:raw.levels;let levels=null;
  if(given&&(given.min||given.max)){levels={min:int(given.min||1,1,10,'FACEIT level'),max:int(given.max||10,1,10,'FACEIT level')};if(levels.min>levels.max)throw fail(400,'The lowest FACEIT level is above the highest');if(levels.min===1&&levels.max===10)levels=null;}
  return {size,firstTo,map,region,levels};
 }
 function parseDaily(raw,d=DEFAULT_DAILY){
  const time=String(raw?.time??d.time);if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw fail(400,'The time must look like 19:00');
  const shared=parseShared(raw,d),skips=(Array.isArray(raw?.skips)?raw.skips:d.skips).filter(isDay).slice(0,60);
  return {on:Boolean(raw?.on??d.on),time,...shared,day:int(raw?.day??d.day,0,1000,'Prize for the day'),title:int(raw?.title??d.title,0,1000,'Prize for the title match'),min:int(raw?.min??d.min,2,shared.size,'Smallest number of players'),skips};
 }
 let template=(()=>{try{return parseDaily(JSON.parse(store.meta('daily_cup')||'{}'));}catch(e){log.error('[cups] ignoring the saved daily template:',e.message);return {...DEFAULT_DAILY};}})();
 const saveTemplate=next=>{store.setMeta('daily_cup',JSON.stringify(next));template=next;};
 // what the house puts in, without boss money carried in
 const budget=c=>c.kind==='daily'?c.cfg.day+c.cfg.title:c.cfg.bounty*(c.cfg.size-1)+c.cfg.crown+c.cfg.boss;

 // ---- who is in ----
 const signed=c=>[...c.players.values()].filter(p=>!p.removed).sort((a,b)=>a.seq-b.seq);
 const split=c=>c.kind==='daily';
 // Before check-in closes everyone signed up counts. After it only those who checked in, and free seats go to whoever waits.
 function places(c){
  if(!c.closed)return seatsOf(signed(c),c.cfg.size,split(c));
  const here=signed(c).filter(p=>p.checked),first=seatsOf(signed(c),c.cfg.size,split(c)).seated.filter(p=>p.checked);
  const free=c.cfg.size-first.length,wait=here.filter(p=>!first.includes(p));
  return {seated:[...first,...wait.slice(0,free)],waiting:wait.slice(free),room:null};
 }
 const last=c=>Math.log2(c.cfg.size);
 const finalOf=c=>c.matches.get(keyOfMatch(last(c),0))||null;
 const extraOf=c=>c.matches.get('boss')||c.matches.get('title')||null;
 const championRow=()=>q.champion.get()||null;
 let champ=championRow();
 const champion=()=>champ&&!banned(champ.user)?champ:null;
 const jobOf=(c,key)=>[...c.jobs.values()].find(j=>j.keys.includes(key))||null;
 const gone=(c,user)=>Boolean(c.players.get(user)?.removed)||banned(user);
 // Seated, and not knocked out yet.
 const alive=(c,user)=>{const p=c.players.get(user);return Boolean(p&&p.seat!==null&&!p.removed&&![...c.matches.values()].some(m=>m.done&&(m.a===user||m.b===user)&&m.winner!==user));};
 // The one who plays the winner at the end: the boss, or the champion of the day before.
 const host=c=>c.kind==='daily'?champion()?.user??null:c.cfg.boss>0||c.carriedIn>0?c.cfg.bossUser??null:null;
 // Why a player cannot sit down at a table now, or null.
 function busy(user){
  for(const c of live.values()){
   const p=c.players.get(user);
   if(p&&!p.removed&&((c.state==='checkin'&&p.checked&&(!c.closed||places(c).seated.includes(p)))||(c.state==='running'&&alive(c,user))))return 'You are checked in for the cup "'+c.name+'". You can sit at a table again when you are out of it.';
   if(c.state==='running'&&host(c)===user){const f=finalOf(c),x=extraOf(c);if(f&&(f.done||f.started||jobOf(c,f.key)?.keys.length===1)&&!x?.done)return 'Your match in the cup "'+c.name+'" is next. You can sit at a table again after it.';}
  }
  return null;
 }

 // ---- sign-up and check-in ----
 function mayEnter(c,user,before=Infinity){
  if(banned(user))throw fail(403,'Your account is banned from matches');
  if(c.kind==='daily'&&champion()?.user===user)throw fail(409,'You are the champion. You play the winner of this cup in the title match.');
  if(c.cfg.bossUser===user)throw fail(409,'You are the boss of this cup. You play its champion at the end.');
  const mine=new Set(linkedTo(user));
  if(mine.size&&(signed(c).some(p=>p.seq<before&&mine.has(p.user))||mine.has(c.cfg.bossUser)||(c.kind==='daily'&&mine.has(champion()?.user))))throw fail(409,'An account linked to yours is already in this cup. One seat per person.');
  const l=c.cfg.levels;if(!l)return;
  const range=l.min===l.max?String(l.min):l.min+' to '+l.max,f=faceit?.peek(user);
  if(!faceit)throw fail(409,'FACEIT is not set up on this site');
  if(!f)throw fail(503,'Could not check your FACEIT level. Try again.');
  if(f.status!=='ok')throw fail(403,'This cup is for FACEIT level '+range+'. No CS2 FACEIT profile is linked to your Steam account.');
  if(f.level<l.min||f.level>l.max)throw fail(403,'This cup is for FACEIT level '+range+'. Yours is '+f.level+'.');
 }
 const canCheckIn=c=>c.state==='checkin'&&!c.closed;
 function free(c,user){
  if(lobby.playing(user))throw fail(409,'Finish or leave your match first, then check in');
  const other=busy(user);if(other)throw fail(409,other);
 }
 function signUp(c,user){
  if(!(c.state==='signup'||canCheckIn(c)))throw fail(409,c.state==='draft'?'Sign-up is not open yet':'Sign-up for this cup is closed');
  const old=c.players.get(user);
  if(old?.removed)throw fail(403,'The host removed you from this cup');
  if(old)throw fail(409,'You are already signed up');
  mayEnter(c,user);
  if(c.players.size>=MAX_SIGNUPS)throw fail(409,'The waiting list is full');
  // during check-in signing up is checking in
  if(canCheckIn(c))free(c,user);
  const p={user,seq:Math.max(0,...[...c.players.values()].map(x=>x.seq))+1,at:now(),paid:split(c)&&Boolean(q.paidMatch.get(user,now()-DAY,now()+1)),checked:canCheckIn(c)?now():null,removed:false,seat:null};
  tx(()=>savePlayer(c,p));c.players.set(user,p);
 }
 function checkIn(c,user){
  const p=c.players.get(user);
  if(!p||p.removed)throw fail(409,'You are not signed up for this cup');
  if(!canCheckIn(c))throw fail(409,c.state==='signup'?'Check-in is not open yet':'Check-in is closed');
  if(p.checked)return;
  mayEnter(c,user,p.seq);free(c,user);
  const next={...p,checked:now()};tx(()=>savePlayer(c,next));Object.assign(p,next);
 }
 function signOff(c,user){
  const p=c.players.get(user);
  if(!p||p.removed)throw fail(409,'You are not signed up for this cup');
  if(c.state==='running')throw fail(409,'The cup has already started');
  if(!LIVE.includes(c.state))throw fail(409,'This cup is over');
  tx(()=>q.dropPlayer.run(c.id,user));c.players.delete(user);
 }
 // A finished paid match opens the other half of the daily seats.
 function onResult(r){
  const c=daily();if(!c||c.state==='running'||!(r.stake>0))return;
  for(const u of r.players){const p=c.players.get(u);if(p&&!p.paid){p.paid=true;later(()=>savePlayer(c,p));}}
 }

 // ---- running ----
 const draw=shuffle||(list=>{const a=[...list];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;});
 function start(c){
  const {seated}=places(c),least=c.kind==='daily'?c.cfg.min:2;
  if(seated.length<least){
   if(c.kind==='daily')return close(c,'skipped',seated.length+' of '+least+' players checked in');
   return cancelCup(c,seated.length?'Only one player checked in':'Nobody checked in');
  }
  const size=c.cfg.size,order=draw(seated).map((p,n)=>({...p,seat:spread(n,size)})),at=new Map(order.map(p=>[p.seat,p.user])),matches=[];
  for(let r=1;r<=Math.log2(size);r++)for(let i=0;i<size/2**r;i++)matches.push(match(keyOfMatch(r,i),r,i,r===1?{a:at.get(2*i),b:at.get(2*i+1)}:{}));
  const next={...c,state:'running',note:null};
  // saved before anything happens in memory: if the database is away, the next tick tries again
  tx(()=>{saveCup(next);for(const p of order)savePlayer(c,p);for(const m of matches)saveMatch(c,m);});
  c.state='running';c.note=null;
  for(const p of order)Object.assign(c.players.get(p.user),p);
  for(const m of matches)c.matches.set(m.key,m);
  store.log('auto','cup-start',null,c.name+' · '+order.length+' of '+size+' players');
  advance(c);
 }
 const feeders=(c,m)=>m.r===null?[finalOf(c)]:m.r===1?[]:[c.matches.get(keyOfMatch(m.r-1,2*m.i)),c.matches.get(keyOfMatch(m.r-1,2*m.i+1))];
 const nextOf=(c,m)=>m.r===null?null:m.r===last(c)?extraOf(c):c.matches.get(keyOfMatch(m.r+1,Math.floor(m.i/2)));
 const EARNED=['played','left','set'];
 const bountyFor=(c,m)=>c.kind==='code'&&m.r!==null&&m.done&&m.winner&&EARNED.includes(m.how)?[['bounty',m.key,m.winner,c.cfg.bounty]]:[];
 // The matches before this one can no longer be replayed, so what they earned is paid.
 function settled(c,m){
  const list=feeders(c,m).flatMap(x=>bountyFor(c,x));
  if(m.r===null&&c.kind==='code')list.push(['crown','',m.a,c.cfg.crown]);
  if(m.key==='title')list.push(['day','',m.a,c.cfg.day]);
  return list;
 }
 function decide(c,m,winner,how,score=null){
  Object.assign(m,{done:true,winner,how,score,at:now(),stuckAt:0,started:m.started??(how==='played'||how==='left'?now():null)});
  const list=EARNED.concat('forfeit','nobody').includes(how)?settled(c,m):[];
  later(()=>{saveMatch(c,m);payPrizes(c,list);});
 }
 // Fills in who plays whom and settles what needs no match: byes, empty seats, removed players.
 function resolve(c){
  for(const m of [...c.matches.values()].filter(m=>m.r!==null).sort((x,y)=>x.r-y.r||x.i-y.i)){
   if(m.done)continue;
   if(m.r>1){
    const [x,y]=feeders(c,m);if(!x.done||!y.done)continue;
    if(m.a!==x.winner||m.b!==y.winner){m.a=x.winner;m.b=y.winner;later(()=>saveMatch(c,m));}
   }
   const a=m.a&&!gone(c,m.a)?m.a:null,b=m.b&&!gone(c,m.b)?m.b:null;
   if(a&&b)continue;
   decide(c,m,a||b,m.a&&m.b?'removed':'bye');
  }
 }
 const playable=m=>!m.done&&m.a&&m.b;
 function launch(c){
  if(c.state!=='running'||c.paused||held())return;
  const servers=lobby.cupServers(c.cfg.region||null),taken=new Set([...c.jobs.values()].flatMap(j=>j.keys)),open=m=>playable(m)&&!taken.has(m.key)&&!m.stuckAt&&m.retryAt<=now();
  const run=(keys,pairs)=>{
   const id=randomBytes(18).toString('base64url'),group=pairs.length===2;
   c.jobs.set(id,{id,keys});for(const k of keys)taken.add(k);
   lobby.cupStart({id,pairs,map:mapOf(c.cfg,group),region:c.cfg.region||null,firstTo:c.cfg.firstTo,on:(type,n,d)=>{try{onRun(c,id,type,n,d||{});}catch(e){log.error('[cups]',type+':',String(e?.message||e).slice(0,200));}}});
  };
  for(const m of c.matches.values()){
   if(!open(m))continue;
   // rounds 1 and 2, then 3 and 4, are groups of four; the upper match of a group and a round that is left over are single
   if(m.r!==null&&servers.groups>0&&m.r%2===1&&m.r<last(c)){
    const i=m.i-m.i%2,pair=[c.matches.get(keyOfMatch(m.r,i)),c.matches.get(keyOfMatch(m.r,i+1))];
    if(pair.every(x=>open(x)&&!x.solo)){run([...pair.map(x=>x.key),keyOfMatch(m.r+1,i/2)],pair.map(x=>[x.a,x.b]));continue;}
    // the other match has no players yet: wait for it, unless this group has to run as single matches anyway
    if(!pair.some(x=>x.done||x.solo||taken.has(x.key)))continue;
   }
   run([m.key],[[m.a,m.b]]);
  }
 }
 // What the lobby reports about a run. n: 0 and 1 are a group's semifinals, 2 its final; a single match is 0.
 function onRun(c,id,type,n,d){
  const job=c.jobs.get(id);if(!job||c.state!=='running')return;
  if(type==='fail'){
   c.jobs.delete(id);
   const open=job.keys.map(k=>c.matches.get(k)).filter(playable);
   for(const m of open){m.solo=true;m.tries++;m.retryAt=now()+RETRY;if(m.tries>=TRIES)m.stuckAt=now();}
   store.log('auto','cup-match-failed',null,c.name+' · '+open.map(m=>label(c,m)).join(', ')+' · '+String(d.why||'').replace(' Entries were refunded.','').slice(0,200)+(open.some(m=>m.stuckAt)?' · needs the host':' · played again'));
   return;
  }
  const m=c.matches.get(job.keys[n]);if(!m||m.done)return;
  if(type==='start'){if(!m.started){resolve(c);m.started=now();later(()=>{saveMatch(c,m);payPrizes(c,settled(c,m));});}return;}
  if(type==='end'){
   if(d.winner!==m.a&&d.winner!==m.b)throw new Error('a winner who is not in the match');
   decide(c,m,d.winner,d.forfeit?(d.played?'left':'forfeit'):'played',d.score);
  }
  if(type==='nobody')decide(c,m,null,'nobody');
  advance(c);
 }
 function advance(c){
  resolve(c);
  for(const j of [...c.jobs.values()])if(j.keys.every(k=>c.matches.get(k).done))c.jobs.delete(j.id);
  const f=finalOf(c);
  if(!f.done){launch(c);return;}
  const winner=f.winner&&!gone(c,f.winner)?f.winner:null;
  let x=extraOf(c);const key=c.kind==='daily'?'title':'boss',rival=host(c);
  if(!x&&winner&&rival&&rival!==winner&&!banned(rival)){x=match(key,null,0,{a:winner,b:rival});c.matches.set(key,x);later(()=>saveMatch(c,x));}
  if(x&&!x.done&&(gone(c,x.a)||banned(x.b)))decide(c,x,gone(c,x.a)?(banned(x.b)?null:x.b):x.a,'removed');
  if(x&&!x.done){launch(c);return;}
  finish(c,winner);
 }
 function finish(c,winner){
  const x=extraOf(c),all=[...c.matches.values()].filter(m=>m.r!==null),list=[];
  if(c.kind==='code'){
   const earned=all.flatMap(m=>bountyFor(c,m));list.push(...earned);
   if(winner){
    list.push(['rest','',winner,c.cfg.bounty*(c.cfg.size-1-earned.length)],['crown','',winner,c.cfg.crown]);
    // the boss keeps the money for the next cup only by winning
    if(!x||x.winner!==x.b)list.push(['boss','',winner,c.cfg.boss+c.carriedIn]);
   }
   return over(c,'finished',list,{winner});
  }
  // the title match: a champion who did not come loses it, and with no champion the winner takes both prizes
  const old=champion(),keeps=Boolean(old&&x?.done&&x.winner===old.user);
  if(winner)list.push(['day','',winner,c.cfg.day]);
  if(keeps)list.push(['title','',old.user,c.cfg.title]);
  else if(winner)list.push(['title','',winner,c.cfg.title]);
  over(c,'finished',list,{winner,crown:winner&&!keeps?winner:null,how:!x?'vacant':x.how==='forfeit'||x.how==='nobody'?'missing':'lost'});
 }
 // The cup ends, its last prizes are paid and the title changes hands, all in one step.
 function over(c,state,list,{winner=null,crown=null,how=null,note=null}={}){
  for(const j of c.jobs.values())lobby.cupStop(j.id);
  c.jobs.clear();c.state=state;c.winner=winner;c.ended=now();c.note=note??c.note;c.paused=false;
  // what is paid plus what is carried equals the budget plus what was carried in; a canceled cup only hands back the latter
  later(()=>{
   payPrizes(c,list);
   const paid=q.paidOut.get(c.id).n;
   c.carriedOut=c.kind!=='code'?0:state==='finished'?budget(c)+c.carriedIn-paid:q.prizes.all(c.id).some(p=>p.kind==='boss')?0:c.carriedIn;
   saveCup(c);
   if(crown){q.uncrown.run(c.day,how);q.crown.run(crown,c.id,c.day);}
  });
  if(crown)champ={user:crown,cup_id:c.id,since:c.day,until:null};
  rest(c);
  store.log('auto','cup-'+state,winner,c.name+(c.note?' · '+c.note:''));
  if(c.kind==='daily')ensureDaily();
 }
 const close=(c,state,note)=>over(c,state,[],{note});
 // Bounties already won are kept, nothing else is paid.
 function cancelCup(c,note){over(c,'canceled',[...c.matches.values()].flatMap(m=>bountyFor(c,m)),{note});}

 // ---- Daily Champion ----
 function build(day){
  const starts=berlinTime(day,template.time),{on,time,skips,...cfg}=template;
  return {id:randomBytes(9).toString('base64url'),cfg,starts};
 }
 // The next day's cup, open for sign-up as soon as no other one is.
 function ensureDaily(){
  if(!template.on||daily())return;
  let day=berlinDay(now());
  for(let i=0;i<70;i++,day=addDays(day,1)){
   const {id,cfg,starts}=build(day);
   if(template.skips.includes(day)||starts-now()<CHECKIN_OPENS||q.dayTaken.get(day))continue;
   const at=now();
   if(!q.add.run(id,'daily',null,day,'Daily Champion','signup',JSON.stringify(cfg),starts,starts,starts-CHECKIN_OPENS,starts-CHECKIN_CLOSES,0,at,at).changes)continue;
   live.set(id,load(q.get.get(id)));return;
  }
 }
 // A ban or an end of the title without a match.
 function vacate(how){if(!champ)return;const day=berlinDay(now());later(()=>q.uncrown.run(day,how));champ=null;}

 // ---- the clock ----
 function step(c){
  const at=now();
  const set=next=>{tx(()=>saveCup({...c,...next}));Object.assign(c,next);};
  if(c.state==='signup'&&at>=c.opens){set({state:'checkin'});lobby.cupWarm(c.cfg.region||null);}
  if(c.state==='checkin'&&!c.closed&&at>=c.closes){
   // the server was away while players should have checked in: five more minutes, once, if the cup can still start in time
   const until=at+CHECKIN_CLOSES;
   if(at-c.closes>MIN&&!c.reopened&&until<c.planned+LATE-MIN)set({closes:until,starts:Math.max(c.starts,until),reopened:true});
   else{set({closed:true});lobby.cupWarm(c.cfg.region||null);}
  }
  if(c.state==='checkin'&&c.closed&&at>=c.starts){
   if(at>c.planned+LATE){
    if(c.kind==='daily')return close(c,'skipped','It could not start within 30 minutes of its time');
    if(!c.paused){set({paused:true,note:'The site was away at the start. Resume or cancel it.'});store.log('auto','cup-late',null,c.name);}
    return;
   }
   if(!c.paused&&!held())start(c);
   return;
  }
  if(c.state==='running'){
   // nobody has to be awake for the daily cup, so one that cannot go on ends by itself
   if(c.kind==='daily'&&(at-c.starts>6*HOUR||[...c.matches.values()].some(m=>m.stuckAt&&at-m.stuckAt>LATE)))return cancelCup(c,'The game servers could not finish it');
   advance(c);
  }
 }
 function tick(){
  for(const c of [...live.values()])if(c.state!=='draft')try{step(c);}catch(e){log.error('[cups]',c.name+':',String(e?.message||e).slice(0,200));}
  ensureDaily();
 }

 // ---- the host ----
 function newCode(){const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';for(;;){let s='';for(let i=0;i<8;i++)s+=chars[randomInt(chars.length)];if(!q.byCode.get(s))return s;}}
 function bossFrom(raw){
  const t=text(raw,40);if(!t)return null;
  if(/^\d{17}$/.test(t)){if(!store.ledger.exists(t))throw fail(404,'The boss has to sign in on the site first');return t;}
  const hits=store.players({q:t,limit:50}).filter(p=>p.name.toLowerCase()===t.toLowerCase());
  if(hits.length!==1)throw fail(hits.length?409:404,hits.length?'More than one player is called '+t+'. Enter the SteamID64.':'No signed-in player is called '+t);
  return hits[0].user;
 }
 function parseCup(raw,c=null){
  const size=Number(raw?.size??c?.cfg.size??16),d=DEFAULT_PRIZES[size]??{},was=c?.cfg??{};
  const shared=parseShared(raw,{size:16,firstTo:7,map:'',region:'',levels:null,...was});
  const name=text(raw?.name??c?.name,60);if(name.length<3)throw fail(400,'Give the cup a name');
  const starts=raw?.day||!c?berlinTime(String(raw?.day||''),String(raw?.time||'')):c.starts;
  const creator=raw?.creator===undefined?was.creator??null:String(raw.creator||'')||null;
  if(creator&&!partner(creator)?.code)throw fail(400,'The creator has to be an approved partner');
  const bossUser=raw?.boss===undefined?was.bossUser??null:bossFrom(raw.boss);
  if(bossUser&&banned(bossUser))throw fail(409,'That player is banned');
  let code=raw?.code===undefined&&c?c.code:cleanCode(raw?.code);
  if(code&&(code.length<4||code.length>12))throw fail(400,'A cup code has 4 to 12 letters A-Z and digits');
  if(code===DAILY)throw fail(409,'That code belongs to the Daily Champion');
  if(code&&code!==c?.code&&q.byCode.get(code))throw fail(409,'Another cup has the code '+code);
  return {name,starts,code:code||newCode(),cfg:{...shared,bounty:int(raw?.bounty??was.bounty??d.bounty,0,1000,'Bounty'),crown:int(raw?.crown??was.crown??d.crown,0,10000,'Crown'),boss:int(raw?.bossPrize??was.boss??d.boss,0,10000,'Boss prize'),creator,bossUser}};
 }
 const describe=c=>c.name+' · '+c.code+' · '+c.cfg.size+' players · S$'+budget(c)+(c.carriedIn?' + '+c.carriedIn+' carried':'');
 // from: the id of a finished cup whose boss money this one takes
 function save(actor,raw){
  const c=raw?.id?need(raw.id):null;
  if(c&&(c.kind!=='code'||!['draft','signup'].includes(c.state)))throw fail(409,'Only a cup whose check-in has not opened can be changed');
  const next=parseCup(raw,c),from=raw?.from===undefined?undefined:String(raw.from||'');
  if(c&&c.state==='signup'&&next.cfg.size<c.cfg.size&&signed(c).length>next.cfg.size)throw fail(409,signed(c).length+' players are signed up, which is more than '+next.cfg.size);
  if(next.starts<=now()+CHECKIN_CLOSES)throw fail(400,'The start must be more than 5 minutes from now');
  const times={starts:next.starts,planned:next.starts,opens:next.starts-CHECKIN_OPENS,closes:next.starts-CHECKIN_CLOSES},id=c?.id??randomBytes(9).toString('base64url');
  let carried=c?.carriedIn??0;
  tx(()=>{
   if(!c&&!q.add.run(id,'code',next.code,null,next.name,'draft',JSON.stringify(next.cfg),times.starts,times.planned,times.opens,times.closes,0,now(),null).changes)throw fail(409,'Another cup has the code '+next.code);
   if(from!==undefined){
    q.dropCarry.run(id);carried=0;
    if(from){const give=q.carries.all().find(x=>x.id===from);if(!give||give.id===id||!q.takeCarry.run(id,from).changes)throw fail(409,'That boss money is already in another cup');carried=give.amount;}
   }
   if(carried&&!next.cfg.bossUser&&from)throw fail(400,'Carried boss money needs a boss');
   saveCup({...(c??load(q.get.get(id))),name:next.name,code:next.code,cfg:next.cfg,...times,carriedIn:carried});
  });
  const fresh=load(q.get.get(id));
  if(c)Object.assign(c,{name:fresh.name,code:fresh.code,cfg:fresh.cfg,...times,carriedIn:carried});else live.set(id,fresh);
  store.log(actor,c?'cup-changed':'cup-created',null,describe(live.get(id)));
  return id;
 }
 const label=(c,m)=>m.key==='boss'?'Boss match':m.key==='title'?'Title match':m.r===last(c)?'Final':m.r===last(c)-1?'Semifinal '+(m.i+1):m.r===last(c)-2?'Quarterfinal '+(m.i+1):'Round '+m.r+', match '+(m.i+1);
 const unstarted=x=>!x||(!x.started&&!(x.done&&!['bye','removed'].includes(x.how)));
 // Takes a decided match back, with what only followed from it. Not once the next match has started: its prize is paid then.
 function reopen(c,m){
  const after=nextOf(c,m);
  if(!unstarted(after))throw fail(409,'The next match has already started');
  const undo=[];
  for(let x=after;x;x=nextOf(c,x)){
   if(x.done&&!['bye','removed'].includes(x.how))throw fail(409,'A later match has already been played');
   undo.push(x);
  }
  if(undo.some(x=>x.started))throw fail(409,'A later match has already started');
  for(const x of [m,...undo]){const j=jobOf(c,x.key);if(j){lobby.cupStop(j.id);c.jobs.delete(j.id);for(const k of j.keys)if(k!==x.key)c.matches.get(k).solo=true;}}
  for(const x of undo){Object.assign(x,{done:false,winner:null,how:null,score:null,at:null,a:null,b:null});}
  for(const x of undo.filter(x=>x.r===null)){c.matches.delete(x.key);}
  Object.assign(m,{done:false,winner:null,how:null,score:null,started:null,at:null,tries:0,retryAt:0,stuckAt:0,solo:true});
  later(()=>{for(const x of [m,...undo])if(x.r!==null||x===m)saveMatch(c,x);if(undo.some(x=>x.r===null))db.prepare("DELETE FROM cup_matches WHERE cup_id=? AND match_key IN ('boss','title')").run(c.id);});
 }
 const running=id=>{const c=need(id);if(c.state!=='running')throw fail(409,'The cup is not running');return c;};
 function matchFrom(c,key){const m=c.matches.get(String(key||''));if(!m)throw fail(404,'No such match');if(!m.a||!m.b)throw fail(409,'This match does not have two players');return m;}
 function replay(actor,id,key){
  const c=running(id),m=matchFrom(c,key);if([m.a,m.b].some(u=>gone(c,u)))throw fail(409,'One of the players was removed');
  reopen(c,m);store.log(actor,'cup-replay',null,c.name+' · '+label(c,m));advance(c);
 }
 function setResult(actor,id,key,winner,reason){
  const c=running(id),m=matchFrom(c,key),why=text(reason,200);
  if(!why)throw fail(400,'Write the reason for the result');
  if(winner!==m.a&&winner!==m.b)throw fail(400,'The winner has to be one of the two players');
  if(gone(c,winner))throw fail(409,'That player was removed');
  reopen(c,m);decide(c,m,winner,'set');
  store.log(actor,'cup-result',winner,c.name+' · '+label(c,m)+' · '+why);advance(c);
 }
 // Out of the cup. Before the start the seat is free again; in a running cup the opponent goes through.
 function drop(c,user){
  const p=c.players.get(user);if(!p||p.removed)return false;
  const was=alive(c,user);p.removed=true;later(()=>savePlayer(c,p));
  if(c.state==='running'&&was){
   for(const j of [...c.jobs.values()])if(j.keys.some(k=>{const m=c.matches.get(k);return !m.done&&(m.a===user||m.b===user);})||(j.keys.length===3&&j.keys.slice(0,2).some(k=>c.matches.get(k).winner===user))){lobby.cupStop(j.id);c.jobs.delete(j.id);for(const k of j.keys)c.matches.get(k).solo=true;}
   advance(c);
  }
  return true;
 }
 function remove(actor,id,user){const c=need(id);if(!LIVE.includes(c.state))throw fail(409,'This cup is over');if(!drop(c,user))throw fail(404,'That player is not in the cup');store.log(actor,'cup-removed',user,c.name);}
 // Before the start: to the front of the waiting list, into any free seat. In a running cup: into an empty seat of the first round.
 function moveUp(actor,id,user){
  const c=need(id),p=c.players.get(user);if(!p||p.removed)throw fail(404,'That player is not in the cup');
  if(!LIVE.includes(c.state))throw fail(409,'This cup is over');
  if(c.state!=='running'){
   const {waiting}=places(c);if(!waiting.includes(p))throw fail(409,'That player is not on the waiting list');
   const order=signed(c).filter(x=>x!==p),first=waiting.find(x=>x!==p);order.splice(first?order.indexOf(first):order.length,0,p);
   // the host's word opens either half of the daily seats
   p.paid=p.paid||split(c);order.forEach((x,n)=>{x.seq=n+1;});
   for(const x of c.players.values())if(x.removed)x.seq+=order.length;
   later(()=>{for(const x of c.players.values())savePlayer(c,x);});
  }else{
   if(p.seat!==null)throw fail(409,'That player already has a seat');
   if(gone(c,user))throw fail(409,'That player is banned');
   if(lobby.playing(user))throw fail(409,'That player is at a table');
   const spot=[...c.matches.values()].filter(m=>m.r===1&&!m.started&&(!m.done||['bye','removed'].includes(m.how))).flatMap(m=>[[m,'a'],[m,'b']]).find(([m,side])=>(!m[side]||gone(c,m[side]))&&unstarted(nextOf(c,m)));
   if(!spot)throw fail(409,'No seat is free in a match that has not started');
   const [m,side]=spot;reopen(c,m);m[side]=user;p.seat=2*m.i+(side==='b'?1:0);p.checked??=now();
   later(()=>{savePlayer(c,p);saveMatch(c,m);});
  }
  store.log(actor,'cup-moved-up',user,c.name);if(c.state==='running')advance(c);
 }
 function publish(actor,id){
  const c=need(id);if(c.state!=='draft')throw fail(409,'Sign-up is already open');
  if(c.closes<=now())throw fail(409,'Its check-in would already be over. Set a later start first.');
  const next={state:'signup',signupAt:now()};tx(()=>saveCup({...c,...next}));Object.assign(c,next);store.log(actor,'cup-open',null,describe(c));
 }
 function pause(actor,id,on){
  const c=need(id);if(!['signup','checkin','running'].includes(c.state))throw fail(409,'This cup cannot be paused');
  const next={paused:Boolean(on)};
  // a code cup the host holds back starts when it is resumed
  if(!on&&c.kind==='code'&&c.state==='checkin'&&now()>c.starts)Object.assign(next,{starts:now(),planned:now(),note:null});
  tx(()=>saveCup({...c,...next}));Object.assign(c,next);store.log(actor,on?'cup-paused':'cup-resumed',null,c.name);
 }
 function cancel(actor,id,reason){
  const c=need(id);if(!LIVE.includes(c.state))throw fail(409,'This cup is already over');
  store.log(actor,'cup-cancel',null,c.name);cancelCup(c,text(reason,200)||'Canceled by the host');
 }
 function saveDaily(actor,raw){
  const next=parseDaily(raw,template),c=daily(),today=berlinDay(now());
  saveTemplate({...next,skips:template.skips});
  // today's cup keeps its time; one that is already open for a later day moves
  if(c&&c.state==='signup'&&c.day>today){const starts=berlinTime(c.day,next.time),t={starts,planned:starts,opens:starts-CHECKIN_OPENS,closes:starts-CHECKIN_CLOSES};if(starts!==c.starts){tx(()=>saveCup({...c,...t}));Object.assign(c,t);}}
  store.log(actor,'daily-settings',null,JSON.stringify({...template,skips:undefined}));ensureDaily();
 }
 function skipDay(actor,day,on){
  if(!isDay(day)||day<berlinDay(now()))throw fail(400,'Choose today or a later day');
  const c=daily();
  if(on&&c?.day===day&&c.state==='running')throw fail(409,'That cup is already running. Cancel it instead.');
  if(!on&&q.dayTaken.get(day)&&c?.day!==day)throw fail(409,'That day is already closed');
  saveTemplate({...template,skips:[...template.skips.filter(d=>d!==day&&d>=berlinDay(now())),...(on?[day]:[])].sort()});
  store.log(actor,on?'daily-skip':'daily-unskip',null,day);
  if(on&&c?.day===day)close(c,'skipped','Skipped by the host');else ensureDaily();
 }
 function onBan(user){
  if(champ?.user===user)vacate('banned');
  for(const c of [...live.values()]){drop(c,user);if(c.state==='running')advance(c);}
 }

 // ---- codes ----
 const wrong=new Map();
 function guessing(keys){
  for(const [key,max] of keys){const w=wrong.get(key);if(w&&w.until<=now())wrong.delete(key);else if(w&&w.n>=max)throw fail(429,'Too many wrong codes. Try again in '+Math.ceil((w.until-now())/MIN)+' min.');}
 }
 // The cup behind a code. Every wrong code counts against the account and the address, in the field and in the link.
 function open(raw,{user=null,ip=''}={}){
  const code=cleanCode(raw);
  if(code===DAILY){const c=daily()??find(q.lastDaily.get()?.id);if(!c)throw fail(404,'There is no daily cup right now');return c;}
  const keys=[...(user?[['u '+user,GUESS.user]]:[]),...(ip?[['ip '+ip,GUESS.ip]]:[])],row=code.length>=4?q.byCode.get(code):null,c=row&&row.state!=='draft'?find(row.id):null;
  if(c&&user&&c.players.has(user))return c;
  guessing(keys);
  if(c)return c;
  if(wrong.size>50000)wrong.clear();
  for(const [key] of keys){const w=wrong.get(key);if(w)w.n++;else wrong.set(key,{n:1,until:now()+GUESS.window});}
  throw fail(404,'No cup with that code');
 }

 // ---- revenge ----
 // The cup in which opponent knocked user out, if the rematch is still to be played.
 const revenge=(user,opponent)=>{for(const {id} of q.beatenBy.all(opponent,user,user,now()-DAY))if(!q.revenged.get(id,user,opponent))return id;return null;};
 const noteRevenge=(id,tableId,user,opponent)=>{q.revenge.run(tableId,id,user,opponent,now());};

 // ---- what players see: never a SteamID ----
 const face=id=>id?{key:keyOf(id),...person(id),level:levelOf(id)}:null;
 const levelOf=id=>{const f=faceit?.peek(id);return f?.status==='ok'?f.level:null;};
 const daysHeld=(row,at=now())=>Math.max(1,daysBetween(row.since,row.until??berlinDay(at)));
 const prizesOf=c=>c.kind==='daily'?{day:c.cfg.day,title:c.cfg.title,total:budget(c)}:{bounty:c.cfg.bounty,crown:c.cfg.crown,boss:c.cfg.boss+c.carriedIn,carried:c.carriedIn,total:budget(c)+c.carriedIn};
 function liveOf(c,m){
  const j=m.done?null:jobOf(c,m.key),run=j?lobby.cupRun(j.id):null,n=j?j.keys.indexOf(m.key):-1,x=run?.matches[n]??null;
  return {state:m.done?'done':!m.a||!m.b?'later':!run?'next':x?.on?'playing':run.state==='queued'?'queued':'joining',live:x?.live??null,joinLeft:x?.joinLeft??null,queuePos:run?.queuePos||null,address:run?.address??null,slot:run?.slot??null,on:Boolean(x?.on)};
 }
 const rounds=c=>{const out=[];for(let r=1;r<=last(c)&&c.matches.size;r++)out.push({name:r===last(c)?'Final':r===last(c)-1?'Semifinals':r===last(c)-2?'Quarterfinals':'Round '+r,matches:[...c.matches.values()].filter(m=>m.r===r).sort((a,b)=>a.i-b.i)});const x=extraOf(c);if(x)out.push({name:x.key==='boss'?'Boss match':'Title match',matches:[x]});return out;};
 // The viewer's own match: the one being played or waited for.
 function mine(c,user){
  if(c.state!=='running')return null;
  const m=[...c.matches.values()].find(m=>!m.done&&(m.a===user||m.b===user));if(!m)return null;
  const at=liveOf(c,m),foe=m.a===user?m.b:m.a;
  return {key:m.key,label:label(c,m),opponent:foe?face(foe):null,state:at.state,address:at.address,joinLeft:at.joinLeft,queuePos:at.queuePos,live:at.live&&(m.a===user?at.live:[...at.live].reverse()),on:at.on,paused:c.paused};
 }
 const status=(c,user)=>{
  const p=c.players.get(user);
  if(p&&!p.removed){
   const {seated,waiting}=c.state==='running'||c.ended?{seated:[],waiting:[]}:places(c),n=waiting.indexOf(p);
   return {in:true,checked:Boolean(p.checked),seat:p.seat!==null||seated.includes(p),place:n>=0?n+1:null,out:p.seat!==null&&!alive(c,user)};
  }
  return p?{in:false,removed:true}:{in:false};
 };
 function view(c,user=null){
  const prizes=new Map();for(const p of c.matches.size?q.prizes.all(c.id):[])prizes.set(p.user,(prizes.get(p.user)||0)+p.amount);
  const {seated,waiting,room}=c.state==='running'||c.ended?{seated:[...c.players.values()].filter(p=>p.seat!==null),waiting:[],room:null}:places(c);
  const name=c.cfg.creator?partner(c.cfg.creator):null,lost=user&&[...c.matches.values()].find(m=>m.done&&m.winner&&m.winner!==user&&(m.a===user||m.b===user)&&m.how!=='removed'&&m.how!=='bye');
  return {code:c.kind==='daily'?DAILY:c.code,kind:c.kind,name:c.name,state:c.state,paused:c.paused,note:['canceled','skipped'].includes(c.state)?c.note:null,starts:c.starts,opens:c.opens,closes:c.closes,closed:c.closed,ended:c.ended,day:c.day,
   size:c.cfg.size,firstTo:c.cfg.firstTo,map:MAPS.find(m=>m.id===c.cfg.map)?.name.replace(/ only$/,'')??null,region:c.cfg.region||null,levels:c.cfg.levels,min:c.kind==='daily'?c.cfg.min:2,prizes:prizesOf(c),minOut,
   creator:name?{...person(c.cfg.creator),code:name.code}:null,boss:face(c.cfg.bossUser),
   seats:{taken:seated.length,waiting:waiting.length,...(room?{open:room.open,paid:split(c)?room.paid:null}:{})},
   players:seated.map(p=>({...face(p.user),me:p.user===user,checked:Boolean(p.checked)})),
   rounds:rounds(c).map(r=>({name:r.name,matches:r.matches.map(m=>{const at=liveOf(c,m);return {key:m.key,state:at.state,live:at.live,score:m.score,how:m.how,sides:[m.a,m.b].map(u=>u?{...face(u),me:u===user,won:m.done&&m.winner===u}:null)};})})),
   winner:face(c.winner),me:user?{...status(c,user),boss:c.cfg.bossUser===user||(c.kind==='daily'&&champion()?.user===user&&!c.ended),paid:c.players.get(user)?.paid??null,canPay:split(c)&&!c.players.get(user)?.paid,won:prizes.get(user)||0,match:mine(c,user),
    revenge:lost&&revenge(user,lost.winner)===c.id?face(lost.winner):null}:null,
   results:c.ended||c.matches.size?[...prizes].sort((a,b)=>b[1]-a[1]).map(([u,n])=>({...face(u),me:u===user,won:n})):[],
   ...(c.kind==='daily'?{champion:championView()}:{})};
 }
 const championView=()=>{const x=champion();return x?{...face(x.user),days:daysHeld(x),since:x.since}:null;};
 // The list of champions and the longest run, newest first.
 function history(n=30){
  const all=q.champions.all().map(x=>({...face(x.user),since:x.since,until:x.until,days:daysHeld(x),how:x.how}));
  return {past:all.filter(x=>x.until).slice(0,n),longest:all.reduce((a,b)=>!a||b.days>a.days?b:a,null)};
 }
 // The page of a cup. The daily one also shows the cup before it, for a day.
 function page(c,user){
  const before=c.kind==='daily'&&!c.ended?find(q.lastDaily.get()?.id):null;
  return {cup:view(c,user),last:before&&now()-before.ended<DAY?view(before,user):null,history:c.kind==='daily'?history():null};
 }
 // For every page refresh: the champion and the next daily cup.
 function summary(user){
  const c=daily(),x=championView();if(!c&&!(template.on&&x))return null;
  const p=c&&user?status(c,user):null,taken=c?(c.state==='running'?[...c.players.values()].filter(p=>p.seat!==null).length:places(c).seated.length):0;
  return {champion:x?{...x,me:champion()?.user===user}:null,cup:c?{state:c.state,closed:c.closed,starts:c.starts,opens:c.opens,closes:c.closes,size:c.cfg.size,taken,prize:budget(c),paused:c.paused,me:p}:null};
 }
 // The cup that needs this player now: check-in, or a match.
 function call(user){
  if(!user)return null;
  for(const c of live.values()){
   const code=c.kind==='daily'?DAILY:c.code,p=c.players.get(user),base={code,name:c.name};
   if(c.state==='running'){const m=mine(c,user);if(m)return {...base,match:m};}
   else if(canCheckIn(c)&&p&&!p.removed)return {...base,checkin:!p.checked,closes:c.closes};
   else if(c.state==='checkin'&&p?.checked&&places(c).seated.includes(p))return {...base,starts:c.starts};
  }
  return null;
 }

 // ---- what the host sees ----
 const money=n=>'S$'+n;
 function announcement(c){
  const x=prizesOf(c),boss=c.cfg.bossUser?person(c.cfg.bossUser).name:null,l=c.cfg.levels;
  const prizes=[x.bounty&&money(x.bounty)+' for every match won',x.crown&&money(x.crown)+' for the champion',x.boss&&(boss?money(x.boss)+' if the champion beats '+boss:money(x.boss)+' more for the champion')].filter(Boolean);
  return [c.name,'1v1, '+c.cfg.size+' players, first to '+c.cfg.firstTo+(l?', FACEIT level '+(l.min===l.max?l.min:l.min+' to '+l.max):'')+'. Free entry.','Start: '+sayTime(c.starts)+'. Check-in: '+berlinClock(c.opens)+' to '+berlinClock(c.closes)+'.','Prizes, '+money(x.total)+' in total: '+prizes.join(', ')+'.','Withdrawals start at '+money(minOut)+'. 18+.',origin+'/cup/'+c.code].join('\n');
 }
 function plan({size=16,firstTo=7,region='',extra=false}){
  const servers=lobby.cupServers(region||null);size=Number(size);
  const fit=servers.groups||servers.all;
  return {minutes:SIZES.includes(size)?estimate({size,firstTo:Number(firstTo)||7,servers,extra:Boolean(extra)}):null,servers:fit,
   warning:!fit?'No server fits a cup in this region.':size===32&&fit<2?'32 players need at least 2 servers. With '+fit+', players wait for hours and leave.':null};
 }
 function stats(c){
  const list=[...c.players.values()],from=c.signupAt??c.created;let fresh=0,topped=0;
  for(const p of list){const at=q.newAt.get(p.user);if(at&&Number(at.at)>=from)fresh++;const d=q.firstDeposit.get(p.user);if(d?.at&&Number(d.at)>=p.at&&Number(d.at)<=c.starts+7*DAY)topped++;}
  const cost=q.paidOut.get(c.id).n;
  return {signed:list.length,checked:list.filter(p=>p.checked).length,played:list.filter(p=>[...c.matches.values()].some(m=>m.started&&(m.a===p.user||m.b===p.user))).length,fresh,topped,revenges:q.revenges.get(c.id).n,cost,perTopped:topped?Math.round(cost/topped*100)/100:null};
 }
 const row=c=>({id:c.id,kind:c.kind,code:c.code,day:c.day,name:c.name,state:c.state,paused:c.paused,note:c.note,starts:c.starts,size:c.cfg.size,signed:signed(c).length,cost:budget(c),carriedIn:c.carriedIn,carriedOut:c.carriedOut,stuck:[...c.matches.values()].filter(m=>m.stuckAt).length});
 function adminOne(id){
  const c=need(id),{seated,waiting}=c.state==='running'||c.ended?{seated:[...c.players.values()].filter(p=>p.seat!==null),waiting:signed(c).filter(p=>p.seat===null)}:places(c);
  const who=u=>u?{user:u,...person(u),level:levelOf(u)}:null,line=p=>({...who(p.user),checked:Boolean(p.checked),paid:p.paid,removed:p.removed,out:p.seat!==null&&!alive(c,p.user)}),day=berlinDay(c.starts);
  return {...row(c),cfg:c.cfg,date:day,time:berlinClock(c.starts),opens:c.opens,closes:c.closes,closed:c.closed,creator:c.cfg.creator?{...person(c.cfg.creator),user:c.cfg.creator,...partner(c.cfg.creator)}:null,boss:who(c.cfg.bossUser),
   plan:plan({...c.cfg,extra:Boolean(c.cfg.bossUser)||c.kind==='daily'}),prizes:prizesOf(c),paid:q.prizes.all(c.id).map(p=>({...p,at:Number(p.at),name:person(p.user).name})),
   players:seated.map(line),waiting:waiting.map(line),removed:[...c.players.values()].filter(p=>p.removed).map(line),
   rounds:rounds(c).map(r=>({name:r.name,matches:r.matches.map(m=>{const at=liveOf(c,m),after=nextOf(c,m);return {key:m.key,label:label(c,m),a:who(m.a),b:who(m.b),winner:m.winner,how:m.how,score:m.score,...at,tries:m.tries,stuck:Boolean(m.stuckAt),
    missing:at.joinLeft!==null&&!at.on,canFix:c.state==='running'&&Boolean(m.a&&m.b)&&unstarted(after)};})})),
   stats:stats(c),announcement:c.kind==='code'?announcement(c):null};
 }
 function dailyAdmin(){
  const at=now(),today=berlinDay(at),rows=q.dailies.all(at-31*DAY).filter(r=>r.day>addDays(today,-30)).map(r=>{
   const c=live.get(r.id)||ended.get(r.id)||load(r),s=c.players,seat=[...s.values()].filter(p=>p.seat!==null),n=c.state==='signup'||c.state==='checkin'?places(c).seated.length:seat.length;
   return {id:c.id,day:c.day,time:berlinClock(c.planned),state:c.state,note:c.note,size:c.cfg.size,signed:s.size,seated:n,fill:n/c.cfg.size,winner:c.winner?person(c.winner).name:null,cost:q.paidOut.get(c.id).n,
    paid24:seat.filter(p=>q.paidMatch.get(p.user,c.starts,c.starts+DAY)).length};
  });
  const days=Array.from({length:7},(_,i)=>{const day=addDays(today,i),hit=rows.find(r=>r.day===day);return {day,skipped:template.skips.includes(day)||hit?.state==='skipped',state:hit?.state??null,fixed:Boolean(hit&&!['signup','checkin'].includes(hit.state))};});
  return {template:{...template,skips:undefined},budget:template.day+template.title,costToday:q.cost.get(berlinTime(today,'00:00')).n,cost30:q.cost.get(berlinTime(addDays(today,-29),'00:00')).n,rows,days,champion:champ?{user:champ.user,...championView()}:null,...history(100),plan:plan({...template,extra:true})};
 }
 const adminView=()=>({cups:[...new Set([...[...live.values()].filter(c=>c.kind==='code').map(c=>c.id),...q.list.all().map(x=>x.id)])].map(id=>row(find(id))),daily:dailyAdmin(),carries:q.carries.all(),maps:MAPS,regions:lobby.regions,sizes:SIZES,defaults:DEFAULT_PRIZES,today:berlinDay(now())});

 return {tick,open,page,view,signUp,checkIn,signOff,busy,onResult,onBan,revenge,noteRevenge,summary,call,save,publish,pause,cancel,remove,moveUp,replay,setResult,saveDaily,skipDay,adminView,adminOne,plan,
  // a running cup still needs its servers between two matches
  playing:()=>[...live.values()].some(c=>c.state==='running'&&!c.paused||c.state==='checkin'&&c.closed),
  newcomer:user=>{q.newcomer.run(user,now());},creatorCode:c=>c.cfg.creator?partner(c.cfg.creator)?.code??null:null};
}
