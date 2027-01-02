// The wheel, the smurf checks, the ready check and the back office.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {build} from './server.mjs';
import {DEFAULT_WHEEL,parseWheel,wheelMath,spin,newSeed,seedHash} from './wheel.mjs';
import {assess,levelAverages,parseRisk,DEFAULT_RISK} from './risk.mjs';
import {readProfile} from './leetify.mjs';
import {makeLobby} from './tables.mjs';
import {codeAt,counterAt,verify,parseSecret,base32Encode,base32Decode,newSecret} from './totp.mjs';

const quiet={error(){},log(){}};
const IDS=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));

test('the default wheel: 3x on 85% of spins, 85.85% of entries paid back, 14.15% to the house',()=>{
 const m=wheelMath(DEFAULT_WHEEL);
 assert.equal(DEFAULT_WHEEL.segments.find(s=>s.times===3).weight,8500);
 assert.ok(Math.abs(m.ev-3.434)<1e-9);assert.ok(Math.abs(m.rtp-0.8585)<1e-9);assert.ok(Math.abs(m.edge-0.1415)<1e-9);
 assert.equal(m.top,50);
 assert.deepEqual(DEFAULT_WHEEL.segments.map(s=>s.times),[3,4,5,10,50]);
 // 20,000 spins land close to the configured chances
 const seed=newSeed(),seen=new Map();
 for(let i=0;i<20000;i++){const r=spin(DEFAULT_WHEEL,seed,'m'+i);seen.set(r.times,(seen.get(r.times)||0)+1);}
 assert.ok(Math.abs(seen.get(3)/20000-0.85)<0.015,'3x near 85%');
 assert.throws(()=>parseWheel({segments:[{times:3,weight:9000}]}),/100%/);
 assert.throws(()=>parseWheel({segments:[{times:3,weight:5000},{times:3,weight:5000}]}),/once/);
 assert.deepEqual(parseWheel({segments:[{times:10,weight:1000},{times:3,weight:9000}]}).segments.map(s=>s.times),[3,10]);
});

test('a spin can be checked by anyone once the seed is shown',()=>{
 const seed=newSeed(),r=spin(DEFAULT_WHEEL,seed,'table-1');
 assert.equal(seedHash(seed).length,64);
 const roll=createHmac('sha256',seed).update('table-1').digest().readUIntBE(0,6)%10000;
 assert.equal(r.roll,roll);
 assert.deepEqual(spin(DEFAULT_WHEEL,seed,'table-1'),r,'same seed and match: same result');
});

test('smurf rules: stats far above the level average warn, few matches tag, flagged winners are banned',()=>{
 const avg=levelAverages([]);
 const strong={status:'ok',level:2,stats:{matches:300,winRate:68,kd:1.55,hs:58,adr:98}};
 const normal={status:'ok',level:5,stats:{matches:600,winRate:50,kd:1.02,hs:46,adr:76}};
 const fresh={status:'ok',level:3,stats:{matches:12,winRate:80,kd:1.9,hs:60,adr:110}};
 const site=(played,wins)=>({played,wins});
 let r=assess({faceit:strong,leetify:{status:'ok',matches:900},site:site(0,0),avg});
 assert.ok(r.warning.some(x=>x.startsWith('K/D 1.55')));assert.equal(r.tag,null);assert.equal(r.ban,null);
 r=assess({faceit:normal,leetify:null,site:site(30,25),avg});
 assert.equal(r.warning,null);assert.equal(r.tag,null);assert.equal(r.ban,null,'winning alone is not smurfing');
 r=assess({faceit:fresh,leetify:{status:'ok',matches:20},site:site(4,4),avg});
 assert.equal(r.warning,null,'12 matches are too few to judge stats');assert.equal(r.tag,'new');assert.equal(r.ban,null,'too few matches here yet');
 r=assess({faceit:fresh,leetify:{status:'ok',matches:20},site:site(12,10),avg});
 assert.match(r.ban,/won 10 of 12/);
 assert.equal(assess({faceit:fresh,leetify:{status:'ok',matches:20},site:site(12,10),avg,reviewed:true}).ban,null,'reviewed by the operator');
 assert.equal(assess({faceit:fresh,leetify:{status:'ok',matches:20},site:site(12,10),avg,config:{...DEFAULT_RISK,autoBan:false}}).ban,null);
 assert.equal(assess({faceit:fresh,leetify:{status:'ok',matches:4000},site:site(0,0),avg}).tag,null,'an old account elsewhere is not new');
 // measured averages replace the baseline once a level has enough checked players
 const m=levelAverages([{level:2,n:40,kd:1.2,winRate:51,hs:45,adr:77}],10);
 assert.equal(m[2].kd,1.2);assert.equal(m[2].measured,true);assert.equal(m[3].measured,false);
 assert.throws(()=>parseRisk({banWinRate:20}),/banWinRate/);
});

test('Leetify profile: match count, win rate as a percentage, private profiles',()=>{
 assert.deepEqual(readProfile({privacy_mode:'public',total_matches:812,winrate:0.534,first_match_date:'2023-01-02T00:00:00Z',ranks:{premier:14500,faceit:6},rating:{aim:71.2}}),
  {status:'ok',matches:812,winRate:53.4,firstMatch:Date.parse('2023-01-02T00:00:00Z'),premier:14500,faceitLevel:6,aim:71.2});
 assert.deepEqual(readProfile({privacy_mode:'private'}),{status:'private'});
});

test('ready check: a full table gives players a time limit, then removes whoever is not ready and refunds them',async()=>{
 let clock=1e6;const balances=new Map();
 const provider={slotCount:1,async start(){return {providerId:'1',address:'192.0.2.1:27015',ready:true}},async poll(){return {ready:true,address:'192.0.2.1:27015',status:'ready'}},async stop(){}};
 const lobby=makeLobby({provider,balances,profiles:new Map(),log:quiet,now:()=>clock,readySeconds:60,openExpireMin:30,prewarm:false});
 const t=lobby.create(IDS[0],{kind:'classic',format:'1v1',stake:10});
 lobby.join(IDS[1],t.id);lobby.ready(IDS[0]);
 assert.equal(lobby.view(IDS[0]).table.readyLeft,60);
 clock+=61e3;await lobby.tick();
 const v=lobby.view(IDS[0]).table;
 assert.equal(v.taken,1);assert.match(v.notice,/1 player was removed/);
 assert.equal(balances.get(IDS[1]),1000,'entry back');assert.equal(lobby.tableOf(IDS[1]),null);
 // a table nobody joins closes after the open limit, entry back
 clock+=31*60e3;await lobby.tick();
 assert.equal(lobby.tableOf(IDS[0]),null);assert.equal(balances.get(IDS[0]),1000);
});

async function site(t,env={}){
 const app=build({LOCAL_TEST_LOGIN:'yes',...env});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
 t.after(()=>app.server.close());
 const post=(p,cookie,payload)=>fetch(base+p,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const get=async(p,cookie)=>{const r=await fetch(base+p,{headers:{cookie:cookie??''}});return {status:r.status,body:await r.json().catch(()=>null)};};
 const users=[];for(const id of IDS)users.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 await new Promise(r=>setTimeout(r,30));
 return {app,post,get,users};
}

test('players see their FACEIT level and stats; the smurf test login is warned and tagged',async t=>{
 const {get,users}=await site(t);
 const me=(await get('/api/state',users[0])).body.me;
 assert.equal(me.faceit.level,7);assert.equal(me.faceit.stats.matches,812);assert.equal(me.warning,null);assert.equal(me.tag,null);
 const smurf=(await get('/api/state',users[5])).body.me;
 assert.equal(smurf.faceit.level,1);assert.ok(smurf.warning.length>=1);assert.equal(smurf.tag,'new');assert.equal(smurf.banned,null);
});

test('back office: host only; ban stops a player from playing and unban lets them back',async t=>{
 const {get,post,users}=await site(t);const [host,b]=users;
 assert.equal((await get('/api/admin/overview',b)).status,404,'others are told it does not exist');
 const ov=(await get('/api/admin/overview',host)).body;
 assert.equal(ov.days.length,30);assert.ok(ov.days.at(-1).at<=Date.now()&&ov.days.at(-1).at>Date.now()-864e5,'the last bar is today');
 assert.ok(Math.abs(ov.wheel.rtp-0.8585)<1e-9);assert.equal(ov.flags.tagged,1);assert.equal(ov.sources.faceit,'fixture');
 const flagged=(await get('/api/admin/players?filter=flagged',host)).body.players;
 assert.deepEqual(flagged.map(p=>p.user),[IDS[5]]);
 assert.equal((await post('/api/admin/ban',b,{user:IDS[2],reason:'x'})).status,404);
 assert.equal((await post('/api/admin/ban',host,{user:IDS[2],reason:'Account sharing'})).status,200);
 const r=await post('/api/tables',users[2],{kind:'classic',format:'1v1',stake:10});
 assert.equal(r.status,403);assert.match((await r.json()).error,/banned/);
 assert.equal((await get('/api/state',users[2])).body.me.banned,'Account sharing');
 assert.equal((await post('/api/admin/unban',host,{user:IDS[2]})).status,200);
 assert.equal((await post('/api/tables',users[2],{kind:'classic',format:'1v1',stake:10})).status,200);
 const detail=(await get('/api/admin/player?id='+IDS[2],host)).body;
 assert.equal(detail.check.reviewed,true,'a lifted ban turns auto-ban off for the player');
 assert.ok(detail.log.some(x=>x.action==='ban')&&detail.log.some(x=>x.action==='unban'));
 // the operator can change the wheel; bad odds are refused
 assert.equal((await post('/api/admin/wheel',host,{segments:[{times:3,weight:9000},{times:5,weight:500}]})).status,400);
 assert.equal((await post('/api/admin/wheel',host,{segments:[{times:3,weight:9000},{times:5,weight:1000}]})).status,200);
 assert.equal((await get('/api/state',b)).body.wheel.top,5);
 // the 1v1 and 5v5 commission: 10% until changed, whole percents 0 to 30, logged, sent to players
 assert.equal((await get('/api/state',b)).body.commission,10);
 assert.equal((await get('/api/admin/overview',host)).body.commission,10);
 for(const bad of [-1,31,7.5,'x'])assert.equal((await post('/api/admin/commission',host,{percent:bad})).status,400);
 assert.equal((await post('/api/admin/commission',b,{percent:5})).status,404);
 assert.equal((await post('/api/admin/commission',host,{percent:5})).status,200);
 assert.equal((await get('/api/state',b)).body.commission,5);
 assert.ok((await get('/api/admin/log',host)).body.log.some(x=>x.action==='commission'));
 // and close any match
 const open=(await get('/api/state',users[2])).body.table;
 assert.equal((await post('/api/admin/cancel-table',host,{tableId:open.id})).status,200);
 assert.equal((await get('/api/state',users[2])).body.table,null);
});

test('auto-ban: a flagged account that wins here past the limits is banned and told why',async t=>{
 const {get,post,users}=await site(t);const host=users[0],smurf=users[5],other=users[1];
 assert.equal((await post('/api/admin/risk',host,{config:{banMatches:1,banWinRate:60}})).status,200);
 const made=await post('/api/tables',smurf,{kind:'classic',format:'1v1',stake:10});assert.equal(made.status,200);
 const tableId=(await get('/api/state',smurf)).body.table.id;
 assert.equal((await post('/api/join',other,{tableId})).status,200);
 await post('/api/ready',smurf);await post('/api/ready',other);await new Promise(r=>setTimeout(r,60));
 const s=(await get('/api/state',smurf)).body.table;assert.equal(s.current.state,'live');
 const side=s.current.teams.findIndex(x=>x.some(p=>p.me));
 assert.equal((await post('/api/mock-result',smurf,{team:side})).status,200);
 await new Promise(r=>setTimeout(r,60));
 const me=(await get('/api/state',smurf)).body.me;
 assert.match(me.banned,/Smurfing: stats above FACEIT level, won 1 of 1 matches here/);
 await post('/api/dismiss',smurf);
 assert.equal((await post('/api/tables',smurf,{kind:'classic',format:'1v1',stake:10})).status,403);
 const log=(await get('/api/admin/log',host)).body.log;
 assert.ok(log.some(x=>x.action==='auto-ban'&&x.actor==='auto'&&x.target==='76561198000000106'));
 assert.ok(log.some(x=>x.action==='flag'&&x.target==='76561198000000106'),'the first flag is logged too');
 // the other player, who is not flagged, is left alone
 assert.equal((await get('/api/state',other)).body.me.banned,null);
});

test('authenticator codes match RFC 6238 and each code works once',()=>{
 const key=Buffer.from('12345678901234567890');
 assert.equal(codeAt(key,counterAt(59e3)),'287082');assert.equal(codeAt(key,counterAt(1111111109e3)),'081804');
 assert.equal(verify(key,'287082',{now:59e3}),1);assert.equal(verify(key,'287 082',{now:89e3}),1,'one step late still counts');
 assert.equal(verify(key,'287082',{now:59e3,after:1}),null,'already used');assert.equal(verify(key,'287082',{now:200e3}),null,'expired');
 assert.equal(verify(key,'12345',{now:59e3}),null);
 assert.deepEqual(base32Decode(base32Encode(key)),key);assert.equal(base32Decode(newSecret()).length,20);
 assert.throws(()=>parseSecret('ABC'),/ADMIN_TOTP_SECRET/);assert.throws(()=>parseSecret('not base32!'),/ADMIN_TOTP_SECRET/);
});

test('back office: others get 404, the host unlocks with a code, codes cannot be reused, wrong codes lock it',async t=>{
 const secret=newSecret(),key=parseSecret(secret);
 const {app,get,post,users}=await site(t,{ADMIN_TOTP_SECRET:secret});const [host,b]=users;
 const base='http://127.0.0.1:'+app.server.address().port,page=(p,cookie)=>fetch(base+p,{headers:{cookie:cookie??''}});
 for(const p of ['/admin','/admin.js','/admin.css','/api/admin/overview']){
  for(const who of [undefined,b]){const r=await page(p,who);assert.equal(r.status,404,p);assert.deepEqual(await r.json(),{error:'not found'},'the same answer as a missing page');}
 }
 assert.equal((await post('/api/admin/unlock',b,{code:'123456'})).status,404);
 const shell=await page('/admin',host);assert.equal(shell.status,200);assert.equal(shell.headers.get('x-robots-tag'),'noindex, nofollow');
 assert.equal((await get('/api/admin/overview',host)).status,401,'locked until the code');
 assert.equal((await post('/api/admin/ban',host,{user:IDS[2]})).status,401);
 const code=step=>codeAt(key,counterAt(Date.now())+step);
 let r=await post('/api/admin/unlock',host,{code:'000000'===code(0)?'111111':'000000'});assert.equal(r.status,401);assert.match((await r.json()).error,/Wrong/);
 r=await post('/api/admin/unlock',host,{code:code(0)});assert.equal(r.status,200);assert.equal((await r.json()).minutes,30);
 const ov=(await get('/api/admin/overview',host)).body;assert.equal(ov.codeRequired,true);
 await post('/api/admin/lock',host);assert.equal((await get('/api/admin/overview',host)).status,401,'locked again');
 r=await post('/api/admin/unlock',host,{code:code(0)});assert.equal(r.status,401);assert.match((await r.json()).error,/already used/);
 assert.equal((await post('/api/admin/unlock',host,{code:code(1)})).status,200,'the next code works');
 const log=(await get('/api/admin/log',host)).body.log.map(x=>x.action);
 assert.ok(log.includes('unlock')&&log.includes('code-failed'));
 // five wrong codes in a row: locked for 15 minutes, even for the right code
 await post('/api/admin/lock',host);
 for(let i=0;i<5;i++)assert.equal((await post('/api/admin/unlock',host,{code:'999999'===code(0)?'888888':'999999'})).status,401);
 r=await post('/api/admin/unlock',host,{code:codeAt(key,counterAt(Date.now())+1)});assert.equal(r.status,429,'after 5 wrong codes even a right one waits');
 assert.match((await r.json()).error,/Too many wrong codes/);
 assert.ok((await get('/api/admin/log',host)).status===401);
});

test('the terms are one click away and stay marked as a draft until the site matches them',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const get=async p=>{const r=await fetch('http://127.0.0.1:'+app.server.address().port+p);return {status:r.status,type:r.headers.get('content-type'),text:await r.text()};};
 const terms=await get('/terms'),css=await get('/terms.css'),home=await get('/');
 assert.equal(terms.status,200);assert.match(terms.type,/^text\/html/);assert.equal(css.status,200);
 assert.match(home.text,/<footer>[\s\S]*href="\/terms"/);
 for(const [,to] of terms.text.matchAll(/href="#([\w-]+)"/g))assert.ok(terms.text.includes('id="'+to+'"'),'#'+to);
 assert.equal(terms.text.includes('terms-draft'),/\[[^\]]+\]/.test(terms.text)||/wheelLegend|packsHome/.test(home.text));
 assert.doesNotMatch(terms.text,/\sstyle=|\sonclick=|<script>/);
});

test('paused before an update: nobody starts or joins a match, and it is kept for after the restart',async t=>{
 const {app,get,post,users}=await site(t);const [host,b,c]=users,table={kind:'classic',format:'1v1',stake:10};
 assert.equal((await post('/api/tables',b,table)).status,200);
 const id=(await get('/api/state',b)).body.table.id;
 assert.equal((await post('/api/admin/pause',b,{on:true})).status,404);
 assert.equal((await post('/api/admin/pause',host,{on:true})).status,200);
 assert.equal((await get('/api/admin/overview',host)).body.paused,true);assert.equal(app.store.meta('tables_paused'),'yes');
 for(const [path,body] of [['/api/tables',table],['/api/play',table],['/api/challenge',{stake:10}],['/api/join',{tableId:id}]]){
  const r=await post(path,c,body);assert.equal(r.status,503,path);assert.match((await r.json()).error,/paused/);
 }
 assert.equal((await post('/api/leave',b,{})).status,200,'leaving still works');
 assert.equal((await post('/api/admin/pause',host,{on:false})).status,200);
 assert.equal((await post('/api/tables',c,table)).status,200);
});
