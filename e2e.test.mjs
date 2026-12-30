// Real website + real DatHost/MatchZy adapter; only DatHost itself and the game server are faked.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from './server.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';
import {parseMapPool,mapsFor} from './tables.mjs';

const IDS=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
// the map SpinCounter 1v1 plays on, read from maps.json
const SPIN_MAP=mapsFor(parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8'))),'spin','1v1')[0].map;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,what,ms=15000){const end=Date.now()+ms;for(;;){const v=await check();if(v)return v;if(Date.now()>end)throw new Error('timed out: '+what);await sleep(150);}}

test('one-server bracket end to end, then the same server takes a normal match; a canceled bracket stops the server',async t=>{
 const server={id:'a',game:'cs2',on:false,booting:false,raw_ip:'192.0.2.90',ports:{game:27015}};
 const lines=[];let stops=0,base='';
 const dathost=async(url,opt)=>{
  const u=new URL(url),op=u.pathname.split('/')[5];
  if(!op)return Response.json(server);
  if(op==='start')server.on=true;
  if(op==='stop'){server.on=false;stops++;}
  if(op==='console')lines.push(opt.body.get('line'));
  return new Response(null,{status:200});
 };
 const env={MATCHZY_ACK_DEDICATED_TEST:'yes',DATHOST_EMAIL:'t@example.com',DATHOST_PASSWORD:'fixture',DATHOST_SERVER_1_ID:'a',SPIN_BRACKET_ONE_SERVER:'yes',SPIN_FIRST_TO:'3'};
 const provider=makeMatchZyProvider({env,origin:'https://example.test',fetcher:dathost});
 const app=build({LOCAL_TEST_LOGIN:'yes',PROVIDER_MODE:'matchzy'},{provider});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;
 t.after(()=>app.server.close());
 const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const state=async c=>(await fetch(base+'/api/state',{headers:{cookie:c}})).json();
 const users=[];for(const id of IDS)users.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 const [a,b,c,d,e,f]=users;

 // what the plugin does with a console line: fetch the config with the given header
 async function load(line){
  const m=line.match(/^(\S+) "https:\/\/example\.test(\S+)" "Authorization" "(Bearer \S+)"$/);assert.ok(m,line);
  const res=await fetch(base+m[2],{headers:{Authorization:m[3]}});assert.equal(res.status,200);
  return {command:m[1],config:await res.json()};
 }
 const send=(cfg,body,auth=cfg.events_auth)=>fetch(base+'/api/matchzy/webhook',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({...body,matchid:cfg.bracketid})});

 async function openBracket(players){
  assert.equal((await post('/api/tables',players[0],{kind:'spin',format:'1v1',stake:10,map:'aim_map'})).status,200);
  const id=(await state(players[0])).table.id;
  for(const u of players.slice(1))assert.equal((await post('/api/join',u,{tableId:id})).status,200);
  for(const u of players)await post('/api/ready',u);
 }

 await openBracket([a,b,c,d]);
 // a normal table becomes ready while the bracket holds the only server
 await post('/api/tables',e,{kind:'classic',format:'1v1',stake:5});await post('/api/join',f,{tableId:(await state(e)).table.id});
 for(const u of [e,f])await post('/api/ready',u);

 await until(()=>lines.length===1,'bracket console command');
 const {command,config:cfg}=await load(lines[0]);
 assert.equal(command,'spin_bracket_load_url');assert.equal(cfg.players.length,4);assert.equal(cfg.map,SPIN_MAP);assert.equal(cfg.first_to,3);
 assert.equal((await state(a)).table.server.address,null,'no address before the plugin reports in');
 const P=cfg.players;
 assert.equal((await send(cfg,{event:'spin_bracket_loaded',players:P,arenas:2})).status,200);
 await until(async()=>(await state(a)).table.server.address==='192.0.2.90:27015','address shown');
 const begin=async(match,pair)=>assert.equal((await send(cfg,{event:'spin_match_start',match,players:pair})).status,200,match+' start');
 const play=async(match,pair,winnerIndex)=>{
  const score=[0,0];
  for(let i=1;i<=3;i++){score[winnerIndex]=i;assert.equal((await send(cfg,{event:'spin_round_end',match,score})).status,200);}
  assert.equal((await send(cfg,{event:'spin_match_end',match,winner:pair[winnerIndex],loser:pair[1-winnerIndex],score,forfeit:false})).status,200,match+' end');
 };
 // two arenas: both semifinals start together, and B ends first
 await begin('semi_a',[P[0],P[1]]);await begin('semi_b',[P[2],P[3]]);
 let s=await state(a);assert.deepEqual(s.table.matches.map(m=>m.state),['live','live']);
 await play('semi_b',[P[2],P[3]],1);
 s=await state(a);assert.deepEqual(s.table.matches.map(m=>m.state),['live','done'],'no final while semifinal A runs');
 await play('semi_a',[P[0],P[1]],0);
 s=await state(a);assert.equal(s.table.matches.length,3);assert.equal(lines.length,1,'no reload between matches');
 assert.equal((await send(cfg,{event:'spin_match_start',match:'final',players:[P[0],P[3]]},'Bearer wrong-token-wrong-token-12345')).status,401);
 await begin('final',[P[0],P[3]]);await play('final',[P[0],P[3]],1);
 await send(cfg,{event:'spin_bracket_end',winner:P[3]});
 const all=await Promise.all([a,b,c,d].map(state));
 assert.ok(all.every(x=>x.table.phase==='complete'));
 const champ=all.find(x=>x.me.id===P[3]);assert.equal(champ.table.result.won,true);assert.equal(champ.me.balance,990+champ.table.prize);
 assert.equal(all.filter(x=>x.me.balance===990).length,3);

 // the waiting normal match now gets the same server, with MatchZy
 await until(()=>lines.length===2,'normal match console command after the bracket');
 assert.match(lines[1],/^matchzy_loadmatch_url /);
 for(const u of [a,b,c,d])await post('/api/dismiss',u);

 // cancel that one: the server must be stopped, and a new bracket must then start cleanly
 assert.equal((await post('/api/cancel',e)).status,200);
 await until(()=>stops===1,'server stopped after cancel');
 await post('/api/dismiss',e);await post('/api/dismiss',f);
 await openBracket([a,b,c,d]);
 await until(()=>lines.length===3,'second bracket console command');
 assert.match(lines[2],/^spin_bracket_load_url /);
 const second=(await load(lines[2])).config;
 assert.equal((await send(second,{event:'spin_bracket_loaded',players:second.players})).status,200);
 assert.equal((await send(second,{event:'spin_bracket_error',reason:'a player did not show up'})).status,200);
 await until(async()=>(await state(a)).table.phase==='error','bracket error shown');
 assert.equal((await state(a)).me.balance,all.find(x=>x.me.id===IDS[0]).me.balance,'stakes returned');
 await until(()=>stops===2,'server stopped after the failed bracket');
});
