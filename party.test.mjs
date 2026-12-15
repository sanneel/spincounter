// Parties: friends who sit on one 5v5 team. The leader picks the table; each member pays their own entry.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
import {makeLobby} from './tables.mjs';

const quiet={error(){},log(){}};
const IDS=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
const provider={slotCount:2,async start(){return {providerId:'1',address:'192.0.2.1:27015',ready:true}},async poll(){return {ready:true,address:'192.0.2.1:27015',status:'ready'}},async stop(){}};
function lobbyWith(balances=new Map()){
 const profiles=new Map(IDS.map((id,i)=>[id,{name:'p'+(i+1),avatar:null}]));
 return {balances,lobby:makeLobby({provider,balances,profiles,log:quiet,prewarm:false})};
}
const FIVE={kind:'classic',format:'5v5',stake:10};

test('a party sits together on one 5v5 team, each member paying their own entry',()=>{
 const {lobby,balances}=lobbyWith();
 const [lead,a,b,c,solo]=IDS;
 const {code}=lobby.partyCreate(lead);
 for(const u of [a,b])lobby.partyJoin(u,code);
 const t=lobby.create(lead,FIVE);
 assert.deepEqual(t.teams[0].map(s=>s.id),[lead,a,b],'the whole party on the leader\'s team');
 assert.equal(t.teams[1].length,0);
 for(const u of [lead,a,b]){assert.equal(balances.get(u),990,'entry held from each balance');assert.equal(lobby.tableOf(u),t.id);}
 // a solo player still joins on their own; the other team fills first only when asked for
 lobby.join(solo,t.id,1);assert.deepEqual(t.teams[1].map(s=>s.id),[solo]);
 // a fourth friend joins the party later and is not seated by it
 lobby.partyJoin(c,code);assert.equal(lobby.tableOf(c),null);
 // members see the party; only the leader is marked as leading
 const v=lobby.view(a).party;
 assert.equal(v.code,code);assert.equal(v.leader,false);assert.deepEqual(v.members.map(m=>m.label),['p1','p2','p3','p4']);
 assert.equal(v.members.find(m=>m.leader).label,'p1');assert.equal(lobby.view(lead).party.leader,true);
});

test('one member cannot afford the entry: nobody sits and the leader is told why',()=>{
 const balances=new Map([[IDS[2],5]]);
 const {lobby}=lobbyWith(balances);
 const [lead,a,poor,x]=IDS;
 const {code}=lobby.partyCreate(lead);lobby.partyJoin(a,code);lobby.partyJoin(poor,code);
 assert.throws(()=>lobby.create(lead,FIVE),e=>e.code===409&&/^Nobody sat down\. p3: not enough balance/.test(e.message));
 for(const u of [lead,a,poor])assert.equal(lobby.tableOf(u),null);
 assert.equal(balances.get(lead)??1000,1000);assert.equal(balances.get(a)??1000,1000);assert.equal(balances.get(poor),5);
 assert.equal(lobby.view(lead).tables.length,0,'no table was opened');
 // joining someone else's table: the same, and the table is untouched
 const t=lobby.create(x,FIVE);
 assert.throws(()=>lobby.join(lead,t.id),/Nobody sat down\. p3: not enough balance/);
 assert.equal(t.teams.flat().length,1);assert.equal(balances.get(lead)??1000,1000);
 // once the poor member leaves, the rest sit down
 lobby.partyLeave(poor);lobby.join(lead,t.id);
 assert.deepEqual(t.teams[1].map(s=>s.id),[lead,a]);
});

test('a party needs a team with a seat for everyone; members cannot take 5v5 seats alone; SpinCounter and 1v1 stay solo',()=>{
 const {lobby}=lobbyWith();
 const [lead,a,b,o1,o2,o3,o4]=IDS;
 const {code}=lobby.partyCreate(lead);lobby.partyJoin(a,code);lobby.partyJoin(b,code);
 const t=lobby.create(o1,FIVE);
 for(const u of [o2,o3])lobby.join(u,t.id,0);
 for(const u of [o4])lobby.join(u,t.id,1);
 // team 0 has 2 free seats, team 1 has 4: the party goes to team 1 whatever it asked for
 lobby.join(lead,t.id,0);assert.deepEqual(t.teams[1].map(s=>s.id),[o4,lead,a,b]);
 lobby.leave(lead);lobby.leave(a);lobby.leave(b);
 lobby.join(IDS[7],t.id,1);lobby.join(IDS[8],t.id,1);
 assert.throws(()=>lobby.join(lead,t.id),/No team at this table has 3 free seats/);
 // a member is told the leader picks the 5v5 table
 assert.throws(()=>lobby.create(a,FIVE),/party leader picks the 5v5 table/);
 // other modes: the leader sits alone
 const duel=lobby.create(lead,{kind:'classic',format:'1v1',stake:10});
 assert.equal(duel.teams.flat().length,1);assert.equal(lobby.tableOf(a),null);
 lobby.leave(lead);
 const spin=lobby.create(lead,{kind:'spin',format:'1v1',stake:10});
 assert.equal(spin.teams.flat().length,1);
});

test('party API: create, invite link, join, kick, leave; a party sits at a 5v5 table; level rules apply to every member',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 t.after(()=>app.server.close());
 const post=async(p,cookie,payload)=>{const r=await fetch(base+p,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});return {status:r.status,body:await r.json().catch(()=>null)};};
 const get=async(p,cookie)=>{const r=await fetch(base+p,{headers:{cookie:cookie??''}});return {status:r.status,body:await r.json().catch(()=>null)};};
 const users=[];for(const id of IDS)users.push((await fetch(base+'/api/test-login',{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','Content-Type':'application/json'},body:JSON.stringify({id})})).headers.getSetCookie()[0].split(';')[0]);
 // FACEIT levels of the test logins: 7, 3, 9, 10, 5 …
 const [lead,a,high,d,e]=users;

 assert.equal((await post('/api/party/create')).status,401,'signed in only');
 const made=await post('/api/party/create',lead);assert.equal(made.status,200);
 const code=made.body.party.code;assert.match(code,/^[A-Z2-9]{6}$/);assert.equal(made.body.party.leader,true);
 assert.equal((await post('/api/party/create',lead)).status,409,'one party at a time');
 // the invite link shows who is in it
 const peek=await get('/api/party/'+code.toLowerCase());
 assert.equal(peek.status,200);assert.equal(peek.body.party.leaderName,'s1mple_fan');assert.equal(peek.body.party.size,1);
 assert.equal((await get('/api/party/ZZZZZZ')).status,404);
 for(const u of [a,high,d])assert.equal((await post('/api/party/join',u,{code})).status,200);
 const seen=(await get('/api/state',a)).body.party;
 assert.equal(seen.leader,false);assert.deepEqual(seen.members.map(m=>[m.label,m.leader]),[['s1mple_fan',true],['NaVi_Zura',false],['gio.awp',false],['dato_ct',false]]);
 assert.equal((await post('/api/party/join',e,{code:'NOPE12'})).status,404);
 // only the leader removes players
 const dKey=seen.members[3].key;
 assert.equal((await post('/api/party/kick',a,{member:dKey})).status,403);
 assert.equal((await post('/api/party/kick',lead,{member:dKey})).status,200);
 assert.equal((await get('/api/state',d)).body.party,null);
 // anyone can leave
 assert.equal((await post('/api/party/join',d,{code})).status,200);
 assert.equal((await post('/api/party/leave',d)).status,200);
 assert.equal((await get('/api/state',lead)).body.party.members.length,3);

 // level 4–7: NaVi_Zura is level 3 and gio.awp level 9, so nobody sits, and the leader is told who and why
 const strict=await post('/api/tables',lead,{kind:'classic',format:'5v5',stake:20,minLevel:4,maxLevel:7});
 assert.equal(strict.status,409);
 assert.equal(strict.body.error,'Nobody sat down. NaVi_Zura: FACEIT level 3, this table is for 4–7. gio.awp: FACEIT level 9, this table is for 4–7.');
 for(const u of [lead,a,high])assert.equal((await get('/api/state',u)).body.table,null);
 assert.equal((await get('/api/state',a)).body.me.balance,1000);

 const open=await post('/api/tables',lead,{kind:'classic',format:'5v5',stake:20});
 assert.equal(open.status,200);
 const table=open.body.table;
 assert.equal(table.taken,3);assert.deepEqual(table.teams[0].map(s=>s.label),['s1mple_fan','NaVi_Zura','gio.awp']);
 for(const u of [a,high]){const s=(await get('/api/state',u)).body;assert.equal(s.table.id,table.id);assert.equal(s.me.balance,980);}
 // a party member can still leave the table alone, entry back
 assert.equal((await post('/api/leave',high)).status,200);
 assert.equal((await get('/api/state',high)).body.me.balance,1000);
});

test('the leader can pay for the whole party; a member who cannot pay their own entry can then sit',()=>{
 const balances=new Map([[IDS[2],5]]);
 const {lobby}=lobbyWith(balances);
 const [lead,a,poor]=IDS;
 const {code}=lobby.partyCreate(lead);lobby.partyJoin(a,code);lobby.partyJoin(poor,code);
 // the leader is told the largest entry everyone can pay alone; members are not
 assert.equal(lobby.view(lead).party.eachUpTo,5);assert.equal(lobby.view(a).party.eachUpTo,null);
 // each pays: the poor member stops it, and the leader is told they can cover the party
 assert.throws(()=>lobby.create(lead,FIVE),/Nobody sat down\. p3: not enough balance for the 10 SD entry\. You can pay for the whole party instead\./);
 const t=lobby.create(lead,{...FIVE,pay:'leader'});
 assert.deepEqual(t.teams[0].map(s=>s.id),[lead,a,poor]);
 assert.equal(balances.get(lead),970,'3 entries from the leader');
 assert.equal(balances.get(a)??1000,1000);assert.equal(balances.get(poor),5);
 // a member the leader paid for leaves: that entry goes back to the leader
 lobby.leave(poor);assert.equal(balances.get(lead),980);assert.equal(balances.get(poor),5);
 // the leader leaves: the seat they still paid for goes too, and the rest of the money comes back
 lobby.leave(lead);
 assert.equal(balances.get(lead),1000);assert.equal(lobby.tableOf(a),null);
 assert.equal(lobby.view(lead).tables.length,0,'an empty table is gone');
 // the leader cannot cover more than their balance
 balances.set(lead,25);
 assert.throws(()=>lobby.create(lead,{...FIVE,pay:'leader'}),/Nobody sat down\. You: not enough balance to pay 3 entries \(30 SD\)\.$/);
});

test('seats the leader paid for: winnings and refunds go to the leader',async()=>{
 const {lobby,balances}=lobbyWith();
 const [lead,a,b,...rest]=IDS;
 const {code}=lobby.partyCreate(lead);lobby.partyJoin(a,code);lobby.partyJoin(b,code);
 const t=lobby.create(lead,{...FIVE,pay:'leader'});
 lobby.join(rest[0],t.id,0);lobby.join(rest[1],t.id,0);
 for(const u of rest.slice(2))lobby.join(u,t.id,1);
 for(const u of IDS)lobby.ready(u);
 await new Promise(r=>setTimeout(r,10));
 lobby.mockResult(lead,0);
 // pot 100, 20 a winner: the leader gets their own share and the two they paid for
 assert.equal(t.phase,'complete');
 assert.equal(balances.get(lead),1000-30+60);assert.equal(balances.get(a)??1000,1000);assert.equal(balances.get(b)??1000,1000);
 assert.equal(balances.get(rest[0]),1010);
 // a canceled match: the leader gets all three entries back
 for(const u of IDS)lobby.dismiss(u);
 const t2=lobby.create(lead,{...FIVE,pay:'leader'});
 lobby.join(rest[0],t2.id,0);lobby.join(rest[1],t2.id,0);
 for(const u of rest.slice(2))lobby.join(u,t2.id,1);
 for(const u of IDS)lobby.ready(u);
 assert.equal(balances.get(lead),1030-30);
 lobby.cancel(lead);
 assert.equal(t2.phase,'error');assert.equal(balances.get(lead),1030);assert.equal(balances.get(a)??1000,1000);
});

test('ready check: a late member the leader paid for is removed and the leader gets that entry back',async()=>{
 let clock=1e6;const balances=new Map();
 const profiles=new Map(IDS.map((id,i)=>[id,{name:'p'+(i+1),avatar:null}]));
 const lobby=makeLobby({provider,balances,profiles,log:quiet,prewarm:false,now:()=>clock,readySeconds:60});
 const [lead,a,b,...rest]=IDS;
 const {code}=lobby.partyCreate(lead);lobby.partyJoin(a,code);lobby.partyJoin(b,code);
 const t=lobby.create(lead,{...FIVE,pay:'leader'});
 lobby.join(rest[0],t.id,0);lobby.join(rest[1],t.id,0);
 for(const u of rest.slice(2))lobby.join(u,t.id,1);
 for(const u of IDS)if(u!==b)lobby.ready(u);
 clock+=61e3;await lobby.tick();
 assert.equal(lobby.tableOf(b),null);assert.equal(t.teams[0].length,4);
 assert.equal(balances.get(lead),980);assert.equal(balances.get(b)??1000,1000);
});
