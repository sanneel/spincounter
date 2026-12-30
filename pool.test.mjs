// FACEIT level limits and the multi-server pool.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {makeFaceit} from './faceit.mjs';
import {parseServers} from './servers.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';
import {makeLobby,parseMapPool,mapsFor} from './tables.mjs';

const IDS=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
const quiet={error(){}};

test('FACEIT lookup reads level and ELO, remembers it, and keeps the last answer when FACEIT fails',async()=>{
 const calls=[];let reply=()=>Response.json({games:{cs2:{skill_level:8,faceit_elo:1700}}}),clock=0;
 const faceit=makeFaceit({key:'fixture-key',log:quiet,now:()=>clock,fetcher:async(url,opt)=>{calls.push({url,auth:opt.headers.Authorization});return reply();}});
 assert.equal(faceit.peek(IDS[0]),null);
 assert.deepEqual(await faceit.get(IDS[0]),{status:'ok',level:8,elo:1700,nickname:null,url:null,stats:null});
 assert.equal(calls[0].url,'https://open.faceit.com/data/v4/players?game=cs2&game_player_id='+IDS[0]);
 assert.equal(calls[0].auth,'Bearer fixture-key');
 await faceit.get(IDS[0]);assert.equal(calls.length,1,'cached');
 clock=11*60e3;reply=()=>new Response('',{status:429});
 assert.equal((await faceit.get(IDS[0])).level,8,'a failed refresh keeps the old level');
 assert.equal(await faceit.get(IDS[1]),null,'unknown stays unknown, not "no FACEIT"');
 reply=()=>new Response('',{status:404});
 assert.deepEqual(await faceit.get(IDS[2]),{status:'none'});
});

test('FACEIT lookup also reads lifetime stats: matches, win rate, K/D, headshots, ADR',async()=>{
 const urls=[];
 const faceit=makeFaceit({key:'k',log:quiet,fetcher:async url=>{urls.push(url);
  if(url.includes('/stats/cs2'))return Response.json({lifetime:{'Matches':'412','Win Rate %':'57','Average K/D Ratio':'1.31','Average Headshots %':'52','ADR':'88.4'}});
  return Response.json({player_id:'4f1c2a7e-aaaa-bbbb-cccc-1234567890ab',nickname:'gio_awp',games:{cs2:{skill_level:4,faceit_elo:1050}}});}});
 const f=await faceit.get(IDS[0]);
 assert.equal(urls[1],'https://open.faceit.com/data/v4/players/4f1c2a7e-aaaa-bbbb-cccc-1234567890ab/stats/cs2');
 assert.deepEqual(f.stats,{matches:412,winRate:57,kd:1.31,hs:52,adr:88.4});
 assert.equal(f.nickname,'gio_awp');assert.equal(f.url,'https://www.faceit.com/en/players/gio_awp');
});

test('a level-limited table only seats players in the range',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 t.after(()=>app.server.close());
 const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const users=[];for(const id of IDS)users.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 const state=async c=>(await fetch(base+'/api/state',{headers:{cookie:c}})).json();
 // fixture levels: user 1 = 7, 2 = 3, 3 = 9, 4 = 10, 10 = no FACEIT
 const make=(u,extra)=>post('/api/tables',u,{kind:'classic',format:'1v1',stake:10,...extra});
 assert.equal((await make(users[1],{minLevel:6,maxLevel:10})).status,403,'the creator must fit too');
 assert.equal((await make(users[0],{minLevel:9,maxLevel:3})).status,400);
 assert.equal((await make(users[0],{minLevel:6,maxLevel:10})).status,200);
 const table=(await state(users[0])).tables[0];
 assert.deepEqual(table.levels,{min:6,max:10});assert.equal(table.teams[0][0].level,7);
 const low=await post('/api/join',users[1],{tableId:table.id});
 assert.equal(low.status,403);assert.match((await low.json()).error,/Yours is 3/);
 assert.equal((await post('/api/join',users[9],{tableId:table.id})).status,403,'no FACEIT profile');
 assert.equal((await state(users[1])).me.balance,1000,'a refused player pays nothing');
 assert.equal((await post('/api/join',users[2],{tableId:table.id})).status,200);
 assert.equal((await state(users[2])).me.faceit.level,9);
});

test('GAME_SERVERS is parsed and validated, and the adapter uses the right DatHost server per slot',async()=>{
 assert.deepEqual(parseServers({GAME_SERVERS:'aaa:de:12, bbb:tr:5'}),[{id:'aaa',region:'de',slots:12},{id:'bbb',region:'tr',slots:5}]);
 assert.deepEqual(parseServers({DATHOST_SERVER_1_ID:'x'}),[{id:'x',region:null,slots:null}]);
 for(const bad of ['aaa','aaa:de','aaa:DE:12','aaa:de:1','aaa:de:12,aaa:de:5','a a:de:12'])assert.throws(()=>parseServers({GAME_SERVERS:bad}),undefined,bad);
 const urls=[];
 const p=makeMatchZyProvider({origin:'https://example.test',env:{MATCHZY_ACK_DEDICATED_TEST:'yes',DATHOST_EMAIL:'t@example.com',DATHOST_PASSWORD:'fixture',GAME_SERVERS:'aaa:de:12,bbb:de:5,ccc:tr:12'},
  fetcher:async url=>{urls.push(url);return Response.json({id:'ccc',game:'cs2',on:true,booting:false});}});
 assert.equal(p.slotCount,3);assert.deepEqual(p.servers[2],{region:'tr',slots:12});
 await p.warm({slot:3});assert.match(urls[0],/game-servers\/ccc$/);
 await assert.rejects(p.warm({slot:4}),/slot/);
});

test('the queue picks a server by size and region, and a waiting 5v5 does not block smaller matches',async()=>{
 const starts=[],warms=[];
 const provider={servers:[{region:'de',slots:12},{region:'de',slots:5},{region:'tr',slots:5}],
  async warm({slot}){warms.push(slot);},
  async start({slot,matchId}){starts.push(slot);return {providerId:matchId,address:'192.0.2.1:27015',ready:true};},
  async stop(){return {}}};
 const balances=new Map(),lobby=makeLobby({provider,balances,profiles:new Map(),log:quiet});
 const settle=()=>new Promise(r=>setTimeout(r,20));
 const open=(players,format,region)=>{
  const table=lobby.create(players[0],{kind:'classic',format,stake:5,region});
  for(const id of players.slice(1))lobby.join(id,table.id);
  return table;
 };
 const people=Array.from({length:40},(_,i)=>'player'+i);
 assert.throws(()=>lobby.create('x',{kind:'classic',format:'5v5',stake:5,region:'tr'}),/big enough/);
 assert.throws(()=>lobby.create('x',{kind:'classic',format:'1v1',stake:5,region:'zz'}),/region/);
 const duel=open(people.slice(0,2),'1v1','de');await settle();
 assert.deepEqual(warms,[2],'a duel warms the small server, once');
 for(const id of people.slice(0,2))lobby.ready(id);await settle();
 assert.deepEqual(starts,[2],'and plays there, leaving the 12-slot server free');
 const big=people.slice(2,12),big2=people.slice(12,22);
 open(big,'5v5','de');for(const id of big)lobby.ready(id);await settle();
 open(big2,'5v5','de');for(const id of big2)lobby.ready(id);await settle();
 assert.deepEqual(starts,[2,1],'the second 5v5 waits for the only 12-slot server');
 const tr=people.slice(22,24);open(tr,'1v1','tr');for(const id of tr)lobby.ready(id);await settle();
 assert.deepEqual(starts,[2,1,3],'a later duel in another region still starts');
 assert.equal(duel.phase,'playing');
 assert.equal(lobby.view(big2[0]).table.current.state,'queued');
});

test('a map kept for SpinCounter is its default and never reaches the other tables',()=>{
 const pool=parseMapPool({maps:[{name:'aim_map',map:'3847693853',formats:['1v1','1v1awp']},{name:'Two arenas',map:'3999999999',formats:['1v1','1v1awp'],kinds:['spin']}]});
 for(const f of ['1v1','1v1awp']){
  assert.equal(mapsFor(pool,'spin',f)[0].name,'Two arenas');
  assert.deepEqual(mapsFor(pool,'classic',f).map(m=>m.name),['aim_map']);
 }
 for(const kinds of [[],['nope'],'spin'])assert.throws(()=>parseMapPool({maps:[{name:'x',map:'de_dust2',formats:['1v1'],kinds}]}),/bad entry/);
});
