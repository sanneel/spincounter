// Money and sign-ins across a restart, on a real database file.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from './server.mjs';
import {openStore} from './store.mjs';

const IDS=['76561198000000101','76561198000000102','76561198000000103','76561198000000104'];
const quiet={log(){}};
// Windows cannot delete an open database, so closers run before the folder goes.
function tmp(t){
 const dir=mkdtempSync(join(tmpdir(),'spin-store-')),closers=[];
 t.after(async()=>{for(const close of closers)await close();rmSync(dir,{recursive:true,force:true});});
 return {path:join(dir,'test.db'),closeLater:close=>closers.push(close)};
}
async function start(path){
 const app=build({LOCAL_TEST_LOGIN:'yes',DATABASE_PATH:path});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 const post=(p,cookie,payload)=>fetch(base+p,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const state=async cookie=>(await fetch(base+'/api/state',{headers:{cookie}})).json();
 const login=async id=>(await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0];
 return {base,app,post,state,login,stop:app.stop};
}
const tick=()=>new Promise(r=>setTimeout(r,60));

test('the health check fails when the database does not answer',async t=>{
 const {path}=tmp(t),{base,app}=await start(path),health=()=>fetch(base+'/healthz').then(r=>r.status);
 t.after(()=>app.server.closeAllConnections());t.after(()=>app.server.close());
 assert.equal(await health(),200);app.store.close();assert.equal(await health(),503);
});

test('a restart keeps balances and sign-ins, and returns stakes held by tables that ended with it',async t=>{
 const {path,closeLater}=tmp(t);
 let site=await start(path);
 const [a,b,c,d]=await Promise.all(IDS.map(site.login));
 // a and b finish a match; c waits at an open table; d stays out
 await site.post('/api/play',a,{kind:'classic',format:'1v1',stake:100});
 await site.post('/api/play',b,{kind:'classic',format:'1v1',stake:100});
 await site.post('/api/ready',a);await site.post('/api/ready',b);await tick();
 assert.equal((await site.post('/api/mock-result',a,{team:0})).status,200);
 const before=[(await site.state(a)).me.balance,(await site.state(b)).me.balance];
 assert.equal(before[0]+before[1],2000-20,'the house kept the 10% commission on the 200 pot');
 await site.post('/api/play',c,{kind:'classic',format:'1v1',stake:50});
 assert.equal((await site.state(c)).me.balance,950);
 await site.post('/api/logout',d);
 await site.stop();

 site=await start(path);closeLater(site.stop);
 assert.equal((await site.state(a)).me.balance,before[0]);
 assert.equal((await site.state(b)).me.balance,before[1]);
 const back=await site.state(c);
 assert.equal(back.me.balance,1000,'the held stake came back');
 assert.equal(back.table,null);
 assert.ok(back.me.name,'the name is kept too');
 assert.equal((await site.state(d)).me,null,'a signed-out session stays signed out');
});

test('a refund on start happens once, and a balance cannot go below zero',t=>{
 const {path,closeLater}=tmp(t);
 let store=openStore(path,{log:quiet});
 store.ledger.hold('p','table',400);store.close();
 store=openStore(path,{log:quiet});assert.equal(store.ledger.balance('p'),1000);store.close();
 store=openStore(path,{log:quiet});closeLater(()=>store.close());
 assert.equal(store.ledger.balance('p'),1000);
 assert.throws(()=>store.ledger.hold('p','other',1001));
 assert.equal(store.ledger.balance('p'),1000,'nothing half-done');
});

test('the leaderboard ranks players by points won, per mode and since a time',t=>{
 const {path,closeLater}=tmp(t);
 const store=openStore(path,{log:quiet});closeLater(()=>store.close());
 const save=(id,kind,format,winners,players,finishedAt)=>store.saveResult({tableId:id,kind,format,stake:10,prize:20,each:20,winners,players,finishedAt});
 store.saveProfile('a',{name:'Ann'});
 save('t1','classic','1v1',['a'],['a','b'],1000);
 save('t2','spin','1v1',['b'],['a','b'],2000);
 save('t3','classic','1v1',['a'],['a','b'],3000);
 assert.deepEqual(store.leaderboard().map(x=>[x.user,x.name,x.played,x.wins,x.net]),[['a','Ann',3,2,10],['b',null,3,1,-10]]);
 assert.deepEqual(store.leaderboard({mode:'spin'}).map(x=>x.user),['b','a']);
 assert.deepEqual(store.leaderboard({mode:'5v5'}),[]);
 assert.deepEqual(store.leaderboard({since:2500}).map(x=>[x.user,x.net]),[['a',10],['b',-10]],'only matches since the time count');
});

test('the X Leaderboard lists each player once, with their biggest public wheel win since a time',t=>{
 const {path,closeLater}=tmp(t);
 const store=openStore(path,{log:quiet});closeLater(()=>store.close());
 const save=(id,winner,times,finishedAt,more={})=>store.saveResult({tableId:id,kind:'spin',format:'1v1',stake:10,prize:10*times,each:10*times,times,winners:[winner],players:['a','b','c','d'],finishedAt,...more});
 store.saveProfile('a',{name:'Ann'});
 save('old','d',100,500);save('a1','a',3,1000);save('a2','a',10,2000);save('b1','b',10,3000,{stake:20,prize:200,each:200});save('c1','c',10,1500);
 save('private','d',50,2500,{private:true});save('duel','d',null,2600,{kind:'classic'});
 assert.deepEqual(store.topSpins(1000).map(x=>[x.user,x.name,x.times,x.won]),[['b',null,10,200],['c',null,10,100],['a','Ann',10,100]]);
 assert.deepEqual(store.topSpins(1000,1).map(x=>x.user),['b']);
 assert.deepEqual(store.topSpins(4000),[]);
});
