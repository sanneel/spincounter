import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeCups,seatsOf,estimate,berlinTime,berlinDay,berlinClock,addDays} from './cups.mjs';
import {makeLobby,parseMapPool} from './tables.mjs';
import {openStore} from './store.mjs';
import {build} from './server.mjs';

const quiet={log(){},error(){},warn(){}},MIN=60e3,HOUR=60*MIN,DAY=24*HOUR;
const settle=()=>new Promise(r=>setImmediate(r));
const U=n=>'765611980000'+String(10000+n),HOST=U(9999),BOSS=U(900);
const pool=parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8')));

// A real store and a real queue, a made-up clock and a game server that answers what the test tells it.
// Seats are not shuffled: player 1 is the strongest, and the lower number wins unless rule() says otherwise.
function world(t,{servers=1,groups=true,at='2027-02-01T12:00:00Z',links={},failing=()=>false}={}){
 const store=openStore(':memory:',{startBalance:0,log:quiet});t.after(()=>store.close());
 const w={store,now:Date.parse(at),starts:[],polls:new Map(),banned:new Set(),partners:{},held:false,links,runs:0};
 const provider={slotCount:servers,servers:Array.from({length:servers},()=>({region:'eu',players:10})),bracketOnOneServer:groups,
  async start(x){if(failing(x))throw new Error('no server');const id=String(++w.runs);w.starts.push({...x,id});return {providerId:id,address:'192.0.2.7:27015',ready:true};},
  async poll({providerId}){return w.polls.get(providerId)??{ready:true,address:'192.0.2.7:27015',status:'ready'};},async stop(){}};
 w.boot=()=>{
  w.starts=[];
  w.lobby=makeLobby({provider,mapPool:pool,slotCount:servers,ledger:store.ledger,profiles:new Map(),log:quiet,prewarm:false,now:()=>w.now,canPlay:u=>w.cups.busy(u),cupsPlay:()=>w.cups.playing(),onResult:r=>{store.saveResult(r);w.cups.onResult(r);}});
  w.cups=makeCups({store,lobby:w.lobby,mapPool:pool,person:id=>({name:'P'+Number(id.slice(-4)),avatar:null}),keyOf:id=>'key-'+Number(id.slice(-4)),linkedTo:u=>w.links[u]||[],banned:u=>w.banned.has(u),
   partner:u=>w.partners[u]||null,held:()=>w.held,origin:'https://spin.test',now:()=>w.now,shuffle:list=>list,log:quiet});
 };
 w.boot();
 w.tick=async()=>{w.cups.tick();await w.lobby.tick();await settle();await settle();};
 w.to=async at=>{w.now=at;await w.tick();};
 w.user=n=>{store.ledger.ensure(U(n));return U(n);};
 return w;
}
const lower=(a,b)=>({winner:a<b?a:b});
const ends=(a,b,out)=>({winner:out.winner,score:out.winner===a?'7 : 3':'3 : 7',forfeit:Boolean(out.forfeit)});
// Plays one run that has started. stages: how many matches of a group of four to play (a restart in the middle).
async function playRun(w,x,rule,stages=3){
 const out=(a,b)=>rule(a,b)||lower(a,b);
 if(x.bracket){
  const [a,b,c,d]=x.players.flat(),through=[];
  for(const [stage,p,q] of [['semi_a',a,b],['semi_b',c,d]].slice(0,stages)){
   const o=out(p,q);
   if(o.nobody){await w.lobby.event(x.id,{type:'void',match:stage});continue;}
   if(!o.forfeit||o.late)await w.lobby.event(x.id,{type:'match_start',match:stage});
   await w.lobby.event(x.id,{type:'match_end',match:stage,...ends(p,q,o)});through.push(o.winner);
  }
  if(stages<3||through.length<2)return;
  const [p,q]=through,o=out(p,q);
  if(o.nobody){await w.lobby.event(x.id,{type:'void',match:'final'});return;}
  if(!o.forfeit||o.late)await w.lobby.event(x.id,{type:'match_start',match:'final'});
  await w.lobby.event(x.id,{type:'match_end',match:'final',...ends(p,q,o)});return;
 }
 const [[a],[b]]=x.teams,o=out(a,b),base={ready:true,address:'192.0.2.7:27015'};
 if(!o.forfeit&&!o.nobody){w.polls.set(x.id,{...base,status:'running'});await w.lobby.event(x.id);}
 w.polls.set(x.id,o.nobody?{...base,status:'noshow'}:{...base,status:'finished',winnerTeam:o.winner===a?0:1,scores:o.winner===a?[7,3]:[3,7],forfeit:Boolean(o.forfeit)});
 await w.lobby.event(x.id);
}
async function playAll(w,rule=()=>null,stop=()=>false){
 for(let i=0;i<200;i++){
  await settle();await settle();
  const x=w.starts.shift();if(!x)return;
  if(stop(x)){w.starts.unshift(x);return;}
  await playRun(w,x,rule);
 }
 throw new Error('the cup never ends');
}
// A code cup with players 1 to n signed up and checked in, started.
async function cup(w,n,raw={},{absent=[]}={}){
 const day=berlinDay(w.now),id=w.cups.save(HOST,{name:'Test cup',size:16,day,time:'20:00',...raw});w.cups.publish(HOST,id);
 const code=w.cups.adminOne(id).code,c=()=>w.cups.open(code);
 for(let i=1;i<=n;i++)w.cups.signUp(c(),w.user(i));
 await w.to(c().opens);
 for(let i=1;i<=n;i++)if(!absent.includes(i))w.cups.checkIn(c(),U(i));
 await w.to(c().closes);await w.to(c().starts);
 return {id,code,c};
}
// The rule for every cup: what is paid plus what is carried equals the budget plus what was carried in.
function adds(w,id,{canceled=false}={}){
 const x=w.cups.adminOne(id),db=w.store.money.db,sum=q=>db.prepare(q).get(id).n||0,paid=x.paid.reduce((n,p)=>n+p.amount,0);
 assert.equal(sum("SELECT SUM(amount) AS n FROM ledger WHERE ref=? AND kind LIKE 'cup_%'"),paid,'players got what the prize list says');
 assert.equal(sum("SELECT SUM(amount) AS n FROM ledger WHERE ref=? AND kind='cup' AND user='#house'"),0-paid,'the house paid it');
 if(!canceled)assert.equal(paid+x.carriedOut,(x.kind==='daily'?10:x.cost)+x.carriedIn,'paid plus carried equals the budget plus carried in');
 return Object.fromEntries(x.paid.reduce((m,p)=>m.set('P'+Number(p.user.slice(-4)),(m.get('P'+Number(p.user.slice(-4)))||0)+p.amount),new Map()));
}

test('a full 16-player cup with a boss: four groups, one group of winners, then the boss; beating the boss pays everything',async t=>{
 const w=world(t);w.store.ledger.ensure(BOSS);
 const {id,c}=await cup(w,16,{boss:BOSS}),seen=[];
 await playAll(w,(a,b)=>{seen.push([a,b]);return null;});
 assert.equal(c().state,'finished');assert.equal(w.runs,6,'4 + 1 groups and the boss match');assert.equal(seen.length,16);
 const won=adds(w,id);
 assert.deepEqual(won,{P1:4*2+10+10,P2:3*2,P3:2*2,P4:2*2,P5:2,P6:2,P7:2,P8:2});
 assert.equal(w.store.ledger.balance(U(1)),28);assert.equal(w.cups.adminOne(id).carriedOut,0);
});

test('the sizes 8, 16 and 32 run as groups of four on the two-arena map and single matches on aim_map, first to the cup\'s own N',async t=>{
 for(const [size,groups,singles] of [[8,2,1],[16,5,0],[32,10,1]]){
  const w=world(t,{servers:2}),all=[];
  const {id,c}=await cup(w,size,{size,firstTo:5});
  await playAll(w,()=>null,x=>{all.push(x);return false;});
  assert.equal(c().state,'finished',size+' players');
  assert.equal(all.filter(x=>x.bracket).length,groups);assert.equal(all.filter(x=>!x.bracket).length,singles);
  assert.ok(all.every(x=>x.firstTo===5&&x.kind==='cup'&&x.map===(x.bracket?'3866356163':'3847693853')));
  adds(w,id);
 }
});

test('32 players: S$50 by default, no boss set, so the champion also gets the boss money; the host is warned with fewer than 2 servers',async t=>{
 const w=world(t,{servers:2}),{id}=await cup(w,32,{size:32});
 await playAll(w);
 const x=w.cups.adminOne(id);assert.deepEqual([x.cfg.bounty,x.cfg.crown,x.cfg.boss,x.cost],[1,9,10,50]);
 const paid=adds(w,id);assert.equal(Object.values(paid).reduce((a,b)=>a+b,0),50);assert.equal(paid.P1,5+9+10);
 assert.equal(w.cups.plan({size:32}).warning,null);
 const one=world(t,{servers:1});assert.match(one.cups.plan({size:32}).warning,/at least 2 servers/);assert.equal(one.cups.plan({size:16}).warning,null);
});

test('with one server for single matches only, everything runs as single 1v1 matches',async t=>{
 const w=world(t,{groups:false}),{id,c}=await cup(w,16);
 await playAll(w);assert.equal(c().state,'finished');assert.equal(w.runs,15);adds(w,id);
});

test('empty seats are byes: their bounties go to the champion, and a group with an empty seat runs as single matches',async t=>{
 const w=world(t),{id,c}=await cup(w,13),all=[];
 await playAll(w,()=>null,x=>{all.push(x);return false;});
 assert.equal(c().state,'finished');assert.ok(all.some(x=>!x.bracket));assert.equal(all.filter(x=>x.bracket).length,2,'the full group and the group of winners');
 const won=adds(w,id);assert.equal(Object.values(won).reduce((a,b)=>a+b,0),50);assert.equal(w.cups.adminOne(id).carriedOut,0);
});

test('a player who checked out of the cup by not checking in loses the seat to the waiting list, in order',async t=>{
 const w=world(t),{id,c}=await cup(w,10,{size:8},{absent:[2,5]}),x=w.cups.adminOne(id);
 assert.deepEqual(x.players.map(p=>p.name).sort(),['P1','P10','P3','P4','P6','P7','P8','P9']);assert.equal(c().state,'running');
});

test('a no-show earns the opponent no bounty; a double no-show leaves the next opponent a bye; all of it ends with the champion',async t=>{
 const w=world(t),{id,c}=await cup(w,16);
 const first=w.starts[0].players.flat(),[a,b,x,y]=first;
 await playAll(w,(p,q)=>p===a&&q===b?{winner:a,forfeit:true}:p===x&&q===y?{nobody:true}:null);
 assert.equal(c().state,'finished');
 const row=w.cups.adminOne(id),how=row.rounds[0].matches.map(m=>m.how);
 assert.ok(how.includes('forfeit')&&how.includes('nobody'));assert.equal(row.rounds[1].matches[0].how,'bye');
 const won=adds(w,id);assert.equal(Object.values(won).reduce((m,n)=>m+n,0),50);assert.ok(!row.paid.some(p=>p.ref===row.rounds[0].matches[0].key));
});

test('nobody comes to the final: the crown has no winner, and the money that is left is carried',async t=>{
 const w=world(t),{id}=await cup(w,8,{size:8}),finalists=[];
 await playAll(w,(a,b)=>{if(w.runs===3){finalists.push(a,b);return {nobody:true};}return null;});
 assert.equal(finalists.length,2);const x=w.cups.adminOne(id);
 assert.equal(x.state,'finished');assert.equal(adds(w,id).P1,4);assert.equal(x.carriedOut,24-12);
});

test('the boss wins: the boss money is carried to the cup the host picks, and only to one',async t=>{
 const w=world(t);w.store.ledger.ensure(BOSS);
 const {id}=await cup(w,16,{boss:BOSS});await playAll(w,(a,b)=>b===BOSS?{winner:BOSS}:null);
 assert.equal(adds(w,id).P1,8+10);assert.equal(w.cups.adminOne(id).carriedOut,10);
 w.now+=12*HOUR;const day=berlinDay(w.now);
 const next=w.cups.save(HOST,{name:'Second',size:8,day,time:'20:00',boss:BOSS,from:id});
 assert.equal(w.cups.adminOne(next).carriedIn,10);assert.deepEqual(w.cups.adminView().carries,[]);
 assert.throws(()=>w.cups.save(HOST,{name:'Third',size:8,day,time:'21:00',boss:BOSS,from:id}),{code:409});
 // canceled before it starts: the carried money is free again
 w.cups.cancel(HOST,next,'');assert.deepEqual(w.cups.adminView().carries.map(x=>x.amount),[10]);adds(w,next,{canceled:true});
 const third=await cup(w,8,{size:8,boss:BOSS,from:next});await playAll(w);
 assert.equal(adds(w,third.id).P1,3*2+5+5+10);assert.deepEqual(w.cups.adminView().carries,[]);
});

test('a boss who does not show up, and nobody at the boss match: the champion gets the boss money',async t=>{
 for(const out of [{winner:U(1),forfeit:true},{nobody:true}]){
  const w=world(t);w.store.ledger.ensure(BOSS);
  const {id}=await cup(w,8,{size:8,boss:BOSS});await playAll(w,(a,b)=>b===BOSS?out:null);
  assert.equal(adds(w,id).P1,3*2+5+5);assert.equal(w.cups.adminOne(id).carriedOut,0);
 }
});

test('canceling halfway keeps the bounties already won and pays nothing else',async t=>{
 const w=world(t),{id,c}=await cup(w,16);
 await playRun(w,w.starts.shift(),()=>null);await settle();
 w.cups.cancel(HOST,id,'Server trouble');
 assert.equal(c().state,'canceled');const won=adds(w,id,{canceled:true});
 assert.equal(Object.values(won).reduce((a,b)=>a+b,0),3*2);await playAll(w);adds(w,id,{canceled:true});
 assert.equal(w.cups.playing(),false);assert.equal(w.cups.busy(U(1)),null);
});

test('a restart halfway: finished matches stay, the interrupted ones are played again, nothing is paid twice',async t=>{
 const w=world(t),{id}=await cup(w,16);
 await playRun(w,w.starts.shift(),()=>null);await settle();await settle();
 // the next group is in its second match when the site goes down
 await playRun(w,w.starts.shift(),()=>null,1);
 const before=w.cups.adminOne(id).rounds.flatMap(r=>r.matches).filter(m=>m.how==='played').map(m=>m.key),paid=w.cups.adminOne(id).paid.length;
 assert.equal(before.length,4);assert.equal(paid,2,'the group winners\' first bounties');
 w.boot();await w.tick();
 const again=[];await playAll(w,(a,b)=>{again.push([a,b].join());return null;});
 const x=w.cups.adminOne(id);assert.equal(x.state,'finished');assert.equal(again.length,15-4);
 assert.equal(Object.values(adds(w,id)).reduce((a,b)=>a+b,0),50);
});

test('a repeated webhook changes nothing',async t=>{
 const w=world(t),{id}=await cup(w,8,{size:8}),x=w.starts.shift();
 await playRun(w,x,()=>null);await playRun(w,x,(a,b)=>({winner:b}));
 await playAll(w);await playRun(w,x,(a,b)=>({winner:b}));
 assert.equal(Object.values(adds(w,id)).reduce((a,b)=>a+b,0),24);assert.equal(w.cups.adminOne(id).winner,undefined);
 assert.equal(w.cups.view(w.cups.open(w.cups.adminOne(id).code)).winner.name,'P1');
});

test('a server that fails: the matches are played again one by one, and after three tries the host decides',async t=>{
 let bad=true;const w=world(t,{failing:()=>bad}),{id}=await cup(w,8,{size:8});
 for(let i=0;i<5;i++){await w.to(w.now+2*MIN);for(const s of w.lobby.adminView().servers??[])if(s.blocked)w.lobby.unblock(s.n);}
 const stuck=w.cups.adminOne(id).rounds[0].matches.filter(m=>m.stuck);assert.ok(stuck.length>0);
 assert.throws(()=>w.cups.setResult(HOST,id,stuck[0].key,stuck[0].a.user,''),{code:400});
 bad=false;
 for(const m of stuck)w.cups.setResult(HOST,id,m.key,m.a.user,'No server');
 for(let i=0;i<6&&w.cups.adminOne(id).state==='running';i++){await w.to(w.now+2*MIN);for(const s of w.lobby.adminView().servers??[])if(s.blocked)w.lobby.unblock(s.n);await w.tick();await playAll(w);}
 assert.equal(w.cups.adminOne(id).state,'finished');assert.equal(Object.values(adds(w,id)).reduce((a,b)=>a+b,0),24);
});

test('the host replays a match and sets a result until the next match has started, never after',async t=>{
 const w=world(t,{groups:false}),{id}=await cup(w,8,{size:8});
 await playRun(w,w.starts.shift(),()=>null);await settle();
 const [m]=w.cups.adminOne(id).rounds[0].matches;assert.equal(m.how,'played');
 w.cups.setResult(HOST,id,m.key,m.b.user,'Wrong side won');assert.equal(w.cups.adminOne(id).rounds[0].matches[0].winner,m.b.user);
 w.cups.replay(HOST,id,m.key);assert.equal(w.cups.adminOne(id).rounds[0].matches[0].how,null);
 await playAll(w,()=>null,()=>Boolean(w.cups.adminOne(id).rounds[1].matches[0].winner));
 assert.throws(()=>w.cups.replay(HOST,id,m.key),{code:409});
 await playAll(w);assert.equal(Object.values(adds(w,id)).reduce((a,b)=>a+b,0),24);
 const log=w.store.logs(50).map(x=>x.action);assert.ok(log.includes('cup-replay')&&log.includes('cup-result'));
});

test('a player removed or banned in the middle: the opponent goes through without a bounty, and the others play on',async t=>{
 const w=world(t),{id}=await cup(w,8,{size:8}),[a,b]=w.starts[0].players.flat();
 w.cups.remove(HOST,id,a);await settle();assert.equal(w.cups.busy(a),null);
 w.banned.add(U(2));w.cups.onBan(U(2));w.starts=w.starts.filter(x=>!(x.players||x.teams).flat().includes(a)&&!(x.players||x.teams).flat().includes(U(2)));
 await playAll(w);
 const x=w.cups.adminOne(id);assert.equal(x.state,'finished');assert.ok(x.rounds[0].matches.some(m=>m.how==='removed'&&m.winner===b));
 assert.equal(Object.values(adds(w,id)).reduce((m,n)=>m+n,0),24);assert.ok(!x.paid.some(p=>p.user===a||p.user===U(2)));
});

test('the host moves a player up: to the front of the waiting list before the start, into an empty seat after it',async t=>{
 const w=world(t),day=berlinDay(w.now),id=w.cups.save(HOST,{name:'Full cup',size:8,day,time:'20:00'});w.cups.publish(HOST,id);
 const c=w.cups.open(w.cups.adminOne(id).code);for(let i=1;i<=11;i++)w.cups.signUp(c,w.user(i));
 assert.deepEqual(w.cups.adminOne(id).waiting.map(p=>p.name),['P9','P10','P11']);
 w.cups.moveUp(HOST,id,U(11));assert.deepEqual(w.cups.adminOne(id).waiting.map(p=>p.name),['P11','P9','P10']);
 await w.to(c.opens);for(let i=1;i<=11;i++)w.cups.checkIn(c,U(i));await w.to(c.closes);await w.to(c.starts);
 const gone=c.matches.get('r1-3').a;w.cups.remove(HOST,id,gone);
 w.cups.moveUp(HOST,id,U(9));const m=c.matches.get('r1-3');assert.ok([m.a,m.b].includes(U(9))&&!m.done);
});

test('one seat per person, and no seat for banned players, the boss or somebody a level too high',async t=>{
 const w=world(t,{links:{[U(2)]:[U(1)],[U(1)]:[U(2)]}}),id=w.cups.save(HOST,{name:'Strict cup',size:8,day:berlinDay(w.now),time:'20:00',boss:w.user(900)});
 const c=()=>w.cups.open(w.cups.adminOne(id).code);
 assert.throws(()=>c(),{code:404},'a draft does not exist for players');w.cups.publish(HOST,id);
 w.cups.signUp(c(),w.user(1));assert.throws(()=>w.cups.signUp(c(),w.user(2)),/linked/);assert.throws(()=>w.cups.signUp(c(),U(1)),{code:409});
 w.banned.add(w.user(3));assert.throws(()=>w.cups.signUp(c(),U(3)),{code:403});assert.throws(()=>w.cups.signUp(c(),U(900)),/boss/);
 w.cups.remove(HOST,id,U(1));assert.throws(()=>w.cups.signUp(c(),U(1)),/removed/);
 // linked only after both signed up: the second one cannot check in
 w.cups.signUp(c(),w.user(4));w.cups.signUp(c(),w.user(5));w.links[U(5)]=[U(4)];w.links[U(4)]=[U(5)];
 await w.to(c().opens);w.cups.checkIn(c(),U(4));assert.throws(()=>w.cups.checkIn(c(),U(5)),/linked/);
});

test('a checked-in player cannot sit at a table until they are out; a player at a table cannot check in',async t=>{
 const w=world(t),stake=u=>w.store.money.tx(()=>w.store.money.credit(u,100,'deposit','x'));
 const id=w.cups.save(HOST,{name:'Busy cup',size:8,day:berlinDay(w.now),time:'20:00'});w.cups.publish(HOST,id);
 const c=w.cups.open(w.cups.adminOne(id).code);for(let i=1;i<=8;i++){w.cups.signUp(c,w.user(i));stake(U(i));}
 w.now=c.opens-MIN;w.lobby.create(U(1),{kind:'classic',format:'1v1',stake:2});await w.to(c.opens);
 assert.throws(()=>w.cups.checkIn(c,U(1)),/match first/);w.lobby.leave(U(1));
 for(let i=1;i<=8;i++)w.cups.checkIn(c,U(i));
 assert.throws(()=>w.lobby.create(U(1),{kind:'classic',format:'1v1',stake:2}),/checked in/);
 await w.to(c.closes);await w.to(c.starts);
 const out=[];await playRun(w,w.starts.shift(),(a,b)=>{out.push(b);return null;},1);
 w.lobby.create(out[0],{kind:'classic',format:'1v1',stake:2});w.lobby.leave(out[0]);
});

test('the revenge: once, against the player who knocked you out; cup matches get the servers first',async t=>{
 const w=world(t),{id,c}=await cup(w,8,{size:8}),beaten=[];
 await playRun(w,w.starts.shift(),(a,b)=>{beaten.push([b,a]);return null;},1);
 const [[loser,winner]]=beaten;
 assert.equal(w.cups.revenge(loser,winner),id);assert.equal(w.cups.revenge(winner,loser),null);
 assert.equal(w.cups.view(c(),loser).me.revenge.key,'key-'+Number(winner.slice(-4)));
 await playAll(w);
 w.cups.noteRevenge(id,'table-1',loser,winner);assert.equal(w.cups.revenge(loser,winner),id,'a challenge that was never played does not use it up');
 w.store.saveResult({tableId:'table-1',kind:'classic',format:'1v1',stake:2,prize:4,each:4,pot:4,score:'7 : 1',finishedAt:w.now,players:[loser,winner],winners:[winner],times:null,private:true});
 assert.equal(w.cups.revenge(loser,winner),null);assert.equal(w.cups.adminOne(id).stats.revenges,1);
 w.now+=2*DAY;assert.equal(w.cups.revenge(beaten[0][1],beaten[0][0]),null);
});

test('codes: made by the site or chosen, 10 wrong ones per account and 30 per address, and the right one is locked too until later',async t=>{
 const w=world(t),day=berlinDay(w.now),id=w.cups.save(HOST,{name:'Secret',size:8,day,time:'20:00'}),code=w.cups.adminOne(id).code;
 assert.match(code,/^[A-HJ-NP-Z2-9]{8}$/);w.cups.publish(HOST,id);
 const named=w.cups.save(HOST,{name:'Named',size:8,day,time:'20:00',code:'gio cup'});assert.equal(w.cups.adminOne(named).code,'GIOCUP');
 assert.throws(()=>w.cups.save(HOST,{name:'Again',size:8,day,time:'20:00',code:'GIOCUP'}),{code:409});assert.throws(()=>w.cups.save(HOST,{name:'Again',size:8,day,time:'20:00',code:'DAILY'}),{code:409});
 const a={user:w.user(1),ip:'1.1.1.1'};
 w.cups.signUp(w.cups.open(code,a),U(1));
 for(let i=0;i<10;i++)assert.throws(()=>w.cups.open('WRONG'+i,a),{code:404});
 assert.throws(()=>w.cups.open('WRONGX',a),{code:429});assert.equal(w.cups.open(code,a).id,id,'somebody already in the cup still sees it');
 assert.throws(()=>w.cups.open(code,{user:U(1)+'x',ip:'1.1.1.1'})&&0||w.cups.open('NOPE',{user:U(1)}),{code:429});
 for(let i=0;i<20;i++)assert.throws(()=>w.cups.open('NOPE'+i,{user:'guest'+i,ip:'1.1.1.1'}),{code:404});
 assert.throws(()=>w.cups.open(code,{user:U(2),ip:'1.1.1.1'}),{code:429});
 w.now+=16*MIN;assert.equal(w.cups.open(code,{user:U(2),ip:'1.1.1.1'}).id,id);
});

test('the announcement has the facts only, the length is an estimate from the servers',t=>{
 const w=world(t);w.store.ledger.ensure(BOSS);
 const id=w.cups.save(HOST,{name:'Friday Cup',size:16,day:'2027-02-05',time:'20:00',boss:BOSS,code:'FRIDAY'}),x=w.cups.adminOne(id);
 assert.equal(x.announcement,['Friday Cup','1v1, 16 players, first to 7. Free entry.','Start: Fri 5 Feb, 20:00 CET. Check-in: 19:40 to 19:55.','Prizes, S$50 in total: S$2 for every match won, S$10 for the champion, S$10 if the champion beats P900.','Withdrawals start at S$10. 18+.','https://spin.test/cup/FRIDAY'].join('\n').replace('Fri 5 Feb, 20:00 CET',x.announcement.match(/Start: (.*?)\. /)[1]));
 assert.match(x.announcement,/20:00/);
 const size=32,firstTo=7;assert.ok(estimate({size,firstTo,servers:{all:1,groups:1}})>1.7*estimate({size,firstTo,servers:{all:2,groups:2}}));
});

// ---- Daily Champion ----
// Today's cup with these players checked in, played to the end. paid: who finished a paid match in the day before.
const paidMatch=(w,u,at=w.now-HOUR)=>w.store.saveResult({tableId:'paid-'+u+at,kind:'classic',format:'1v1',stake:2,prize:4,each:4,pot:4,score:'7 : 1',finishedAt:at,players:[u,U(8000)],winners:[u],times:null,private:true});
async function dailyCup(w,players,{rule,play=true}={}){
 const c=w.cups.open('DAILY');
 for(const n of players)if(!c.players.has(U(n)))w.cups.signUp(c,w.user(n));
 await w.to(c.opens);for(const n of players)w.cups.checkIn(c,U(n));
 await w.to(c.closes);await w.to(c.starts);if(play)await playAll(w,rule);return c;
}
const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
async function dailyWorld(t,opts,raw={}){const w=world(t,opts);w.cups.saveDaily(HOST,{on:true,size:8,...raw});await w.tick();return w;}

test('daily: seats are split in half; free ones go to whoever waits when check-in closes',()=>{
 const p=(n,paid)=>({user:n,paid}),list=[p(1),p(2),p(3),p(4),p(5),p(6),p(7,true),p(8,true)];
 const a=seatsOf(list,8,true);assert.deepEqual(a.seated.map(x=>x.user),[1,2,3,4,7,8]);assert.deepEqual(a.waiting.map(x=>x.user),[5,6]);assert.deepEqual(a.room,{open:0,paid:2});
 // paid players fill their own half first, then the open one
 const b=seatsOf([1,2,3,4,5,6].map(n=>p(n,true)),8,true);assert.equal(b.seated.length,6);assert.deepEqual(b.room,{open:2,paid:0});
 assert.equal(seatsOf(list,8,false).seated.length,8);
});

test('daily: a paid match opens the paid half, also when it is finished after signing up',async t=>{
 const w=await dailyWorld(t),c=w.cups.open('DAILY');
 for(const n of range(1,5))w.cups.signUp(c,w.user(n));paidMatch(w,w.user(6));w.cups.signUp(c,U(6));
 assert.equal(w.cups.view(c,U(5)).me.seat,false);assert.equal(w.cups.view(c,U(6)).me.seat,true);assert.deepEqual([w.cups.view(c).seats.open,w.cups.view(c).seats.paid],[0,3]);
 w.cups.onResult({stake:2,players:[U(5)]});assert.equal(w.cups.view(c,U(5)).me.seat,true);
});

test('daily: the first day\'s winner takes the title and both prizes; the next cup opens at once',async t=>{
 const w=await dailyWorld(t),c=await dailyCup(w,range(1,8));
 assert.equal(c.state,'finished');assert.deepEqual(adds(w,c.id),{P1:10});
 const s=w.cups.summary(null);assert.equal(s.champion.name,'P1');assert.equal(s.cup.state,'signup');assert.equal(w.cups.open('DAILY').day,addDays(c.day,1));
 assert.throws(()=>w.cups.signUp(w.cups.open('DAILY'),U(1)),/champion/);
});

test('daily: title defended, title lost, and a champion who does not come',async t=>{
 const w=await dailyWorld(t);await dailyCup(w,range(1,8));
 const two=await dailyCup(w,range(2,9));
 assert.deepEqual(adds(w,two.id),{P2:5,P1:5});assert.equal(w.cups.summary(null).champion.name,'P1');
 const three=await dailyCup(w,range(2,9),{rule:(a,b)=>b===U(1)?{winner:a}:null});
 assert.deepEqual(adds(w,three.id),{P2:10});
 const h=w.cups.page(w.cups.open('DAILY'),null).history;assert.equal(h.past[0].name,'P1');assert.equal(h.past[0].days,2);assert.equal(h.longest.name,'P1');
 const four=await dailyCup(w,range(3,10),{rule:(a,b)=>b===U(2)?{winner:a,forfeit:true}:null});
 assert.deepEqual(adds(w,four.id),{P3:10});assert.equal(w.cups.summary(null).champion.name,'P3');
 assert.equal(w.cups.adminView().daily.cost30,40);assert.equal(w.cups.adminView().daily.costToday,10);
});

test('daily: a banned champion loses the title, and the next winner takes both prizes',async t=>{
 const w=await dailyWorld(t);await dailyCup(w,range(1,8));
 w.banned.add(U(1));w.cups.onBan(U(1));assert.equal(w.cups.summary(null).champion,null);
 const two=await dailyCup(w,range(2,9));assert.deepEqual(adds(w,two.id),{P2:10});
 // banned while the title match is waiting
 const three=await dailyCup(w,range(3,10),{rule:(a,b)=>{if(w.starts.length===0&&a===U(3)&&b===U(4)){w.banned.add(U(2));}return null;}});
 w.cups.onBan(U(2));await playAll(w);assert.deepEqual(adds(w,three.id),{P3:10});
});

test('daily: with fewer than 8 players it does not run, the title stays and nothing is paid; with 9 there are byes',async t=>{
 const w=await dailyWorld(t,{},{size:16});await dailyCup(w,range(1,9));assert.equal(w.cups.summary(null).champion.name,'P1');
 const two=await dailyCup(w,range(2,8));
 assert.equal(two.state,'skipped');assert.match(two.note,/7 of 8/);assert.equal(w.cups.adminOne(two.id).paid.length,0);assert.equal(w.cups.summary(null).champion.name,'P1');
});

test('daily: down at the start time it starts up to 30 minutes late, after that the day is skipped; no day runs twice',async t=>{
 const w=await dailyWorld(t),c=w.cups.open('DAILY');for(const n of range(1,8))w.cups.signUp(c,w.user(n));
 await w.to(c.opens);for(const n of range(1,8))w.cups.checkIn(c,U(n));await w.to(c.closes);
 w.now=c.starts+20*MIN;w.boot();await w.tick();
 assert.equal(w.cups.adminOne(c.id).state,'running');await playAll(w);adds(w,c.id);
 w.boot();await w.tick();assert.notEqual(w.cups.open('DAILY').day,c.day);
 const next=w.cups.open('DAILY');for(const n of range(2,9))w.cups.signUp(next,U(n)===U(9)?w.user(9):U(n));
 await w.to(next.opens);for(const n of range(2,9))w.cups.checkIn(next,U(n));await w.to(next.closes);
 w.now=next.starts+31*MIN;w.boot();await w.tick();
 assert.equal(w.cups.adminOne(next.id).state,'skipped');assert.equal(w.cups.adminOne(next.id).paid.length,0);assert.equal(w.cups.open('DAILY').day,addDays(next.day,1));
});

test('daily: down during check-in, players get five more minutes once it is back',async t=>{
 const w=await dailyWorld(t),c=w.cups.open('DAILY');for(const n of range(1,8))w.cups.signUp(c,w.user(n));
 w.now=c.starts+5*MIN;w.boot();await w.tick();
 const d=w.cups.open('DAILY');assert.equal(d.id,c.id);assert.equal(d.state,'checkin');assert.equal(d.closed,false);
 for(const n of range(1,8))w.cups.checkIn(d,U(n));await w.to(d.starts);assert.equal(d.state,'running');
});

test('daily: 19:00 in Berlin through both changes of summer time',async t=>{
 assert.equal(new Date(berlinTime('2027-03-27','19:00')).toISOString(),'2027-03-27T18:00:00.000Z');
 assert.equal(new Date(berlinTime('2027-03-28','19:00')).toISOString(),'2027-03-28T17:00:00.000Z');
 assert.equal(new Date(berlinTime('2027-10-30','19:00')).toISOString(),'2027-10-30T17:00:00.000Z');
 assert.equal(new Date(berlinTime('2027-10-31','19:00')).toISOString(),'2027-10-31T18:00:00.000Z');
 // the hour that does not exist moves later, the one that comes twice is one moment
 assert.equal(berlinClock(berlinTime('2027-03-28','02:30')),'03:30');assert.equal(berlinClock(berlinTime('2027-10-31','02:30')),'02:30');
 for(const [at,days] of [['2027-03-26T12:00:00Z',4],['2027-10-29T10:00:00Z',4]]){
  const w=await dailyWorld(t,{at}),seen=[];
  for(let i=0;i<days;i++){const c=w.cups.open('DAILY');seen.push(c.day);assert.equal(berlinClock(c.starts),'19:00');for(const at of [c.opens,c.closes,c.starts])await w.to(at);}
  assert.deepEqual(seen,seen.map((_,i)=>addDays(seen[0],i)));
 }
});

test('daily: skip a day and change the time from the next day on',async t=>{
 const w=await dailyWorld(t),c=w.cups.open('DAILY'),today=c.day;
 w.cups.saveDaily(HOST,{time:'21:30'});assert.equal(berlinClock(w.cups.open('DAILY').starts),'19:00','today keeps its time');
 w.cups.skipDay(HOST,today,true);const next=w.cups.open('DAILY');assert.equal(next.day,addDays(today,1));assert.equal(berlinClock(next.starts),'21:30');
 w.cups.saveDaily(HOST,{time:'18:00'});assert.equal(berlinClock(w.cups.open('DAILY').starts),'18:00','a cup open for a later day moves');
 w.cups.skipDay(HOST,addDays(today,2),true);const now=w.cups.open('DAILY');for(const at of [now.opens,now.closes,now.starts])await w.to(at);assert.equal(w.cups.open('DAILY').day,addDays(today,3));
 assert.throws(()=>w.cups.skipDay(HOST,addDays(today,-1),true),{code:400});
 w.cups.saveDaily(HOST,{on:false});w.cups.skipDay(HOST,addDays(today,3),true);assert.throws(()=>w.cups.open('DAILY'),{code:404});
});

test('a pause holds the next matches, and a code cup held back starts when it is resumed',async t=>{
 const w=world(t),id=w.cups.save(HOST,{name:'Held cup',size:8,day:berlinDay(w.now),time:'20:00'});w.cups.publish(HOST,id);
 const c=w.cups.open(w.cups.adminOne(id).code);for(let i=1;i<=8;i++)w.cups.signUp(c,w.user(i));
 await w.to(c.opens);for(let i=1;i<=8;i++)w.cups.checkIn(c,U(i));await w.to(c.closes);w.cups.pause(HOST,id,true);
 await w.to(c.starts+HOUR);assert.equal(c.state,'checkin');w.cups.pause(HOST,id,false);await w.tick();assert.equal(c.state,'running');
 w.cups.pause(HOST,id,true);await playRun(w,w.starts.shift(),()=>null);await playAll(w);assert.equal(c.state,'running');
 w.cups.pause(HOST,id,false);await w.tick();await playAll(w);assert.equal(c.state,'finished');adds(w,id);
});

// ---- the site ----
async function site(t,env={},opts={}){
 const app=build({LOCAL_TEST_LOGIN:'yes',...env},opts);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 const get=(who,path)=>fetch(base+path,{headers:cookies[who]?{cookie:cookies[who]}:{},redirect:'manual'});
 const post=(who,path,body={})=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',...(cookies[who]?{cookie:cookies[who]}:{})},body:JSON.stringify(body)});
 const sign=async n=>{const id='765611980000001'+String(n).padStart(2,'0'),r=await post('',' /api/test-login'.trim(),{id});cookies[n]=r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');return id;};
 return {app,base,get,post,sign};
}

test('on the site: the link, sign-up, check-in, a cup played to the end, and nothing of it in the lobby, the results or the partners\' shares',async t=>{
 let now=Date.parse('2027-02-01T12:00:00Z');const s=await site(t,{},{cupNow:()=>now,cupOrder:x=>x}),ids=[];
 for(let n=1;n<=10;n++)ids.push(await s.sign(n));
 const out=await(await s.post(1,'/api/admin/cups/save',{name:'Site cup',size:8,day:'2027-02-01',time:'20:00',code:'SITECUP',boss:ids[9]})).json();
 assert.equal((await s.post(1,'/api/admin/cups/open',{id:out.id})).status,200);
 const link=await s.get('','/cup/sitecup');assert.equal(link.status,303);assert.equal(link.headers.get('location'),'/#/cup/SITECUP');
 assert.equal((await s.get('','/cup/NOSUCHCUP')).headers.get('location'),'/#/cup/NOSUCHCUP');
 for(let n=2;n<=9;n++)assert.equal((await s.post(n,'/api/cup/signup',{code:'SITECUP'})).status,200);
 const text=await(await s.get(2,'/api/cup/SITECUP')).text();assert.doesNotMatch(text,/7656119\d{10}/,'no SteamID');
 const go=async at=>{now=at;s.app.cups.tick();await s.app.lobby.tick();await new Promise(r=>setTimeout(r,20));await s.app.lobby.tick();};
 const c=s.app.cups.open('SITECUP');await go(c.opens);
 assert.equal((await(await s.get(2,'/api/state')).json()).cup.checkin,true);
 for(let n=2;n<=9;n++)assert.equal((await s.post(n,'/api/cup/checkin',{code:'SITECUP'})).status,200);
 const sit=await s.post(2,'/api/tables',{kind:'classic',format:'1v1',stake:2});assert.ok(sit.status>=400);assert.match((await sit.json()).error,/checked in/);
 await go(c.closes);await go(c.starts);assert.equal(c.state,'running');
 const mine=(await(await s.get(2,'/api/state')).json()).cup;assert.equal(mine.match.state,'joining');assert.match(mine.match.address,/^192\.0\.2\./);
 for(let i=0;i<40&&c.state==='running';i++){for(let n=2;n<=10;n++)await s.post(n,'/api/mock-result',{team:0});await go(now+1000);}
 assert.equal(c.state,'finished');
 const page=(await(await s.get(2,'/api/cup/SITECUP')).json()).cup;assert.ok(page.winner&&page.results.length);
 const state=await(await s.get('','/api/state')).json();assert.equal(state.recent.length,0);
 assert.equal((await(await s.get('','/api/leaderboard?period=all')).json()).rows.length,0);
 assert.equal(s.app.store.overview(0).settled,0);
});
