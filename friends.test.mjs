// Friends, and private 1v1 challenges to one of them or by link.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {makeFriends,ASKS_PER_DAY} from './friends.mjs';

const IDS=Array.from({length:4},(_,i)=>'7656119800000010'+(i+1)),START=1000;
async function site(t){
 const app=build({LOCAL_TEST_LOGIN:'yes'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port;
 const post=async(path,cookie,body={})=>{const r=await fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json(),cookie:r.headers.getSetCookie()[0]?.split(';')[0]};};
 const get=async(path,cookie)=>{const r=await fetch(base+path,{headers:{cookie:cookie??''}});return {status:r.status,body:await r.json()};};
 const state=async who=>(await get('/api/state',who)).body;
 const users=[];for(const id of IDS)users.push((await post('/api/test-login',null,{id})).cookie);
 const keys=[];for(const u of users)keys.push((await state(u)).me.key);
 const befriend=async(i,j)=>{assert.equal((await post('/api/friend',users[i],{player:keys[j],action:'add'})).status,200);assert.equal((await post('/api/friend',users[j],{player:keys[i],action:'add'})).status,200);};
 const challenge=(i,stake,j)=>post('/api/challenge',users[i],{stake,player:j===undefined?undefined:keys[j]});
 async function play(winner,loser){
  await post('/api/ready',users[winner]);await post('/api/ready',users[loser]);
  for(let i=0;i<50&&(await state(users[winner])).table.current?.state!=='live';i++)await new Promise(r=>setTimeout(r,20));
  assert.equal((await post('/api/mock-result',users[winner],{team:0})).status,200);
 }
 return {...app,post,get,state,users,keys,befriend,challenge,play};
}

test('a friend request is accepted, declined or undone, and shows no Steam ID',async t=>{
 const s=await site(t),[a,b,c]=s.users,friend=(who,i,action)=>s.post('/api/friend',who,{player:s.keys[i],action});
 const seen=async(who,i)=>(await s.get('/api/player/'+s.keys[i],who)).body.friend;
 assert.equal((await friend(null,1,'add')).status,401);
 assert.equal((await friend(a,0,'add')).status,400,'not yourself');
 assert.equal((await friend(a,1,'add')).status,200);
 assert.equal((await friend(a,1,'add')).status,409);
 assert.equal(await seen(a,1),'sent');assert.equal(await seen(b,0),'asked');assert.equal((await s.state(b)).me.friendAsks,1);
 assert.deepEqual((await s.get('/api/friends',a)).body.friends,[],'not friends until the other says yes');
 assert.equal((await friend(b,0,'add')).status,200);
 const list=(await s.get('/api/friends',a)).body,text=JSON.stringify(list);
 assert.equal(list.friends[0].key,s.keys[1]);assert.equal(list.friends[0].status,'online');
 for(const id of IDS)assert.ok(!text.includes(id));
 assert.equal((await friend(b,0,'remove')).status,200);assert.equal(await seen(a,1),'none');
 // a declined player is not told, and cannot ask again; the one who declined can
 await friend(c,0,'add');assert.equal((await friend(a,2,'decline')).status,200);
 assert.equal(await seen(c,0),'sent');assert.equal((await friend(c,0,'add')).status,409);
 assert.equal(await seen(a,2),'none');assert.equal((await friend(a,2,'add')).status,200);assert.equal(await seen(c,0),'asked');
 assert.equal((await s.get('/api/friends')).status,401);
});

test('friend requests have a daily limit and friends survive a restart',()=>{
 const store=openStore(':memory:'),f=makeFriends({store});
 for(let i=0;i<ASKS_PER_DAY;i++)f.add('me','p'+i);
 assert.throws(()=>f.add('me','one more'),/a day/);
 f.add('p1','me');assert.equal(makeFriends({store}).are('me','p1'),true);
});

test('a challenge reaches only the friend it was sent to and stays out of the lobby',async t=>{
 const s=await site(t),[a,b,c]=s.users;
 assert.equal((await s.challenge(0,10,1)).status,403,'friends only');
 await s.befriend(0,1);
 assert.equal((await s.challenge(0,0,1)).status,400);
 assert.equal((await s.challenge(0,10,1)).status,200);
 const mine=await s.state(a),id=mine.table.id;assert.equal(mine.me.balance,START-10);
 const [x]=(await s.state(b)).challenges;assert.equal(x.id,id);assert.ok(x.from.name);
 const other=await s.state(c);assert.deepEqual(other.challenges,[]);assert.deepEqual(other.tables,[]);assert.equal(other.lobby.tables,0);
 await s.post('/api/play',c,{kind:'classic',format:'1v1',stake:10});
 assert.notEqual((await s.state(c)).table.id,id,'Quick Play never lands on a challenge');
 await s.post('/api/leave',c);
 assert.equal((await s.post('/api/join',c,{tableId:id})).status,403);
 assert.equal((await s.get('/api/table/'+id,c)).body.table.reserved,true);
 assert.equal((await s.post('/api/challenge/decline',c,{tableId:id})).status,404);
 assert.equal((await s.post('/api/join',b,{tableId:id})).status,200);
 assert.deepEqual((await s.state(b)).challenges,[]);
 assert.equal((await s.challenge(2,10,1)).status,403);
});

test('a declined challenge can go to someone else by link; asking again at once is refused',async t=>{
 const s=await site(t),[a,b,c]=s.users;await s.befriend(0,1);await s.challenge(0,10,1);
 const id=(await s.state(a)).table.id;
 assert.equal((await s.post('/api/challenge/decline',b,{tableId:id})).status,200);
 assert.match((await s.state(a)).table.notice,/declined/);assert.deepEqual((await s.state(b)).challenges,[]);
 assert.equal((await s.post('/api/join',c,{tableId:id})).status,200);
 assert.equal((await s.state(c)).table.notice,null,'the next player does not see who declined');
 // the challenge ends with the player who made it and both entries come back
 await s.post('/api/leave',a);
 for(const u of [a,c]){const x=await s.state(u);assert.equal(x.table,null);assert.equal(x.me.balance,START);}
 assert.equal((await s.challenge(0,10,1)).status,429);
});

test('a friend at another table cannot be challenged; one looking at a result can',async t=>{
 const s=await site(t),[a,b]=s.users;await s.befriend(0,1);
 await s.post('/api/play',b,{kind:'classic',format:'1v1',stake:20});
 assert.equal((await s.get('/api/friends',a)).body.friends[0].status,'playing');
 assert.equal((await s.challenge(0,10,1)).status,409);
 await s.post('/api/leave',b);
 await s.challenge(0,10,1);await s.post('/api/join',b,{tableId:(await s.state(a)).table.id});await s.play(0,1);
 assert.equal((await s.state(b)).table.phase,'complete');
 assert.equal((await s.challenge(0,10,1)).status,200,'both results are still open');
 const [again]=(await s.state(b)).challenges;assert.ok(again);
 assert.equal((await s.post('/api/join',b,{tableId:again.id})).status,200);
 assert.equal((await s.state(b)).table.id,again.id);
});

test('a challenge pays like any 1v1 but does not count on the leaderboard or in recent results',async t=>{
 const s=await site(t),[a,b,c]=s.users;
 assert.equal((await s.challenge(0,100)).status,200,'by link, no friend needed');
 const id=(await s.state(a)).table.id,shown=(await s.get('/api/table/'+id)).body.table;
 assert.equal(shown.private,true);assert.ok(shown.from.name);assert.equal(shown.teams,null);
 await s.post('/api/join',b,{tableId:id});await s.play(0,1);
 assert.equal((await s.state(a)).me.balance,START-100+180);assert.equal((await s.state(b)).me.balance,START-100);
 assert.deepEqual((await s.state(c)).recent,[]);assert.deepEqual(s.store.recentResults(8),[]);
 assert.deepEqual((await s.get('/api/leaderboard')).body.rows,[]);
 assert.equal((await s.get('/api/profile',a)).body.stats.played,1);
});
