// Demo matches: made-up players keep tables open in every mode and fill results and the leaderboard.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {DEMO_TABLES,DEMO_NAMES,demoId,isDemoId,demoResult} from './demo.mjs';
import {COMMISSION_DEFAULT} from './tables.mjs';

async function start(env){
 const app=build({LOCAL_TEST_LOGIN:'yes',...env});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const post=(p,cookie,payload)=>fetch(base+p,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const get=async(p,cookie)=>(await fetch(base+p,{headers:{cookie:cookie??''}})).json();
 const login=async id=>(await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0];
 const stop=async()=>{app.server.closeAllConnections();await new Promise(r=>app.server.close(r));app.store.close();};
 return {app,post,get,login,stop};
}

test('demo player IDs can never be real Steam accounts',()=>{
 for(const i of [0,DEMO_NAMES.length-1]){
  const id=demoId(i);
  assert.match(id,/^\d{17}$/);
  assert.ok(isDemoId(id));
  assert.ok(BigInt(id)<76561197960265729n,'below the SteamID64 range');
 }
 assert.ok(!isDemoId('76561198000000101'));
});

test('a made-up result pays like a real one',()=>{
 for(let i=0;i<200;i++){
  const r=demoResult(1);
  assert.ok(r.winners.every(w=>r.players.includes(w)));
  if(r.kind==='spin')assert.equal(r.players.length,4);
  if(r.format==='5v5'){assert.equal(r.players.length,10);assert.equal(r.winners.length,5);assert.equal(r.each,Math.floor((r.stake*10-Math.floor(r.stake*10*COMMISSION_DEFAULT/100))/5));}
  assert.ok(!(r.kind==='classic'&&r.format==='1v1'),'no made-up duels');
 }
});

test('with demo matches on, every mode has open tables and the results are filled',async t=>{
 const site=await start({DEMO_MATCHES:'on'});t.after(site.stop);
 const state=await site.get('/api/state');
 const open=state.tables;
 assert.equal(open.length,DEMO_TABLES.length);
 for(const spec of DEMO_TABLES){
  const x=open.find(o=>o.kind===spec.kind&&o.format===spec.format&&o.stake===spec.stake);
  assert.ok(x,'a '+spec.kind+' '+spec.format+' table at '+spec.stake);
  assert.equal(x.taken,spec.fill);
  assert.ok(x.taken<x.total,'a seat is left for a real player');
 }
 assert.ok(state.recent.length>0);
 const board=await site.get('/api/leaderboard?period=week&mode=all');
 assert.ok(board.rows.length>=10);
 assert.ok(board.rows.every(r=>DEMO_NAMES.includes(r.name)));

 assert.ok(!open.some(o=>o.kind==='classic'&&o.format==='1v1'),'no made-up duels');
 // A real player takes the last seat of a demo wheel table, gets ready, and plays it.
 const me=await site.login('76561198000000101');
 const duel=open.find(o=>o.kind==='spin'&&o.stake===25);
 assert.equal((await site.post('/api/join',me,{tableId:duel.id})).status,200);
 assert.equal((await site.post('/api/ready',me)).status,200);
 let mine=null;
 for(let i=0;i<50&&mine?.phase!=='playing';i++){await new Promise(r=>setTimeout(r,100));mine=(await site.get('/api/state',me)).table;}
 assert.equal(mine.phase,'playing','the demo players were ready');

 // The taken table is replaced by a fresh one on the next round.
 site.app.demo.refill();
 const again=(await site.get('/api/state')).tables;
 assert.equal(again.length,DEMO_TABLES.length);
 assert.ok(!again.some(o=>o.id===duel.id));
});

test('demo matches stay off unless switched on (or on Render)',async t=>{
 const site=await start({});t.after(site.stop);
 const state=await site.get('/api/state');
 assert.equal(state.tables.length,0);
 assert.equal(state.recent.length,0);
});
