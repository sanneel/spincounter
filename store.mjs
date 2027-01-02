// What must survive a restart: balances, sign-ins and names. PostgreSQL (pg.mjs)
// when the path is a postgres:// address, else a SQLite file through Node's
// built-in node:sqlite, for this computer and the tests. The SQL is the same for
// both: see "Database" in CLAUDE.md. One server process only: on start it refunds
// every stake still held, which would be wrong if another process were using the
// same database.
//
// Tables and matches stay in memory. A restart therefore ends them, and the
// stakes held for them go back to the players.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {openPg} from './pg.mjs';
import {START_BALANCE} from './tables.mjs';

function openSqlite(path,durable){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
 const db=new DatabaseSync(path);
 // WAL with NORMAL sync: a crashed or restarted process loses nothing.
 // (A power cut can lose the last moments, unless durable.)
 db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=${durable?'FULL':'NORMAL'};`);
 // what Postgres calls the larger of two values
 db.function('GREATEST',(a,b)=>a>b?a:b);
 db.widen=()=>{}; // SQLite keeps cents in any number column; Postgres needs its column changed
 db.columns=table=>new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
 // Keeps the table statistics current so SQLite picks the right index (cheap: a sample, and only when stale).
 // Postgres does this by itself.
 db.tidy=()=>db.exec('PRAGMA analysis_limit=400;PRAGMA optimize=0x10002');
 return db;
}
// npm run test:pg runs every test on a real Postgres: each path gets a schema of its own there.
const forTests=path=>({schema:'t_'+createHash('sha1').update(path===':memory:'?randomUUID():path).digest('hex').slice(0,20)});
function openDb(path,{durable,ca,log}){
 if(process.env.TEST_DATABASE_URL)return openPg(process.env.TEST_DATABASE_URL,{log,...forTests(path)});
 return /^postgres(ql)?:/.test(path)?openPg(path,{ca,log}):openSqlite(path,durable);
}

// startBalance: what a new account gets. Test points: START_BALANCE. Real money: 0.
// refundHolds: only the web server refunds held stakes at start; a second tool
// opening the same file (none does today) must pass false.
// durable: every change is on the disk before the player sees it. For real money; Postgres always does this.
// ca: the certificates to trust for a Postgres on another machine.
export function openStore(path=':memory:',{log=console,startBalance=START_BALANCE,refundHolds=true,durable=false,ca=null}={}){
 const db=openDb(path,{durable,ca,log});
 db.exec(`
  CREATE TABLE IF NOT EXISTS balances(user TEXT PRIMARY KEY,balance NUMERIC NOT NULL CHECK(balance>=0));
  CREATE TABLE IF NOT EXISTS holds(table_id TEXT NOT NULL,user TEXT NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(table_id,user));
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS profiles(user TEXT PRIMARY KEY,name TEXT NOT NULL,avatar TEXT);
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY,kind TEXT NOT NULL,format TEXT NOT NULL,stake INTEGER NOT NULL,prize INTEGER NOT NULL,each_amount INTEGER NOT NULL,winners TEXT NOT NULL,score TEXT,finished INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS results_finished ON results(finished DESC);
  CREATE TABLE IF NOT EXISTS player_results(user TEXT NOT NULL,result_id TEXT NOT NULL,won INTEGER NOT NULL,delta INTEGER NOT NULL,finished INTEGER NOT NULL,PRIMARY KEY(user,result_id));
  CREATE INDEX IF NOT EXISTS player_results_user ON player_results(user,finished DESC);
  -- Every balance change, never edited or deleted: kind says why, ref points at the table, deposit or withdrawal.
  -- user '#house' records what the house gained (+) or paid in (-) when a table settles.
  -- amount: dollars with cents.
  CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,user TEXT NOT NULL,amount NUMERIC NOT NULL,kind TEXT NOT NULL,ref TEXT,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user,id);`);
 // balances were whole dollars until cases under $1
 db.widen('balances',['balance']);
 // columns added after the first release; color is from the old prize colours and is no longer written
 const cols=db.columns('results');
 for(const [c,type] of [['color','TEXT'],['multiplier','INTEGER'],['pot','INTEGER'],['private','INTEGER']])if(!cols.has(c))db.exec('ALTER TABLE results ADD COLUMN '+c+' '+type);
 db.exec(`
  -- The last FACEIT / Leetify look at a player and what the smurf checks made of it.
  CREATE TABLE IF NOT EXISTS checks(user TEXT PRIMARY KEY,level INTEGER,faceit TEXT,leetify TEXT,warning TEXT,tag TEXT,reviewed INTEGER NOT NULL DEFAULT 0,checked INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS checks_level ON checks(level);
  CREATE TABLE IF NOT EXISTS bans(user TEXT PRIMARY KEY,reason TEXT NOT NULL,actor TEXT NOT NULL,auto INTEGER NOT NULL,at INTEGER NOT NULL);
  -- What the operator did, and what the site did on its own (actor 'auto').
  CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT,detail TEXT);
  CREATE INDEX IF NOT EXISTS results_kind ON results(kind,finished);
  -- Bonus S$: kept apart from the cash balance. Only wheel (SpinCounter) entries can use it,
  -- and it becomes cash only when its wagering is done (promotions.mjs).
  CREATE TABLE IF NOT EXISTS bonus(user TEXT PRIMARY KEY,balance NUMERIC NOT NULL CHECK(balance>=0));
  CREATE TABLE IF NOT EXISTS bonus_ledger(id INTEGER PRIMARY KEY,user TEXT NOT NULL,amount NUMERIC NOT NULL,kind TEXT NOT NULL,ref TEXT,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS bonus_ledger_user ON bonus_ledger(user,id);
  -- for the leaderboard and back office: results by date, volume by kind and date, one player's log
  CREATE INDEX IF NOT EXISTS player_results_finished ON player_results(finished);
  CREATE INDEX IF NOT EXISTS ledger_kind ON ledger(kind,at);
  CREATE INDEX IF NOT EXISTS admin_log_target ON admin_log(target,id);
  -- Players reported by someone they shared a table with; the operator closes each one.
  CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,reporter TEXT NOT NULL,target TEXT NOT NULL,reason TEXT NOT NULL,note TEXT,table_id TEXT,closed INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS reports_target ON reports(target,closed);
  CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter,at);`);
 // the part of a held entry that came from bonus S$ (added with promotions)
 if(!db.columns('holds').has('bonus'))db.exec('ALTER TABLE holds ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0');

 db.tidy?.();
 const q={
  balance:db.prepare('SELECT balance FROM balances WHERE user=?'),
  ensure:db.prepare('INSERT INTO balances(user,balance) VALUES(?,?) ON CONFLICT DO NOTHING'),
  add:db.prepare('UPDATE balances SET balance=ROUND(balance+?,2) WHERE user=?'),
  hold:db.prepare('INSERT INTO holds(table_id,user,amount,bonus) VALUES(?,?,?,?)'),
  held:db.prepare('SELECT amount,bonus FROM holds WHERE table_id=? AND user=?'),
  heldAll:db.prepare('SELECT user,amount,bonus FROM holds WHERE table_id=?'),
  exists:db.prepare('SELECT 1 FROM balances WHERE user=?'),
  bonus:db.prepare('SELECT balance FROM bonus WHERE user=?'),
  bonusEnsure:db.prepare('INSERT INTO bonus(user,balance) VALUES(?,0) ON CONFLICT DO NOTHING'),
  bonusAdd:db.prepare('UPDATE bonus SET balance=ROUND(balance+?,2) WHERE user=?'),
  bonusJournal:db.prepare('INSERT INTO bonus_ledger(user,amount,kind,ref,at) VALUES(?,?,?,?,?)'),
  bonusFor:db.prepare('SELECT amount,kind,ref,at FROM bonus_ledger WHERE user=? ORDER BY id DESC LIMIT ?'),
  holdLess:db.prepare('UPDATE holds SET amount=? WHERE table_id=? AND user=?'),
  unhold:db.prepare('DELETE FROM holds WHERE table_id=? AND user=?'),
  unholdTable:db.prepare('DELETE FROM holds WHERE table_id=?'),
  holds:db.prepare('SELECT user,amount,bonus FROM holds'),
  clearHolds:db.prepare('DELETE FROM holds'),
  session:db.prepare('INSERT INTO sessions(token,user,expires) VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET user=excluded.user,expires=excluded.expires'),
  dropSession:db.prepare('DELETE FROM sessions WHERE token=?'),
  expire:db.prepare('DELETE FROM sessions WHERE expires<?'),
  sessions:db.prepare('SELECT token,user,expires FROM sessions ORDER BY expires'),
  profile:db.prepare('INSERT INTO profiles(user,name,avatar) VALUES(?,?,?) ON CONFLICT(user) DO UPDATE SET name=excluded.name,avatar=excluded.avatar'),
  profiles:db.prepare('SELECT user,name,avatar FROM profiles'),
  meta:db.prepare('SELECT value FROM meta WHERE key=?'),
  setMeta:db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
  result:db.prepare('INSERT INTO results(id,kind,format,stake,prize,each_amount,winners,score,finished,multiplier,pot,private) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING'),
  playerResult:db.prepare('INSERT INTO player_results(user,result_id,won,delta,finished) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING'),
  recent:db.prepare('SELECT * FROM results WHERE private IS DISTINCT FROM 1 ORDER BY finished DESC LIMIT ?'),
  history:db.prepare('SELECT r.*,p.won,p.delta FROM player_results p JOIN results r ON r.id=p.result_id WHERE p.user=? ORDER BY p.finished DESC LIMIT ?'),
  stats:db.prepare('SELECT COUNT(*) AS played,COALESCE(SUM(won),0) AS wins,COALESCE(SUM(delta),0) AS net FROM player_results WHERE user=?'),
  // Players ranked by points won since a time, for one mode or all: spin, or a classic format (1v1, 5v5).
  // Challenges are left out: two friends could pass points to each other.
  leaderboard:db.prepare(`SELECT p.user,COUNT(*) AS played,SUM(p.won) AS wins,SUM(p.delta) AS net,pr.name,pr.avatar FROM player_results p JOIN results r ON r.id=p.result_id LEFT JOIN profiles pr ON pr.user=p.user
   WHERE p.finished>=? AND r.private IS DISTINCT FROM 1 AND (?='all' OR (?='spin' AND r.kind='spin') OR (r.kind='classic' AND r.format=?)) GROUP BY p.user,pr.name,pr.avatar ORDER BY net DESC,wins DESC,played ASC LIMIT ?`),
  // Each player's biggest wheel win since a time: highest multiplier, then the bigger prize, then the earlier one.
  topSpins:db.prepare(`SELECT * FROM (SELECT p.user,r.multiplier AS times,r.each_amount AS won,r.finished AS at,pr.name,pr.avatar,
    ROW_NUMBER() OVER(PARTITION BY p.user ORDER BY r.multiplier DESC,r.each_amount DESC,r.finished) AS n
    FROM results r JOIN player_results p ON p.result_id=r.id AND p.won=1 LEFT JOIN profiles pr ON pr.user=p.user
    WHERE r.kind='spin' AND r.multiplier IS NOT NULL AND r.finished>=? AND r.private IS DISTINCT FROM 1) AS ranked
   WHERE n=1 ORDER BY times DESC,won DESC,at LIMIT ?`),
  heldTable:db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM holds WHERE table_id=?'),
  journal:db.prepare('INSERT INTO ledger(user,amount,kind,ref,at) VALUES(?,?,?,?,?)'),
  check:db.prepare('INSERT INTO checks(user,level,faceit,leetify,warning,tag,checked) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user) DO UPDATE SET level=excluded.level,faceit=excluded.faceit,leetify=excluded.leetify,warning=excluded.warning,tag=excluded.tag,checked=excluded.checked'),
  getCheck:db.prepare('SELECT * FROM checks WHERE user=?'),
  review:db.prepare('UPDATE checks SET reviewed=? WHERE user=?'),
  ban:db.prepare('INSERT INTO bans(user,reason,actor,auto,at) VALUES(?,?,?,?,?) ON CONFLICT(user) DO UPDATE SET reason=excluded.reason,actor=excluded.actor,auto=excluded.auto,at=excluded.at'),
  unban:db.prepare('DELETE FROM bans WHERE user=?'),
  bans:db.prepare('SELECT * FROM bans'),
  log:db.prepare('INSERT INTO admin_log(at,actor,action,target,detail) VALUES(?,?,?,?,?)'),
  logs:db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT ?'),
  logsFor:db.prepare('SELECT * FROM admin_log WHERE target=? ORDER BY id DESC LIMIT ?'),
  house:db.prepare("SELECT COALESCE(SUM(amount),0) AS net,COUNT(*) FILTER(WHERE kind='house') AS n FROM ledger WHERE user='#house' AND at>=?"),
  houseDays:db.prepare("SELECT at/86400000 AS day,SUM(amount) AS net FROM ledger WHERE user='#house' AND at>=? GROUP BY at/86400000"),
  volume:db.prepare("SELECT COALESCE(SUM(-amount),0) AS staked FROM ledger WHERE kind='stake' AND at>=? AND user NOT LIKE '7656119000001%'"),
  backs:db.prepare("SELECT COALESCE(SUM(amount),0) AS back FROM ledger WHERE kind='stake_back' AND at>=? AND user NOT LIKE '7656119000001%'"),
  resultCount:db.prepare("SELECT kind,format,COUNT(*) AS n FROM results WHERE finished>=? AND id NOT LIKE 'demo-%' GROUP BY kind,format"),
  spins:db.prepare("SELECT multiplier AS times,COUNT(*) AS n,COALESCE(SUM(prize),0) AS paid,COALESCE(SUM(pot),0) AS pot FROM results WHERE kind='spin' AND multiplier IS NOT NULL AND finished>=? AND id NOT LIKE 'demo-%' GROUP BY multiplier ORDER BY multiplier"),
  activeUsers:db.prepare("SELECT COUNT(DISTINCT user) AS n FROM player_results WHERE finished>=? AND result_id NOT LIKE 'demo-%'"),
  levelRows:db.prepare("SELECT level,COUNT(*) AS n,AVG(json_extract(faceit,'$.stats.kd')) AS kd,AVG(json_extract(faceit,'$.stats.winRate')) AS winRate,AVG(json_extract(faceit,'$.stats.hs')) AS hs,AVG(json_extract(faceit,'$.stats.adr')) AS adr FROM checks WHERE level IS NOT NULL AND json_extract(faceit,'$.stats.matches')>=? GROUP BY level"),
  players:db.prepare(`SELECT pr.user,pr.name,pr.avatar,b.balance,c.level,c.warning,c.tag,c.reviewed,c.checked,bn.reason AS banned,bn.auto AS banAuto,
    (SELECT COUNT(*) FROM player_results p WHERE p.user=pr.user) AS played,(SELECT COALESCE(SUM(won),0) FROM player_results p WHERE p.user=pr.user) AS wins,(SELECT COALESCE(SUM(delta),0) FROM player_results p WHERE p.user=pr.user) AS net,
    (SELECT MAX(at) FROM ledger l WHERE l.user=pr.user) AS lastSeen
   FROM profiles pr LEFT JOIN balances b ON b.user=pr.user LEFT JOIN checks c ON c.user=pr.user LEFT JOIN bans bn ON bn.user=pr.user
   WHERE pr.user NOT LIKE '7656119000001%' AND (?='' OR pr.name LIKE ? OR pr.user=?)
    AND (?='all' OR (?='flagged' AND (c.warning IS NOT NULL OR c.tag IS NOT NULL) AND bn.user IS NULL) OR (?='banned' AND bn.user IS NOT NULL))
   ORDER BY bn.user IS NOT NULL DESC,(c.warning IS NOT NULL AND c.tag IS NOT NULL) DESC,(c.warning IS NOT NULL OR c.tag IS NOT NULL) DESC,lastSeen DESC NULLS LAST LIMIT ?`),
  flagCounts:db.prepare("SELECT COUNT(warning) AS warned,COUNT(tag) AS tagged,COUNT(COALESCE(warning,tag)) AS flagged FROM checks c WHERE NOT EXISTS(SELECT 1 FROM bans b WHERE b.user=c.user)"),
  banCount:db.prepare('SELECT COUNT(*) AS n FROM bans'),
  report:db.prepare('INSERT INTO reports(at,reporter,target,reason,note,table_id) VALUES(?,?,?,?,?,?)'),
  reportsBy:db.prepare('SELECT target FROM reports WHERE reporter=? AND at>=?'),
  reports:db.prepare("SELECT r.*,a.name AS reporterName,b.name AS targetName FROM reports r LEFT JOIN profiles a ON a.user=r.reporter LEFT JOIN profiles b ON b.user=r.target WHERE (?='' AND r.closed=0) OR r.target=? ORDER BY r.id DESC LIMIT ?"),
  reportCount:db.prepare('SELECT COUNT(*) AS n FROM reports WHERE closed=0'),
  closeReport:db.prepare('UPDATE reports SET closed=1 WHERE id=? AND closed=0 RETURNING target'),
  shared:db.prepare('SELECT a.result_id AS id FROM player_results a JOIN player_results b ON b.result_id=a.result_id WHERE a.user=? AND b.user=? ORDER BY a.finished DESC LIMIT 1'),
  ledgerFor:db.prepare('SELECT amount,kind,ref,at FROM ledger WHERE user=? ORDER BY id DESC LIMIT ?'),
 };
 const resultRow=r=>({tableId:r.id,kind:r.kind,format:r.format,times:r.multiplier??null,pot:r.pot??null,stake:r.stake,prize:r.prize,each:r.each_amount,winners:JSON.parse(r.winners),score:r.score,finishedAt:r.finished});
 // Every money change is all or nothing.
 function tx(work){
  db.exec('BEGIN IMMEDIATE');
  try{const out=work();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}
 }
 // A finished match is over in memory even when Postgres is away for a moment. Its money then waits
 // here, in order, and is written as soon as the database answers. The server calls flush() on a timer.
 const waiting=[];
 function flush(){
  while(waiting.length){
   try{waiting[0]();}catch(e){if(e.offline)throw e;log.error('[store] a late change was refused:',String(e.message).slice(0,200));}
   waiting.shift();
  }
 }
 function surely(work){
  try{flush();work();}
  catch(e){if(!e.offline)throw e;waiting.push(work);log.error('[store] the database is away,',waiting.length,'change(s) wait for it');}
 }
 // A new account starts with startBalance; that grant is in the ledger too.
 const ensure=user=>{if(q.ensure.run(user,startBalance).changes&&startBalance)q.journal.run(user,startBalance,'start',null,Date.now());};
 // Callers run this inside tx(). The CHECK on balances refuses to go below zero.
 const credit=(user,amount,kind,ref=null)=>{amount=Math.round(amount*100)/100;ensure(user);q.add.run(amount,user);q.journal.run(user,amount,kind,ref,Date.now());};
 // Bonus S$ moves, inside tx() like credit. The CHECK refuses to go below zero.
 // Bonus S$ can hold cents (a daily pack gives $0.15); it pays for entries in whole dollars
 // only.
 const bonusCredit=(user,amount,kind,ref=null)=>{amount=Math.round(amount*100)/100;if(!amount)return;q.bonusEnsure.run(user);q.bonusAdd.run(amount,user);q.bonusJournal.run(user,amount,kind,ref,Date.now());};
 const bonusOf=user=>q.bonus.get(user)?.balance??0;
 // A held entry goes back: the cash part to the balance, the bonus part to bonus S$.
 const giveBack=(user,row,kind,ref)=>{const b=row.bonus||0;if(row.amount-b)credit(user,row.amount-b,kind,ref);if(b)bonusCredit(user,b,'bonus_back',ref);};

 const ledger={
  balance:user=>q.balance.get(user)?.balance??startBalance,
  bonus:bonusOf,
  // What a player can put down: cash, plus bonus S$ where bonus is allowed (wheel tables).
  available:(user,useBonus=false)=>ledger.balance(user)+(useBonus?Math.floor(bonusOf(user)):0),
  exists:user=>Boolean(q.exists.get(user)),
  ensure:user=>tx(()=>ensure(user)),
  // A player sits down: the stake leaves the balance and is held for the table.
  // useBonus: bonus S$ pays first (whole dollars), cash the rest.
  hold:(user,tableId,amount,{useBonus=false}={})=>{flush();tx(()=>{
   const b=useBonus?Math.min(Math.floor(bonusOf(user)),amount):0;
   if(amount-b)credit(user,-(amount-b),'stake',tableId);
   if(b)bonusCredit(user,-b,'bonus_stake',tableId);
   q.hold.run(tableId,user,amount,b);
  });},
  // A player leaves before the start: their stake comes back.
  release:(user,tableId)=>surely(()=>tx(()=>{const row=q.held.get(tableId,user);if(row){giveBack(user,row,'stake_back',tableId);q.unhold.run(tableId,user);}})),
  // A party leader pays for fewer seats than before: the difference comes back. Party entries are always cash.
  shrink:(user,tableId,amount)=>surely(()=>tx(()=>{const row=q.held.get(tableId,user);if(row&&row.amount>amount){credit(user,row.amount-amount,'stake_back',tableId);q.holdLess.run(amount,tableId,user);}})),
  // The table is over: nothing is held any more, these players are paid, and the
  // house keeps what is left (or pays in, when a colour's prize is above the pot).
  // A payout on an entry made with bonus S$ is paid back as bonus S$ in the same share.
  settle:(tableId,payouts)=>surely(()=>tx(()=>{
   const rows=new Map(q.heldAll.all(tableId).map(r=>[r.user,r]));
   const held=q.heldTable.get(tableId).total;let paid=0;
   q.unholdTable.run(tableId);
   for(const [user,amount] of payouts){
    const r=rows.get(user),b=r&&r.bonus?Math.floor(amount*r.bonus/r.amount):0;
    if(amount-b)credit(user,amount-b,'payout',tableId);
    if(b)bonusCredit(user,b,'bonus_payout',tableId);
    paid+=amount;
   }
   if(held!==paid)q.journal.run('#house',held-paid,'house',tableId,Date.now());
  })),
 };

 const refunded=refundHolds?tx(()=>{
  const rows=q.holds.all();
  for(const row of rows)giveBack(row.user,row,'stake_back','restart');
  q.clearHolds.run();return rows.length;
 }):0;
 if(refunded)log.log('[store] refunded',refunded,'stake(s) held by tables that ended with the last restart');
 q.expire.run(Date.now());

 return {
  ledger,flush,surely,
  ping:()=>{q.meta.get('ping');},
  sessions:()=>q.sessions.all(),
  saveSession:(token,user,expires)=>{q.session.run(token,user,expires);},
  dropSession:token=>{q.dropSession.run(token);},
  expireSessions:()=>{q.expire.run(Date.now());},
  profiles:()=>q.profiles.all(),
  saveProfile:(user,{name,avatar})=>{q.profile.run(user,name,avatar??null);},
  // Made-up results of one mode (ids "demo-…" from demo.mjs), with each player's line: for a mode the demo no longer fakes.
  dropDemoResults:(kind,format)=>tx(()=>{
   db.prepare("DELETE FROM player_results WHERE result_id IN (SELECT id FROM results WHERE id LIKE 'demo-%' AND kind=? AND format=?)").run(kind,format);
   return db.prepare("DELETE FROM results WHERE id LIKE 'demo-%' AND kind=? AND format=?").run(kind,format).changes;
  }),
  meta:key=>q.meta.get(key)?.value??null,
  setMeta:(key,value)=>{q.setMeta.run(key,value);},
  // A paid-out match: what each player won or lost against their entry.
  saveResult:r=>tx(()=>{
   q.result.run(r.tableId,r.kind,r.format,r.stake,r.prize,r.each,JSON.stringify(r.winners),r.score??null,r.finishedAt,r.times??null,r.pot??null,r.private?1:0);
   for(const user of r.players){const paid=(r.paid||r.winners).includes(user);q.playerResult.run(user,r.tableId,r.winners.includes(user)?1:0,(paid?r.each:0)-r.stake,r.finishedAt);}
  }),
  recentResults:n=>q.recent.all(n).map(resultRow),
  history:(user,n)=>q.history.all(user,n).map(r=>({...resultRow(r),won:Boolean(r.won),delta:r.delta})),
  stats:user=>{const x=q.stats.get(user);return {played:x.played,wins:x.wins,net:x.net};},
  leaderboard:({since=0,mode='all',limit=50}={})=>q.leaderboard.all(since,mode,mode,mode,limit).map(x=>({user:x.user,name:x.name??null,avatar:x.avatar??null,played:x.played,wins:x.wins,net:x.net})),
  topSpins:(since,limit=10)=>q.topSpins.all(since,limit).map(x=>({user:x.user,name:x.name??null,avatar:x.avatar??null,times:x.times,won:x.won})),
  // Smurf checks, bans and the operator's log.
  saveCheck:(user,{level,faceit,leetify,warning,tag})=>{q.check.run(user,level??null,faceit?JSON.stringify(faceit):null,leetify?JSON.stringify(leetify):null,warning?JSON.stringify(warning):null,tag??null,Date.now());},
  check:user=>{const c=q.getCheck.get(user);if(!c)return null;return {level:c.level,faceit:c.faceit?JSON.parse(c.faceit):null,leetify:c.leetify?JSON.parse(c.leetify):null,warning:c.warning?JSON.parse(c.warning):null,tag:c.tag,reviewed:Boolean(c.reviewed),checked:c.checked};},
  setReviewed:(user,on)=>{q.review.run(on?1:0,user);},
  ban:(user,{reason,actor,auto})=>{q.ban.run(user,String(reason).slice(0,200),actor,auto?1:0,Date.now());},
  unban:user=>q.unban.run(user).changes>0,
  bans:()=>q.bans.all().map(b=>({user:b.user,reason:b.reason,actor:b.actor,auto:Boolean(b.auto),at:b.at})),
  log:(actor,action,target=null,detail=null)=>{q.log.run(Date.now(),actor,action,target,detail===null?null:String(detail).slice(0,500));},
  logs:(n=100,target=null)=>(target?q.logsFor.all(target,n):q.logs.all(n)).map(x=>({at:x.at,actor:x.actor,action:x.action,target:x.target,detail:x.detail})),
  levelRows:minMatches=>q.levelRows.all(minMatches),
  // Back office numbers. Demo players and made-up results are left out.
  overview:since=>{
   const house=q.house.get(since),staked=q.volume.get(since).staked-q.backs.get(since).back;
   return {house:house.net,settled:house.n,staked,players:q.activeUsers.get(since).n,
    matches:q.resultCount.all(since).map(x=>({kind:x.kind,format:x.format,n:x.n})),
    spins:q.spins.all(since).map(x=>({times:x.times,n:x.n,paid:x.paid,pot:x.pot}))};
  },
  // What the house gained or lost per UTC day; a day is counted from 1970. Days without a change are left out.
  houseDays:since=>q.houseDays.all(since).map(x=>({day:Number(x.day),net:Number(x.net)})),
  players:({q:term='',filter='all',limit=100}={})=>{const t=String(term).trim();return q.players.all(t,'%'+t+'%',t,filter,filter,filter,limit).map(x=>({user:x.user,name:x.name,avatar:x.avatar,balance:x.balance??0,level:x.level,warning:x.warning?JSON.parse(x.warning):null,tag:x.tag,reviewed:Boolean(x.reviewed),checked:x.checked,banned:x.banned,banAuto:Boolean(x.banAuto),played:x.played,wins:x.wins,net:x.net,lastSeen:x.lastSeen}));},
  flagCounts:()=>{const f=q.flagCounts.get();return {warned:f.warned??0,tagged:f.tagged??0,flagged:f.flagged??0,banned:q.banCount.get().n};},
  // The last finished match both played in, or null.
  sharedMatch:(a,b)=>q.shared.get(a,b)?.id??null,
  saveReport:({reporter,target,reason,note,tableId})=>{q.report.run(Date.now(),reporter,target,reason,note||null,tableId??null);},
  reportedSince:(reporter,since)=>q.reportsBy.all(reporter,since).map(x=>x.target),
  // Open reports, or every report about one player.
  reports:(target='',n=100)=>q.reports.all(target,target,n).map(x=>({id:x.id,at:x.at,reporter:x.reporter,reporterName:x.reporterName,target:x.target,targetName:x.targetName,reason:x.reason,note:x.note,match:x.table_id?.slice(0,8).toUpperCase()??null,closed:Boolean(x.closed)})),
  openReports:()=>q.reportCount.get().n,
  closeReport:id=>q.closeReport.get(id)?.target??null,
  ledgerFor:(user,n=30)=>q.ledgerFor.all(user,n),
  // For crypto/wallet.mjs: its own tables in the same file, and the same all-or-nothing money moves.
  bonusFor:(user,n=30)=>q.bonusFor.all(user,n),
  // journal: a ledger line with no balance behind it ('#house': what promotions cost or give back)
  money:{db,tx,credit,ensure,bonusCredit,bonusOf,journal:(user,amount,kind,ref=null)=>q.journal.run(user,amount,kind,ref,Date.now())},
  close:()=>{try{flush();}catch{log.error('[store] closed with',waiting.length,'change(s) not written: those entries are refunded at the next start');}db.close();},
 };
}
