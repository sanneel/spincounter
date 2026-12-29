// Friends: one row per pair of players. A declined request keeps its row, so the same player cannot ask again
// every minute; to them it still looks like a request that was sent.
export const FRIENDS_MAX=200, ASKS_PER_DAY=20;
const DAY=24*3600e3, ASK_AGAIN=30*DAY;
const fail=(code,message)=>Object.assign(new Error(message),{code});

export function makeFriends({store,now=()=>Date.now()}){
 const {db}=store.money;
 db.exec(`CREATE TABLE IF NOT EXISTS friends(a TEXT NOT NULL,b TEXT NOT NULL,asker TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(a,b));
  CREATE INDEX IF NOT EXISTS friends_b ON friends(b);`);
 const q={
  pair:db.prepare('SELECT asker,state,at FROM friends WHERE a=? AND b=?'),
  put:db.prepare('INSERT INTO friends(a,b,asker,state,at) VALUES(?,?,?,?,?) ON CONFLICT(a,b) DO UPDATE SET asker=excluded.asker,state=excluded.state,at=excluded.at'),
  drop:db.prepare('DELETE FROM friends WHERE a=? AND b=?'),
  of:db.prepare("SELECT CASE WHEN a=? THEN b ELSE a END AS id,asker,state FROM friends WHERE (a=? OR b=?) AND state IN ('friends','asked') ORDER BY at DESC"),
  asked:db.prepare('SELECT COUNT(*) AS n FROM friends WHERE asker=? AND at>=?'),
 };
 // read on every page refresh, so kept in memory until something changes
 const cache=new Map();
 const pair=(x,y)=>x<y?[x,y]:[y,x];
 function of(user){
  let out=cache.get(user);
  if(!out){
   const rows=q.of.all(user,user,user);
   out={friends:rows.filter(r=>r.state==='friends').map(r=>r.id),asks:rows.filter(r=>r.state==='asked'&&r.asker!==user).map(r=>r.id)};
   if(cache.size>20000)cache.clear();
   cache.set(user,out);
  }
  return out;
 }
 function save(user,other,asker,state){q.put.run(...pair(user,other),asker,state,now());cache.delete(user);cache.delete(other);}
 const are=(user,other)=>of(user).friends.includes(other);
 // what user sees about other: none, sent, asked (other wants to be friends) or friends
 function state(user,other){
  const r=q.pair.get(...pair(user,other));
  if(!r||(r.state==='declined'&&(r.asker!==user||now()-r.at>ASK_AGAIN)))return 'none';
  return r.state==='friends'?'friends':r.asker===user?'sent':'asked';
 }
 function room(user,other){
  if(of(user).friends.length>=FRIENDS_MAX)throw fail(409,'You have '+FRIENDS_MAX+' friends, which is the most you can have');
  if(of(other).friends.length>=FRIENDS_MAX)throw fail(409,'This player cannot have more friends');
 }
 function add(user,other){
  if(user===other)throw fail(400,'You cannot add yourself');
  const s=state(user,other);
  if(s==='friends')throw fail(409,'You are already friends');
  if(s==='sent')throw fail(409,'You already sent a request');
  room(user,other);
  if(s==='asked')return save(user,other,other,'friends');
  if(q.asked.get(user,now()-DAY).n>=ASKS_PER_DAY)throw fail(429,'You can send '+ASKS_PER_DAY+' friend requests a day. Try again tomorrow.');
  save(user,other,user,'asked');
 }
 function decline(user,other){
  if(state(user,other)!=='asked')throw fail(404,'There is no request from this player');
  save(user,other,other,'declined');
 }
 function remove(user,other){
  if(!are(user,other))throw fail(404,'You are not friends');
  q.drop.run(...pair(user,other));cache.delete(user);cache.delete(other);
 }
 return {of,are,state,add,decline,remove};
}
