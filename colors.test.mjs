// SpinCounter table colours: set by the operator or the schedule, never by chance, and fixed once a table opens.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {parseColorConfig,colorAt,PRIZE_COLORS} from './prize-colors.mjs';
import {makeLobby} from './tables.mjs';

const IDS=Array.from({length:4},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
const quiet={error(){},log(){}};

test('the schedule picks the colour by local time, crossing midnight, else the default',()=>{
 const cfg=parseColorConfig({default:'green',utcOffsetHours:4,schedule:[
  {days:[5],from:'20:00',to:'22:00',color:'yellow'},{from:'23:30',to:'00:30',color:'purple'}]});
 const at=(iso)=>colorAt(cfg,Date.parse(iso));
 assert.equal(at('2026-12-04T16:30:00Z'),'yellow','Friday 20:30 in UTC+4');
 assert.equal(at('2026-12-05T16:30:00Z'),'green','Saturday is not in the rule');
 assert.equal(at('2026-12-05T20:00:00Z'),'purple','00:00 local, across midnight');
 assert.equal(at('2026-12-05T21:00:00Z'),'green');
 assert.throws(()=>parseColorConfig({default:'red'}),/unknown default/);
 assert.throws(()=>parseColorConfig({schedule:[{from:'25:00',to:'01:00',color:'blue'}]}),/HH:MM/);
 assert.deepEqual(Object.values(PRIZE_COLORS).map(c=>c.times),[3,4,10,40]);
});

test('a table keeps the colour it opened with, and that colour fixes the prize',async()=>{
 let scheduled='blue';
 const provider={slotCount:1,async start({matchId}){return {providerId:matchId,address:'192.0.2.1:27015',ready:true};},async stop(){return {}}};
 const lobby=makeLobby({provider,balances:new Map(),profiles:new Map(),log:quiet,prewarm:false,prizeColor:()=>scheduled,admin:()=>'host'});
 const t=lobby.create('a',{kind:'spin',format:'2v2',stake:10});
 assert.equal(t.color,'blue');
 scheduled='purple';
 for(const id of ['b','c','d'])lobby.join(id,t.id);
 for(const id of ['a','b','c','d'])lobby.ready(id);
 assert.equal(t.color,'blue','the schedule changed, the open table did not');
 assert.equal(t.prize,40,'blue pays 4x the entry');
 assert.equal(lobby.create('e',{kind:'classic',format:'1v1',stake:5}).color,null,'classic tables have no colour');
});

test('only the operator chooses a colour, and the API never sends a prize number for an open table',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes',STEAM_ALLOWLIST:IDS.join(',')});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 t.after(()=>app.server.close());
 const post=(p,cookie,payload)=>fetch(base+p,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:JSON.stringify(payload??{})});
 const login=async id=>(await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0];
 const [host,player]=[await login(IDS[0]),await login(IDS[1])];
 const state=async c=>(await fetch(base+'/api/state',{headers:{cookie:c}})).json();
 assert.equal((await post('/api/tables',player,{kind:'spin',format:'1v1',stake:10,color:'purple'})).status,403);
 assert.equal((await post('/api/tables',host,{kind:'spin',format:'1v1',stake:10,color:'pink'})).status,400);
 assert.equal((await post('/api/tables',host,{kind:'spin',format:'1v1',stake:10,color:'yellow'})).status,200);
 const s=await state(player);
 assert.equal(s.tables[0].color,'yellow');
 assert.equal(s.tables[0].prize,undefined);assert.equal(s.tables[0].wheel,undefined);
 assert.deepEqual(s.colors.map(c=>c.key),['green','blue','yellow','purple']);
 assert.ok(['green','blue','yellow','purple'].includes(s.nextColor));
});
