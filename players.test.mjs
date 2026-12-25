// Player profiles behind opaque keys, and reports from players to the operator.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {makePlayerKeys} from './playerkey.mjs';

const IDS=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
async function site(t){
 const app=build({LOCAL_TEST_LOGIN:'yes'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port;
 const post=(path,cookie,body={})=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:JSON.stringify(body)});
 const get=(path,cookie)=>fetch(base+path,{headers:{cookie:cookie??''}});
 const login=async i=>(await post('/api/test-login',null,{id:IDS[i]})).headers.getSetCookie()[0].split(';')[0];
 const state=async cookie=>(await get('/api/state',cookie)).json();
 return {...app,post,get,login,state};
}
// a and b play a 1v1 that the first one wins; returns the state while they sit together
async function duel(s,a,b){
 await s.post('/api/play',a,{kind:'classic',format:'1v1',stake:10});await s.post('/api/play',b,{kind:'classic',format:'1v1',stake:10});
 const seated=await s.state(a);
 await s.post('/api/ready',a);await s.post('/api/ready',b);
 for(let i=0;i<50&&(await s.state(a)).table.current?.state!=='live';i++)await new Promise(r=>setTimeout(r,20));
 assert.equal((await s.post('/api/mock-result',a,{team:0})).status,200);
 await s.post('/api/dismiss',a);await s.post('/api/dismiss',b);
 return seated;
}
const other=state=>state.table.teams.flat().find(x=>!x.me).key;

test('a player key opens only with the secret that made it, and never for a bot',()=>{
 const store=openStore(':memory:'),{keyOf,idOf}=makePlayerKeys(store),key=keyOf(IDS[0]);
 assert.match(key,/^[\w-]{22}$/);assert.equal(idOf(key),IDS[0]);
 assert.notEqual(keyOf(IDS[1]),key);
 assert.equal(makePlayerKeys(store).idOf(key),IDS[0],'the same after a restart');
 assert.equal(makePlayerKeys(openStore(':memory:')).idOf(key),null,'another site cannot read it');
 assert.equal(keyOf('90000000000000001'),null);
 for(const bad of ['',IDS[0],'A'.repeat(22),key.slice(1),(key[0]==='A'?'B':'A')+key.slice(1)])assert.equal(idOf(bad),null);
});

test('a profile shows level, wins and matches, and no Steam ID or money',async t=>{
 const s=await site(t),a=await s.login(0),b=await s.login(1),c=await s.login(2);
 const key=other(await duel(s,a,b));
 const res=await s.get('/api/player/'+key,a),text=await res.text(),p=JSON.parse(text);
 assert.equal(res.status,200);
 assert.equal(p.played,1);assert.equal(p.wins,0);assert.equal(p.matches[0].won,false);assert.equal(p.matches[0].score,'3 : 1');
 assert.ok(Number.isInteger(p.level));
 for(const id of IDS)assert.ok(!text.includes(id));
 for(const word of ['balance','delta','net','stake','where'])assert.ok(!(word in p)&&!(word in p.matches[0]),word);
 assert.equal((await s.get('/api/player/'+key)).status,200,'signed out visitors can look too');
 assert.equal((await s.get('/api/player/'+'A'.repeat(22),a)).status,404);
 // names in the lobby list carry no key; the leaderboard and recent results do
 await s.post('/api/play',c,{kind:'classic',format:'1v1',stake:20});
 const seen=await s.state(a);
 assert.ok(!seen.tables.some(x=>x.teams.flat().some(y=>'key' in y)));
 assert.ok(seen.recent[0].winners[0].key);
 const board=await (await s.get('/api/leaderboard')).text();
 assert.ok(board.includes(key));assert.ok(!board.includes(IDS[1]));
});

test('only someone who shared a match can report a player, once a day, for a listed reason',async t=>{
 const s=await site(t),a=await s.login(0),b=await s.login(1),c=await s.login(2);
 const seated=await duel(s,a,b),target=other(seated),self=seated.table.teams.flat().find(x=>x.me).key;
 const send=(who,player,reason='Cheating',note)=>s.post('/api/report',who,{player,reason,note});
 assert.equal((await send(null,target)).status,401);
 assert.equal((await send(c,target)).status,403);
 assert.equal((await send(a,self)).status,400);
 assert.equal((await send(a,target,'Because')).status,400);
 assert.equal((await send(a,'A'.repeat(22))).status,404);
 const view=async who=>{const r=(await (await s.get('/api/player/'+target,who)).json()).report;return r&&[r.allowed,r.done];};
 assert.deepEqual(await view(a),[true,false]);assert.deepEqual(await view(c),[false,false]);assert.equal(await view(b),null);
 assert.equal((await send(a,target,'Cheating','x'.repeat(900))).status,200);
 assert.equal((await send(a,target)).status,409);
 assert.deepEqual(await view(a),[true,true]);
 assert.equal(s.store.reports()[0].note.length,300);
});

test('five reports a day for one player',async t=>{
 const s=await site(t),a=await s.login(0),keys=[];
 for(let i=1;i<=6;i++)keys.push(other(await duel(s,a,await s.login(i))));
 for(const [i,player] of keys.entries())assert.equal((await s.post('/api/report',a,{player,reason:'Smurfing'})).status,i<5?200:429);
});

test('the operator sees open reports and closes them; nobody else can',async t=>{
 const s=await site(t),host=await s.login(0),b=await s.login(1),c=await s.login(2);
 const target=other(await duel(s,b,c));
 await s.post('/api/report',b,{player:target,reason:'Toxic behaviour',note:'<b>rude</b>'});
 assert.equal((await s.get('/api/admin/reports',b)).status,404);
 assert.equal((await s.post('/api/admin/report-close',b,{id:1})).status,404);
 const list=async()=>(await (await s.get('/api/admin/reports',host)).json()).reports;
 const [r]=await list();
 assert.equal(r.target,IDS[2]);assert.equal(r.reporter,IDS[1]);assert.equal(r.reason,'Toxic behaviour');
 assert.equal((await (await s.get('/api/admin/overview',host)).json()).reports,1);
 assert.equal((await s.post('/api/admin/report-close',host,{id:r.id})).status,200);
 assert.equal((await s.post('/api/admin/report-close',host,{id:r.id})).status,404,'closed once');
 assert.deepEqual(await list(),[]);
 const page=await (await s.get('/api/admin/player?id='+IDS[2],host)).json();
 assert.equal(page.reports[0].closed,true);assert.equal(page.log[0].action,'report-closed');
});

test('the X Leaderboard shows today only, ten players at most, and no Steam ID',async t=>{
 const s=await site(t),me=await s.login(0),day=new Date().setUTCHours(0,0,0,0);
 const read=async cookie=>{const r=await s.get('/api/x-leaderboard',cookie);assert.equal(r.status,200);return r.text();};
 const save=(i,times,finishedAt,winner=i<10?IDS[i]:'76561198000000199')=>s.store.saveResult({tableId:'x'+i+'-'+times,kind:'spin',format:'1v1',stake:10,prize:10*times,each:10*times,times,winners:[winner],players:[winner],finishedAt});
 for(let i=0;i<11;i++)save(i,i+2,day);
 save(0,100,day-1);
 const text=await read(me),{rows}=JSON.parse(text);
 assert.deepEqual(rows.map(x=>x.times),[12,11,10,9,8,7,6,5,4,3],'yesterday and the eleventh are left out');
 assert.deepEqual(rows.map(x=>x.rank),[1,2,3,4,5,6,7,8,9,10]);
 assert.equal(rows[0].won,120);assert.match(rows[0].key,/^[\w-]{22}$/);
 for(const id of IDS)assert.ok(!text.includes(id));
 assert.ok(!JSON.parse(await read()).rows.some(x=>x.me));
});
