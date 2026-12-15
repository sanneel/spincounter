// Behaviour that matters once many players are on the site.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {makeLobby} from './tables.mjs';

const ids=n=>Array.from({length:n},(_,i)=>String(76561198000000000n+BigInt(1000+i)));
async function app(t,users,env={}){
 const site=build({LOCAL_TEST_LOGIN:'yes',STEAM_ALLOWLIST:ids(users).join(','),...env});
 await new Promise(r=>site.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+site.server.address().port;
 t.after(()=>site.server.close());
 const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:site.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const cookies=[];for(const id of ids(users))cookies.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 const get=(cookie,headers={})=>fetch(base+'/api/state',{headers:{cookie:cookie??'',...headers}});
 return {post,get,cookies,state:async c=>(await get(c)).json()};
}

test('signing in more players than before does not sign anyone out',async t=>{
 const {state,cookies}=await app(t,400);
 assert.ok((await state(cookies[0])).me);assert.ok((await state(cookies[399])).me);
});

test('quick play joins the matching table, and opens one only when there is none',async t=>{
 const {post,state,cookies:[a,b,c]}=await app(t,3);
 const want={kind:'classic',format:'1v1',stake:10};
 assert.equal((await post('/api/play',a,want)).status,200);
 assert.equal((await state(c)).lobby.quick['classic|1v1|10'].taken,1);
 assert.equal((await post('/api/play',b,want)).status,200);
 assert.equal((await state(a)).table.taken,2);
 assert.equal((await state(c)).lobby.tables,1);
 await post('/api/play',c,want);
 assert.equal((await state(c)).lobby.tables,2,'the first table is full, so a second one opens');
 assert.equal((await post('/api/play',c,want)).status,409);
 assert.equal((await state(a)).me.balance,990);
});

test('the list stays short however many tables are open, and quick play still searches all of them',()=>{
 const provider={servers:[{players:12}]},balances=new Map();
 const lobby=makeLobby({provider,balances,profiles:new Map(),prewarm:false});
 const first=lobby.create('first',{kind:'classic',format:'1v1',stake:5});
 for(let i=0;i<300;i++)lobby.create('player'+i,{kind:'classic',format:'1v1',stake:50});
 lobby.create('awp',{kind:'classic',format:'1v1awp',stake:5});
 const view=lobby.view(null);
 assert.equal(view.lobby.tables,302);assert.equal(view.lobby.waiting,302);
 assert.equal(view.tables.length,11,'ten per format, plus the only AWP table');
 assert.ok(!view.tables.some(x=>x.id===first.id));
 assert.equal(lobby.play('late',{kind:'classic',format:'1v1',stake:5}).id,first.id);
 assert.equal(lobby.view('late').table.taken,2);
});

test('an unchanged state is answered with 304, and a change sends it again',async t=>{
 const {post,get,cookies:[a,b]}=await app(t,2);
 const one=await get(a),tag=one.headers.get('etag');assert.ok(tag);
 assert.equal((await get(a,{'If-None-Match':tag})).status,304);
 await post('/api/play',b,{kind:'classic',format:'1v1',stake:5});
 const two=await get(a,{'If-None-Match':tag});
 assert.equal(two.status,200);assert.equal((await two.json()).tables.length,1);
});

test('a finished match shows on the home page and in both players\' profiles',async t=>{
 const {post,get,state,cookies:[a,b,c]}=await app(t,3);
 const want={kind:'classic',format:'1v1',stake:10};
 await post('/api/play',a,want);await post('/api/play',b,want);
 await post('/api/ready',a);await post('/api/ready',b);await new Promise(r=>setTimeout(r,60));
 assert.equal((await post('/api/mock-result',a,{team:0})).status,200);
 const home=await state(c);
 assert.equal(home.recent.length,1);assert.equal(home.recent[0].each,18,'the 20 pot less the 10% commission');assert.equal(home.recent[0].winners.length,1);
 const read=async cookie=>{const base=(await get(cookie)).url.replace('/api/state','');return (await fetch(base+'/api/profile',{headers:{cookie}})).json();};
 const pa=await read(a),pb=await read(b);
 assert.deepEqual(pa.stats,{played:1,wins:1,net:8});assert.equal(pa.matches[0].delta,8);
 assert.deepEqual(pb.stats,{played:1,wins:0,net:-10});assert.equal(pb.matches[0].won,false);
 assert.equal((await fetch((await get(c)).url.replace('/api/state','/api/profile'))).status,401);
});
