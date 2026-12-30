import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';

const IDS=Array.from({length:4},(_,i)=>'7656119800000010'+(i+1));
const START=1000,STAKE=10;
async function until(check,what,ms=15000){const end=Date.now()+ms;for(;;){const v=await check();if(v)return v;if(Date.now()>end)throw new Error('timed out: '+what);await new Promise(r=>setTimeout(r,100));}}

async function site(t,extra={}){
 const server={id:'a',game:'cs2',on:false,booting:false,raw_ip:'192.0.2.90',ports:{game:27015}},lines=[];let stops=0;
 const dathost=async(url,opt)=>{
  const op=new URL(url).pathname.split('/')[5];
  if(!op)return Response.json(server);
  if(op==='start')server.on=true;
  if(op==='stop'){server.on=false;stops++;}
  if(op==='console')lines.push(opt.body.get('line'));
  return new Response(null,{status:200});
 };
 const provider=makeMatchZyProvider({env:{MATCHZY_ACK_DEDICATED_TEST:'yes',DATHOST_EMAIL:'t@example.com',DATHOST_PASSWORD:'fixture',DATHOST_SERVER_1_ID:'a',SPIN_BRACKET_ONE_SERVER:'yes',SPIN_FIRST_TO:'3',...extra},origin:'https://example.test',fetcher:dathost});
 const app=build({LOCAL_TEST_LOGIN:'yes',PROVIDER_MODE:'matchzy'},{provider});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.server.close());
 const base='http://127.0.0.1:'+app.server.address().port;
 const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const users=[];for(const id of IDS)users.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 const state=async i=>(await fetch(base+'/api/state',{headers:{cookie:users[i]}})).json();
 async function load(line){
  const m=line.match(/^\S+ "https:\/\/example\.test(\S+)" "Authorization" "(Bearer \S+)"$/);
  const res=await fetch(base+m[1],{headers:{Authorization:m[2]}});assert.equal(res.status,200);return res.json();
 }
 const send=async(id,auth,body)=>(await fetch(base+'/api/matchzy/webhook',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({...body,matchid:id})})).status;
 async function open(kind,n){
  assert.equal((await post('/api/tables',users[0],{kind,format:'1v1',stake:STAKE})).status,200);
  const tableId=(await state(0)).table.id;
  for(const u of users.slice(1,n))assert.equal((await post('/api/join',u,{tableId})).status,200);
  for(const u of users.slice(0,n))await post('/api/ready',u);
  await until(()=>lines.length>0,'console command');
  return load(lines[0]);
 }
 // a bracket the plugin has loaded, with the players in bracket order
 async function bracket(arenas){
  const cfg=await open('spin',4),P=cfg.players,ev=body=>send(cfg.bracketid,cfg.events_auth,body);
  assert.equal(await ev({event:'spin_bracket_loaded',players:P,arenas}),200);
  const all=async()=>{const out={};for(let i=0;i<4;i++){const s=await state(i);out[s.me.id]=s;}return P.map(id=>out[id]);};
  return {P,ev,all,stops:()=>stops};
 }
 return {state,post,users,open,bracket,send,load,lines,stops:()=>stops};
}
const forfeit=(match,winner,loser)=>({event:'spin_match_end',match,winner,loser,score:[0,0],forfeit:true});

test('a player who never joins forfeits: the opponent goes through and can win the prize without a refund',async t=>{
 const {P,ev,all}=await (await site(t)).bracket();
 assert.equal(await ev({event:'spin_match_wait',match:'semi_a',seconds:300}),200);
 const left=(await all())[0].table.current.joinLeft;assert.ok(left>290&&left<=300,'countdown '+left);
 assert.equal(await ev({event:'spin_match_wait',match:'final',seconds:300}),401,'not its turn');
 assert.equal(await ev({...forfeit('semi_a',P[0],P[1]),forfeit:false}),401,'a win without a start must be a forfeit');
 assert.equal(await ev(forfeit('semi_b',P[2],P[3])),401,'semifinal B is not up yet');
 assert.equal(await ev(forfeit('semi_a',P[0],P[1])),200);
 assert.equal(await ev(forfeit('semi_a',P[1],P[0])),401,'decided once');
 assert.equal(await ev({event:'spin_match_start',match:'semi_b',players:[P[2],P[3]]}),200);
 assert.equal(await ev({event:'spin_match_end',match:'semi_b',winner:P[2],loser:P[3],score:[3,1],forfeit:false}),200);
 let s=await all();
 assert.equal(s[0].table.matches[0].forfeit,true);assert.equal(s[1].table.out,true);
 assert.deepEqual(s.map(x=>x.me.balance),[START-STAKE,START-STAKE,START-STAKE,START-STAKE]);
 assert.equal(await ev(forfeit('final',P[2],P[0])),200,'a finalist who left forfeits too');
 s=await all();
 assert.equal(s[2].table.result.won,true);assert.equal(s[2].me.balance,START-STAKE+s[2].table.prize);
 for(const i of [0,1,3])assert.equal(s[i].me.balance,START-STAKE);
});

test('a semifinal nobody comes to: the winner of the other one takes the whole prize',async t=>{
 for(const empty of ['semi_a','semi_b']){
  const {P,ev,all}=await (await site(t)).bracket();
  if(empty==='semi_a'){assert.equal(await ev({event:'spin_match_void',match:'semi_a'}),200);assert.equal((await all())[0].table.phase,'playing');assert.equal((await all())[0].table.out,true);assert.equal(await ev(forfeit('semi_b',P[3],P[2])),200);}
  else{assert.equal(await ev(forfeit('semi_a',P[0],P[1])),200);assert.equal(await ev({event:'spin_match_void',match:'semi_b'}),200);}
  const s=await all(),w=empty==='semi_a'?3:0;
  assert.ok(s.every(x=>x.table.phase==='complete'));
  assert.deepEqual(s.map(x=>x.me.balance),s.map((x,i)=>START-STAKE+(i===w?x.table.prize:0)));
 }
});

test('staying away together never pays more than playing: the prize is split, not refunded',async t=>{
 const app=await site(t),{P,ev,all}=await app.bracket();
 assert.equal(await ev({event:'spin_match_void',match:'semi_a'}),200);
 assert.equal(await ev({event:'spin_match_void',match:'semi_b'}),200);
 const s=await all(),share=Math.floor(s[0].table.prize/4);
 for(const x of s){assert.equal(x.me.balance,START-STAKE+share);assert.equal(x.table.result.split,true);assert.equal(x.table.result.won,false);}
 assert.equal(s[0].recent.length,0);
 await ev(forfeit('final',P[0],P[2]));
 assert.equal((await all())[0].me.balance,START-STAKE+share,'nothing changes after the end');
});

test('finalists who both leave split the prize',async t=>{
 const {P,ev,all}=await (await site(t)).bracket();
 await ev(forfeit('semi_a',P[0],P[1]));await ev(forfeit('semi_b',P[2],P[3]));
 assert.equal(await ev({event:'spin_match_void',match:'final'}),200);
 const s=await all(),share=Math.floor(s[0].table.prize/2);
 assert.deepEqual(s.map(x=>x.me.balance),[share,0,share,0].map(x=>START-STAKE+x));
});

// The two-arena map: both semifinals wait, run and end at the same time, in either order.
test('two arenas: both semifinals count down together and can be decided in either order',async t=>{
 const {P,ev,all}=await (await site(t)).bracket(2);
 for(const match of ['semi_a','semi_b'])assert.equal(await ev({event:'spin_match_wait',match,seconds:300}),200);
 for(const x of await all())assert.ok(x.table.current.joinLeft>290,'every player sees the countdown');
 assert.equal(await ev(forfeit('final',P[0],P[2])),401,'no final before both semifinals are decided');
 assert.equal(await ev(forfeit('semi_b',P[3],P[2])),200);
 assert.equal(await ev(forfeit('semi_b',P[2],P[3])),401,'decided once');
 assert.equal(await ev({event:'spin_match_void',match:'semi_b'}),401,'decided once');
 assert.equal(await ev({event:'spin_match_start',match:'semi_a',players:[P[0],P[1]]}),200);
 assert.equal(await ev({event:'spin_match_wait',match:'semi_a',seconds:300}),401,'already running');
 let s=await all();assert.equal(s[2].table.out,true);assert.equal(s[3].table.out,false);assert.equal(s[0].table.matches.length,2);
 assert.equal(await ev({event:'spin_match_end',match:'semi_a',winner:P[0],loser:P[1],score:[3,2]}),200);
 assert.equal(await ev({event:'spin_match_start',match:'final',players:[P[3],P[0]]}),401,'the winner of semifinal A is first');
 assert.equal(await ev({event:'spin_match_start',match:'final',players:[P[0],P[3]]}),200);
 assert.equal(await ev({event:'spin_match_end',match:'final',winner:P[3],loser:P[0],score:[1,3]}),200);
 s=await all();
 assert.deepEqual(s.map(x=>x.me.balance),s.map((x,i)=>START-STAKE+(i===3?x.table.prize:0)));
});

test('two arenas: an empty semifinal gives the prize to the winner of the other one, whichever ends first',async t=>{
 for(const empty of ['semi_a','semi_b'])for(const first of [true,false]){
  const {P,ev,all}=await (await site(t)).bracket(2);
  const [other,w,l]=empty==='semi_a'?['semi_b',2,3]:['semi_a',1,0],pair=empty==='semi_a'?[P[2],P[3]]:[P[0],P[1]];
  assert.equal(await ev({event:'spin_match_start',match:other,players:pair}),200);
  const nobody=()=>ev({event:'spin_match_void',match:empty}),win=()=>ev({event:'spin_match_end',match:other,winner:P[w],loser:P[l],score:w<l?[3,0]:[0,3]});
  for(const step of first?[nobody,win]:[win,nobody]){assert.equal((await all())[0].table.phase,'playing');assert.equal(await step(),200);}
  const s=await all();assert.ok(s.every(x=>x.table.phase==='complete'));
  assert.deepEqual(s.map(x=>x.me.balance),s.map((x,i)=>START-STAKE+(i===w?x.table.prize:0)),empty+' '+first);
 }
});

test('two arenas: players who leave running semifinals together split the prize, nothing is refunded',async t=>{
 const {P,ev,all}=await (await site(t)).bracket(2);
 await ev({event:'spin_match_start',match:'semi_a',players:[P[0],P[1]]});await ev({event:'spin_match_start',match:'semi_b',players:[P[2],P[3]]});
 assert.equal(await ev({event:'spin_match_void',match:'semi_b'}),200);
 assert.equal(await ev({event:'spin_match_void',match:'semi_a'}),200);
 const s=await all(),share=Math.floor(s[0].table.prize/4);
 for(const x of s){assert.equal(x.me.balance,START-STAKE+share);assert.equal(x.table.result.split,true);}
});

async function duel(t){
 const app=await site(t),cfg=await app.open('classic',2),auth=cfg.cvars.matchzy_remote_log_header_value,ev=body=>app.send(cfg.matchid,auth,body);
 const team=n=>({id:cfg['team'+n].id,name:cfg['team'+n].name});
 assert.equal(await ev({event:'series_start',num_maps:1,team1:team(1),team2:team(2)}),200);
 await until(()=>app.lines.length===2,'watch command');
 assert.match(app.lines[1],/^spin_watch_url /);
 assert.equal(await ev({event:'spin_match_wait',seconds:300}),200);
 await until(async()=>(await app.state(0)).table.current?.joinLeft>290,'countdown');
 return {app,ev,here:Object.keys(cfg.team1.players)[0]};
}

test('1v1: the player who joined wins when the opponent does not, and the server restarts',async t=>{
 const {app,ev,here}=await duel(t);
 assert.equal(await ev({event:'spin_no_show',present:['76561198000009999']}),401,'not a player of this match');
 assert.equal(await ev({event:'spin_no_show',present:[here]}),200);
 const s=[await app.state(0),await app.state(1)],prize=s[0].table.prize;
 for(const x of s)assert.equal(x.me.balance,START-STAKE+(x.me.id===here?prize:0));
 assert.equal(s[0].table.matches[0].forfeit,true);
 await until(()=>app.stops()===1,'server stopped');
});

test('1v1: nobody joins, everyone is refunded; a match that is live cannot be forfeited this way',async t=>{
 const a=await duel(t);
 assert.equal(await a.ev({event:'spin_no_show',present:[]}),200);
 assert.equal((await a.app.state(0)).table.phase,'error');
 assert.equal((await a.app.state(0)).me.balance,START);assert.equal((await a.app.state(1)).me.balance,START);
 const b=await duel(t);
 assert.equal(await b.ev({event:'going_live',map_number:0}),200);
 assert.equal(await b.ev({event:'spin_no_show',present:[b.here]}),200);
 assert.equal((await b.app.state(0)).table.phase,'playing');
});

test('1v1: the round score MatchZy sends is shown, and one for other teams is not',async t=>{
 const {app,ev}=await duel(t),cfg=await app.load(app.lines[0]),team=(n,score)=>({id:cfg['team'+n].id,name:cfg['team'+n].name,score});
 const round=(a,b)=>ev({event:'round_end',map_number:0,team1:a,team2:b}),live=async()=>(await app.state(0)).table.matches[0].live;
 await round(team(1,1),team(2,0));assert.equal(await live(),null,'not live yet');
 await ev({event:'going_live',map_number:0});
 assert.equal(await round(team(1,2),team(2,1)),200);assert.deepEqual(await live(),[2,1]);
 await round({...team(1,9),id:'someone'},team(2,1));await round(team(1,'9'),team(2,1));assert.deepEqual(await live(),[2,1]);
 assert.equal((await app.state(0)).table.phase,'playing');
});

test('the score of a running match reaches the players and never decides the match',async t=>{
 const {P,ev,all}=await (await site(t)).bracket();
 const round=(match,score)=>ev({event:'spin_round_end',match,score});
 const semi=async()=>(await all())[2].table.matches[0];
 await round('semi_a',[1,0]);assert.equal((await semi()).live,null,'not started yet');
 await ev({event:'spin_match_start',match:'semi_a',players:[P[0],P[1]]});
 assert.equal((await semi()).on,true);
 await round('semi_a',[1,0]);await round('semi_a',[1,1]);
 assert.deepEqual((await semi()).live,[1,1]);
 await round('semi_a',[1,0]);assert.deepEqual((await semi()).live,[1,1],'an older report');
 for(const bad of [[4,0],[-1,2],['2','1'],[2],null])await round('semi_a',bad);
 await round('semi_b',[3,0]);assert.deepEqual((await semi()).live,[1,1]);
 await round('semi_a',[3,1]);assert.equal((await semi()).state,'live','only the match end counts');
 assert.equal(await ev({event:'spin_match_end',match:'semi_a',winner:P[0],loser:P[1],score:[3,1]}),200);
 const m=await semi();assert.equal(m.score,'3 : 1');assert.equal(m.live,null);
});
