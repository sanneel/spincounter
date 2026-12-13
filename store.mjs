// What must survive a restart: balances, sign-ins and names. SQLite through
// Node's built-in node:sqlite, so there is nothing to install. One server
// process only: on start it refunds every stake still held, which would be
// wrong if another process were using the same file.
//
// Tables and matches stay in memory. A restart therefore ends them, and the
// stakes held for them go back to the players.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {START_BALANCE} from './tables.mjs';

// startBalance: what a new account gets. Test points: START_BALANCE. Real money: 0.
// refundHolds: only the web server refunds held stakes at start; a second tool
// opening the same file (none does today) must pass false.
export function openStore(path=':memory:',{log=console,startBalance=START_BALANCE,refundHolds=true}={}){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
 const db=new DatabaseSync(path);
 // WAL with NORMAL sync: a crashed or restarted process loses nothing.
 // (A power cut can lose the last moments.)
 db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;
  CREATE TABLE IF NOT EXISTS balances(user TEXT PRIMARY KEY,balance INTEGER NOT NULL CHECK(balance>=0));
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
  CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,user TEXT NOT NULL,amount INTEGER NOT NULL,kind TEXT NOT NULL,ref TEXT,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user,id);`);
 // databases made before table colours existed
 if(!db.prepare('PRAGMA table_info(results)').all().some(c=>c.name==='color'))db.exec('ALTER TABLE results ADD COLUMN color TEXT');

 const q={
  balance:db.prepare('SELECT balance FROM balances WHERE user=?'),
  ensure:db.prepare('INSERT OR IGNORE INTO balances(user,balance) VALUES(?,?)'),
  add:db.prepare('UPDATE balances SET balance=balance+? WHERE user=?'),
  hold:db.prepare('INSERT INTO holds(table_id,user,amount) VALUES(?,?,?)'),
  held:db.prepare('SELECT amount FROM holds WHERE table_id=? AND user=?'),
  unhold:db.prepare('DELETE FROM holds WHERE table_id=? AND user=?'),
  unholdTable:db.prepare('DELETE FROM holds WHERE table_id=?'),
  holds:db.prepare('SELECT user,amount FROM holds'),
  clearHolds:db.prepare('DELETE FROM holds'),
  session:db.prepare('INSERT OR REPLACE INTO sessions(token,user,expires) VALUES(?,?,?)'),
  dropSession:db.prepare('DELETE FROM sessions WHERE token=?'),
  expire:db.prepare('DELETE FROM sessions WHERE expires<?'),
  sessions:db.prepare('SELECT token,user,expires FROM sessions ORDER BY expires'),
  profile:db.prepare('INSERT OR REPLACE INTO profiles(user,name,avatar) VALUES(?,?,?)'),
  profiles:db.prepare('SELECT user,name,avatar FROM profiles'),
  meta:db.prepare('SELECT value FROM meta WHERE key=?'),
  setMeta:db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)'),
  result:db.prepare('INSERT OR IGNORE INTO results(id,kind,format,stake,prize,each_amount,winners,score,finished,color) VALUES(?,?,?,?,?,?,?,?,?,?)'),
  playerResult:db.prepare('INSERT OR IGNORE INTO player_results(user,result_id,won,delta,finished) VALUES(?,?,?,?,?)'),
  recent:db.prepare('SELECT * FROM results ORDER BY finished DESC LIMIT ?'),
  history:db.prepare('SELECT r.*,p.won,p.delta FROM player_results p JOIN results r ON r.id=p.result_id WHERE p.user=? ORDER BY p.finished DESC LIMIT ?'),
  stats:db.prepare('SELECT COUNT(*) AS played,COALESCE(SUM(won),0) AS wins,COALESCE(SUM(delta),0) AS net FROM player_results WHERE user=?'),
  // Players ranked by points won since a time, for one mode or all: spin, or a classic format (1v1, 5v5).
  leaderboard:db.prepare(`SELECT p.user,COUNT(*) AS played,SUM(p.won) AS wins,SUM(p.delta) AS net,pr.name,pr.avatar FROM player_results p JOIN results r ON r.id=p.result_id LEFT JOIN profiles pr ON pr.user=p.user
   WHERE p.finished>=? AND (?='all' OR (?='spin' AND r.kind='spin') OR (r.kind='classic' AND r.format=?)) GROUP BY p.user ORDER BY net DESC,wins DESC,played ASC LIMIT ?`),
  heldTable:db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM holds WHERE table_id=?'),
  journal:db.prepare('INSERT INTO ledger(user,amount,kind,ref,at) VALUES(?,?,?,?,?)'),
 };
 const resultRow=r=>({tableId:r.id,kind:r.kind,format:r.format,color:r.color??null,stake:r.stake,prize:r.prize,each:r.each_amount,winners:JSON.parse(r.winners),score:r.score,finishedAt:r.finished});
 // Every money change is all or nothing.
 function tx(work){
  db.exec('BEGIN IMMEDIATE');
  try{const out=work();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}
 }
 // A new account starts with startBalance; that grant is in the ledger too.
 const ensure=user=>{if(q.ensure.run(user,startBalance).changes&&startBalance)q.journal.run(user,startBalance,'start',null,Date.now());};
 // Callers run this inside tx(). The CHECK on balances refuses to go below zero.
 const credit=(user,amount,kind,ref=null)=>{ensure(user);q.add.run(amount,user);q.journal.run(user,amount,kind,ref,Date.now());};

 const ledger={
  balance:user=>q.balance.get(user)?.balance??startBalance,
  ensure:user=>tx(()=>ensure(user)),
  // A player sits down: the stake leaves the balance and is held for the table.
  hold:(user,tableId,amount)=>tx(()=>{credit(user,-amount,'stake',tableId);q.hold.run(tableId,user,amount);}),
  // A player leaves before the start: their stake comes back.
  release:(user,tableId)=>tx(()=>{const row=q.held.get(tableId,user);if(row){credit(user,row.amount,'stake_back',tableId);q.unhold.run(tableId,user);}}),
  // The table is over: nothing is held any more, these players are paid, and the
  // house keeps what is left (or pays in, when a colour's prize is above the pot).
  settle:(tableId,payouts)=>tx(()=>{
   const held=q.heldTable.get(tableId).total;let paid=0;
   q.unholdTable.run(tableId);
   for(const [user,amount] of payouts){credit(user,amount,'payout',tableId);paid+=amount;}
   if(held!==paid)q.journal.run('#house',held-paid,'house',tableId,Date.now());
  }),
 };

 const refunded=refundHolds?tx(()=>{
  const rows=q.holds.all();
  for(const {user,amount} of rows)credit(user,amount,'stake_back','restart');
  q.clearHolds.run();return rows.length;
 }):0;
 if(refunded)log.log('[store] refunded',refunded,'stake(s) held by tables that ended with the last restart');
 q.expire.run(Date.now());

 return {
  ledger,
  sessions:()=>q.sessions.all(),
  saveSession:(token,user,expires)=>{q.session.run(token,user,expires);},
  dropSession:token=>{q.dropSession.run(token);},
  expireSessions:()=>{q.expire.run(Date.now());},
  profiles:()=>q.profiles.all(),
  saveProfile:(user,{name,avatar})=>{q.profile.run(user,name,avatar??null);},
  meta:key=>q.meta.get(key)?.value??null,
  setMeta:(key,value)=>{q.setMeta.run(key,value);},
  // A paid-out match: what each player won or lost against their entry.
  saveResult:r=>tx(()=>{
   q.result.run(r.tableId,r.kind,r.format,r.stake,r.prize,r.each,JSON.stringify(r.winners),r.score??null,r.finishedAt,r.color??null);
   for(const user of r.players){const won=r.winners.includes(user);q.playerResult.run(user,r.tableId,won?1:0,(won?r.each:0)-r.stake,r.finishedAt);}
  }),
  recentResults:n=>q.recent.all(n).map(resultRow),
  history:(user,n)=>q.history.all(user,n).map(r=>({...resultRow(r),won:Boolean(r.won),delta:r.delta})),
  stats:user=>{const x=q.stats.get(user);return {played:x.played,wins:x.wins,net:x.net};},
  leaderboard:({since=0,mode='all',limit=50}={})=>q.leaderboard.all(since,mode,mode,mode,limit).map(x=>({user:x.user,name:x.name??null,avatar:x.avatar??null,played:x.played,wins:x.wins,net:x.net})),
  // For crypto/wallet.mjs: its own tables in the same file, and the same all-or-nothing money moves.
  money:{db,tx,credit,ensure},
  close:()=>db.close(),
 };
}
