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

export function openStore(path=':memory:',{log=console}={}){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
 const db=new DatabaseSync(path);
 // WAL with NORMAL sync: a crashed or restarted process loses nothing.
 // (A power cut can lose the last moments.)
 db.exec(`PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;
  CREATE TABLE IF NOT EXISTS balances(user TEXT PRIMARY KEY,balance INTEGER NOT NULL CHECK(balance>=0));
  CREATE TABLE IF NOT EXISTS holds(table_id TEXT NOT NULL,user TEXT NOT NULL,amount INTEGER NOT NULL,PRIMARY KEY(table_id,user));
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS profiles(user TEXT PRIMARY KEY,name TEXT NOT NULL,avatar TEXT);
  CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);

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
 };
 // Every money change is all or nothing.
 function tx(work){
  db.exec('BEGIN IMMEDIATE');
  try{const out=work();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}
 }
 const credit=(user,amount)=>{q.ensure.run(user,START_BALANCE);q.add.run(amount,user);};

 const ledger={
  balance:user=>q.balance.get(user)?.balance??START_BALANCE,
  ensure:user=>{q.ensure.run(user,START_BALANCE);},
  // A player sits down: the stake leaves the balance and is held for the table.
  hold:(user,tableId,amount)=>tx(()=>{credit(user,-amount);q.hold.run(tableId,user,amount);}),
  // A player leaves before the start: their stake comes back.
  release:(user,tableId)=>tx(()=>{const row=q.held.get(tableId,user);if(row){credit(user,row.amount);q.unhold.run(tableId,user);}}),
  // The table is over: nothing is held any more, and these players are paid.
  settle:(tableId,payouts)=>tx(()=>{q.unholdTable.run(tableId);for(const [user,amount] of payouts)credit(user,amount);}),
 };

 const refunded=tx(()=>{
  const rows=q.holds.all();
  for(const {user,amount} of rows)credit(user,amount);
  q.clearHolds.run();return rows.length;
 });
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
  close:()=>db.close(),
 };
}
