import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
const IDS=Array.from({length:4},(_,i)=>'7656119800000010'+(i+1));
const start=async app=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r)); return 'http://127.0.0.1:'+app.server.address().port};
test('real Steam route redirects only to Steam, validates signed approved ID, replay denied',async t=>{
 const app=build({APP_ORIGIN:'https://example.test',STEAM_ALLOWLIST:IDS.join(','),ADMIN_STEAMID:IDS[0],LOCAL_TEST_LOGIN:'yes'},{fetcher:async(url,opt)=>{
  if(url==='https://steamcommunity.com/profiles/'+IDS[0]+'/?xml=1')return new Response('<profile><steamID><![CDATA[Zura <b>]]></steamID><avatarMedium><![CDATA[https://avatars.akamai.steamstatic.com/abc_medium.jpg]]></avatarMedium></profile>');
  assert.equal(url,'https://steamcommunity.com/openid/login');assert.equal(opt.body.get('openid.mode'),'check_authentication');return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
 }}),base=await start(app);t.after(()=>app.server.close());
 const sign=await fetch(base+'/auth/steam',{redirect:'manual'});const dest=new URL(sign.headers.get('location'));
 assert.equal(dest.origin,'https://steamcommunity.com');
 const cookie=sign.headers.getSetCookie()[0].split(';')[0],ret=new URL(dest.searchParams.get('openid.return_to'));
 const claimed='https://steamcommunity.com/openid/id/'+IDS[0];
 const fields={ns:'http://specs.openid.net/auth/2.0',mode:'id_res',op_endpoint:'https://steamcommunity.com/openid/login',claimed_id:claimed,identity:claimed,return_to:ret.href,response_nonce:new Date().toISOString().slice(0,19)+'Znonce1',assoc_handle:'test',signed:'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',sig:'fixture'};
 for(const [k,v]of Object.entries(fields))ret.searchParams.set('openid.'+k,v);
 const cb=base+ret.pathname+ret.search;
 const missing=await fetch(cb,{redirect:'manual'});assert.equal(missing.headers.get('location'),'/?login=failed');
 const ok=await fetch(cb,{redirect:'manual',headers:{cookie}});assert.equal(ok.headers.get('location'),'/');
 assert.ok(ok.headers.getSetCookie()[0].includes('Secure'));
 const session=ok.headers.getSetCookie()[0].split(';')[0];await new Promise(r=>setTimeout(r,20));
 const me=(await (await fetch(base+'/api/state',{headers:{cookie:session}})).json()).me;
 assert.equal(me.name,'Zura <b>');assert.equal(me.avatar,'https://avatars.akamai.steamstatic.com/abc_medium.jpg');assert.equal((await fetch(cb,{redirect:'manual',headers:{cookie}})).headers.get('location'),'/?login=failed');
 let forbidden=await fetch(base+'/api/test-login',{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json'},body:JSON.stringify({id:IDS[0]})});
 assert.equal(forbidden.status,401);
});
test('MatchZy config and webhook routes authenticate before returning any match config',async t=>{
 const provider={
  getConfig({providerId,authorization}){
   return providerId==='123'&&authorization==='Bearer fixture-config'?{id:123}:null;
  },
  acceptEvent({authorization,body}){
   return {accepted:authorization==='Bearer fixture-event'&&body.event==='series_start',providerId:'123'};
  },
 };
 const app=build({APP_ORIGIN:'https://example.test',PROVIDER_MODE:'matchzy',STEAM_ALLOWLIST:IDS.join(','),ADMIN_STEAMID:IDS[0]},{provider}),base=await start(app);
 t.after(()=>app.server.close());
 const route=base+'/api/matchzy/config/123.json';
 const no=await fetch(route);assert.equal(no.status,404);
 const ok=await fetch(route,{headers:{Authorization:'Bearer fixture-config'}});assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');assert.deepEqual(await ok.json(),{id:123});
 const send=authorization=>fetch(base+'/api/matchzy/webhook',{method:'POST',headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify({event:'series_start'})});
 assert.equal((await send('Bearer fixture-config')).status,401);assert.equal((await send('Bearer fixture-event')).status,200);
});
test('without STEAM_ALLOWLIST any Steam account signs in; only ADMIN_STEAMID is host, and the live site needs it',async t=>{
 const anyId='76561198123456789';
 assert.throws(()=>build({APP_ORIGIN:'https://example.test'}),/ADMIN_STEAMID is required/,'a live site never picks its host by itself');
 const app=build({APP_ORIGIN:'https://example.test',ADMIN_STEAMID:'76561198000000999'},{fetcher:async url=>url.startsWith('https://steamcommunity.com/profiles/')?new Response('',{status:404}):new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n')}),base=await start(app);
 t.after(()=>app.server.close());
 const sign=await fetch(base+'/auth/steam',{redirect:'manual'}),dest=new URL(sign.headers.get('location'));
 const cookie=sign.headers.getSetCookie()[0].split(';')[0],ret=new URL(dest.searchParams.get('openid.return_to'));
 const claimed='https://steamcommunity.com/openid/id/'+anyId;
 const fields={ns:'http://specs.openid.net/auth/2.0',mode:'id_res',op_endpoint:'https://steamcommunity.com/openid/login',claimed_id:claimed,identity:claimed,return_to:ret.href,response_nonce:new Date().toISOString().slice(0,19)+'Zopen1',assoc_handle:'test',signed:'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',sig:'fixture'};
 for(const [k,v]of Object.entries(fields))ret.searchParams.set('openid.'+k,v);
 const ok=await fetch(base+ret.pathname+ret.search,{redirect:'manual',headers:{cookie}});assert.equal(ok.headers.get('location'),'/');
 const session=ok.headers.getSetCookie()[0].split(';')[0];
 const st=await (await fetch(base+'/api/state',{headers:{cookie:session}})).json();
 assert.equal(st.me.id,anyId);assert.equal(st.me.host,false,'signing in first does not make you host');
 assert.equal((await fetch(base+'/admin',{headers:{cookie:session}})).status,404);
 assert.throws(()=>build({APP_ORIGIN:'https://example.test',STEAM_ALLOWLIST:'not-an-id'}));
});

const IDS10=Array.from({length:10},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
async function lobbyApp(t,env={},opts={}){
 const app=build({LOCAL_TEST_LOGIN:'yes',...env},opts),base=await start(app);
 t.after(()=>app.server.close());
 const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const state=async cookie=>(await fetch(base+'/api/state',{headers:{cookie:cookie??''}})).json();
 const users=[];for(const id of IDS10)users.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 return {app,base,post,state,users};
}
const tick=()=>new Promise(r=>setTimeout(r,40));

test('classic 1v1: create a table with any stake, a second player joins, both ready, winner takes the pot once',async t=>{
 const {post,state,users:[a,b,c]}=await lobbyApp(t);
 assert.equal((await post('/api/tables',a,{kind:'classic',format:'1v1',stake:0})).status,400);
 assert.equal((await post('/api/tables',a,{kind:'spin',format:'5v5',stake:10})).status,400);
 assert.equal((await post('/api/tables',a,{kind:'classic',format:'1v1',stake:37})).status,200);
 assert.equal((await post('/api/tables',a,{kind:'classic',format:'1v1',stake:5})).status,409);
 let anon=await state();assert.equal(anon.tables.length,1);assert.equal(anon.tables[0].teams,null);assert.equal(anon.tables[0].taken,1);
 const tableId=(await state(b)).tables[0].id;
 assert.equal((await state(a)).me.balance,1000-37);
 assert.equal((await post('/api/join',b,{tableId})).status,200);
 assert.equal((await post('/api/join',c,{tableId})).status,409);
 assert.equal((await post('/api/leave',b)).status,200);assert.equal((await state(b)).me.balance,1000);
 await post('/api/join',b,{tableId});
 for(const u of [a,b])assert.equal((await post('/api/ready',u)).status,200);
 await tick();
 const sa=await state(a);assert.equal(sa.table.phase,'playing');assert.equal(sa.table.current.address,'192.0.2.11:27015');assert.equal(sa.table.prize,67,'the 74 pot less the 10% commission, rounded down: 7');
 assert.equal(sa.tables.length,0);
 assert.equal((await post('/api/mock-result',a,{team:1})).status,200);
 assert.equal((await post('/api/mock-result',a,{team:0})).status,409);
 const done=await state(b);assert.equal(done.table.phase,'complete');assert.equal(done.table.result.won,true);assert.equal(done.me.balance,1000-37+67);
 assert.equal((await state(a)).me.balance,1000-37);
 assert.equal((await post('/api/dismiss',a)).status,200);assert.equal((await state(a)).table,null);
 assert.equal((await post('/api/dismiss',b)).status,200);
});

test('spin 2v2: four seats, the wheel fixes the prize when all are ready, the winning side splits it',async t=>{
 const {post,state,users}=await lobbyApp(t);const [a,b,c,d]=users;
 await post('/api/tables',a,{kind:'spin',format:'2v2',stake:10});
 const tb=(await state(b)).tables[0];assert.equal(tb.label,'Spin Counter 2v2');assert.equal(tb.top,100);assert.equal(tb.total,4);
 await post('/api/join',b,{tableId:tb.id,team:0});await post('/api/join',c,{tableId:tb.id});await post('/api/join',d,{tableId:tb.id});
 const teams=(await state(a)).table.teams;assert.equal(teams[0].length,2);assert.equal(teams[1].length,2);
 for(const u of [a,b,c])await post('/api/ready',u);
 assert.equal((await state(a)).table.phase,'open');
 await post('/api/ready',d);await tick();
 const s=await state(a);assert.equal(s.table.phase,'playing');
 const w=s.table.wheel;assert.ok(w.result,'spun once everyone was ready');assert.equal(s.table.prize,10*w.result.times);
 assert.equal(w.segments[w.result.index].times,w.result.times);
 await post('/api/mock-result',c,{team:0});
 for(const [u,won] of [[a,true],[b,true],[c,false],[d,false]])assert.equal((await state(u)).me.balance,won?990+s.table.prize/2:990);
});

test('one server: a second ready table waits in the queue and starts when the first match ends; a failed start explains why',async t=>{
 const starts=[];let failNext=null;
 const provider={slotCount:1,
  async warm(){return {warm:true}},
  async start({slot,teams,format}){if(failNext){const e=failNext;failNext=null;throw e;}starts.push({slot,teams,format});return {providerId:String(100000000000+starts.length),address:'192.0.2.50:27015',ready:true}},
  async poll(){return {ready:true,address:'192.0.2.50:27015',status:'ready'}},
  async stop(){return {stopped:true}}};
 const {post,state,users}=await lobbyApp(t,{},{provider});const [a,b,c,d,e,f]=users;
 await post('/api/tables',a,{kind:'classic',format:'1v1awp',stake:10});await post('/api/join',b,{tableId:(await state(b)).tables[0].id});
 await post('/api/tables',c,{kind:'classic',format:'1v1',stake:20});await post('/api/join',d,{tableId:(await state(d)).tables[0].id});
 for(const u of [a,b])await post('/api/ready',u);await tick();
 for(const u of [c,d])await post('/api/ready',u);await tick();
 assert.equal((await state(a)).table.phase,'playing');assert.equal(starts[0].format,'1v1awp');
 let q=await state(c);assert.equal(q.table.phase,'waiting');assert.equal(q.table.current.queuePos,1);assert.equal(q.servers.busy,1);
 assert.equal((await post('/api/cancel',b)).status,403);
 await post('/api/mock-result',a,{team:0});await tick();await tick();
 assert.equal((await state(c)).table.phase,'playing');assert.equal(starts.length,2);
 failNext=Object.assign(new Error('DatHost action failed (HTTP 401).'),{httpStatus:401});
 await post('/api/mock-result',c,{team:0});await tick();
 await post('/api/tables',e,{kind:'classic',format:'1v1',stake:10});await post('/api/join',f,{tableId:(await state(f)).tables[0].id});
 for(const u of [e,f])await post('/api/ready',u);await tick();await tick();
 const err=await state(e);assert.equal(err.table.phase,'error');assert.match(err.table.error,/email or password/);assert.equal(err.me.balance,1000);
});

test('5v5 classic table takes ten players and the creator can cancel a running match for a full refund',async t=>{
 const {post,state,users}=await lobbyApp(t);
 await post('/api/tables',users[0],{kind:'classic',format:'5v5',stake:5});
 const id=(await state(users[1])).tables[0].id;
 for(const u of users.slice(1))assert.equal((await post('/api/join',u,{tableId:id})).status,200);
 const s=await state(users[0]);assert.equal(s.table.taken,10);assert.equal(s.table.teams[0].length,5);
 for(const u of users)await post('/api/ready',u);await tick();
 assert.equal((await state(users[3])).table.phase,'playing');
 assert.equal((await post('/api/cancel',users[0])).status,200);
 for(const u of users)assert.equal((await state(u)).me.balance,1000);
});

test('5v5 picks its map from the list or a pasted workshop link; SpinCounter and 1v1 always play on their own map',async t=>{
 const starts=[];
 const provider={slotCount:3,async warm(){return {warm:true}},async start(x){starts.push(x);return {providerId:String(1000000000+starts.length),address:'192.0.2.60:27015',ready:true}},async poll(){return {ready:true,address:'192.0.2.60:27015',status:'ready'}},async stop(){return {stopped:true}}};
 const {post,state,users}=await lobbyApp(t,{},{provider});const [a,b,c,d,e]=users;
 const s=await state(a);assert.ok(s.maps['5v5'].some(m=>m.name==='Mirage'));assert.ok(!s.maps['1v1'].some(m=>m.name==='Mirage'));
 // 5v5: only maps listed for 5v5, or a readable workshop link
 assert.equal((await post('/api/tables',d,{kind:'classic',format:'5v5',stake:5,map:'aim_map'})).status,400);
 assert.equal((await post('/api/tables',d,{kind:'classic',format:'5v5',stake:5,customMap:'not a link'})).status,400);
 assert.equal((await post('/api/tables',d,{kind:'classic',format:'5v5',stake:5,customMap:'https://steamcommunity.com/sharedfiles/filedetails/?id=3070284539'})).status,200);
 // 1v1 and SpinCounter: a map or a link sent in is ignored, the default map is used
 assert.equal((await post('/api/tables',a,{kind:'classic',format:'1v1',stake:5,map:'Mirage',customMap:'3070284539'})).status,200);
 assert.equal((await post('/api/tables',c,{kind:'spin',format:'1v1',stake:5,map:'Inferno'})).status,200);
 let list=(await state(e)).tables;assert.deepEqual(list.map(x=>x.map).sort(),['Two arenas','Workshop 3070284539','aim_map']);
 await post('/api/join',b,{tableId:list.find(x=>x.kind==='classic'&&x.format==='1v1').id});
 for(const u of [a,b])await post('/api/ready',u);await tick();
 assert.equal(starts[0].map,'3847693853');
 const off=await lobbyApp(t,{MAPS_ALLOW_CUSTOM:'no'});
 assert.equal((await off.post('/api/tables',off.users[0],{kind:'classic',format:'5v5',stake:5,customMap:'3070284539'})).status,400);
 assert.equal((await off.post('/api/tables',off.users[0],{kind:'classic',format:'1v1',stake:5})).status,200);
 assert.equal((await off.state(off.users[0])).table.map,'aim_map');
});

test('Spin Counter 1v1 is a 4-player bracket: two semifinals queue for servers, winners meet in the final, the winner takes the prize',async t=>{
 const starts=[];
 const provider={slotCount:1,async warm(){return {warm:true}},
  async start(x){starts.push(x);return {providerId:String(1000000000+starts.length),address:'192.0.2.70:27015',ready:true}},
  async poll(){return {ready:true,address:'192.0.2.70:27015',status:'ready'}},async stop(){return {stopped:true}}};
 const {post,state,users}=await lobbyApp(t,{},{provider});const [a,b,c,d]=users;
 await post('/api/tables',a,{kind:'spin',format:'1v1',stake:10});
 const tb=(await state(b)).tables[0];assert.equal(tb.bracket,true);assert.equal(tb.total,4);assert.equal(tb.top,100);
 for(const u of [b,c,d])assert.equal((await post('/api/join',u,{tableId:tb.id})).status,200);
 for(const u of [a,b,c,d])await post('/api/ready',u);await tick();
 let s=await state(a);assert.equal(s.table.phase,'playing');assert.deepEqual(s.table.matches.map(m=>m.state),['live','queued']);
 assert.equal(starts.length,1);assert.equal(starts[0].kind,'spin');assert.equal(starts[0].teams.length,2);assert.equal(starts[0].teams[0].length,1);
 // the player in semifinal B sees it queued behind semifinal A
 const others=[a,b,c,d];
 const sv=await Promise.all(others.map(state));
 const waiting=sv.find(x=>x.table.current.label==='Semifinal B');assert.equal(waiting.table.current.queuePos,1);assert.equal(waiting.table.current.address,null);
 const playingA=sv.find(x=>x.table.current.label==='Semifinal A');assert.equal(playingA.table.current.address,'192.0.2.70:27015');
 // semifinal A: the first listed player wins
 const cookieA=others[sv.indexOf(playingA)];
 assert.equal((await post('/api/mock-result',cookieA,{team:0})).status,200);await tick();await tick();
 s=await state(a);assert.deepEqual(s.table.matches.map(m=>m.state),['done','live']);assert.equal(starts.length,2);
 const sB=await Promise.all(others.map(state));
 const iB=sB.findIndex(x=>x.table.current?.label==='Semifinal B'&&x.table.current.state==='live');assert.ok(iB>=0);
 assert.equal((await post('/api/mock-result',others[iB],{team:1})).status,200);await tick();await tick();
 s=await state(a);assert.equal(s.table.matches.length,3);assert.equal(s.table.matches[2].label,'Final');assert.equal(s.table.matches[2].state,'live');
 assert.equal(starts.length,3);assert.equal(starts[2].teams[0].length,1);
 const all=await Promise.all(others.map(state));const finalist=all.find(x=>x.table.current?.label==='Final');
 const loser=all.find(x=>x.table.out);assert.ok(loser);
 assert.equal((await post('/api/mock-result',others[all.indexOf(finalist)],{team:0})).status,200);await tick();
 const after=await Promise.all(others.map(state));
 const champ=after.find(x=>x.table.result.won);assert.equal(champ.me.balance,990+champ.table.prize);
 assert.equal(after.filter(x=>x.table.result.won).length,1);assert.equal(after.filter(x=>x.me.balance===990).length,3);
 assert.equal(after[0].table.phase,'complete');
});

test('one-server bracket: one server for the whole bracket, plugin reports drive semifinals, final and payout',async t=>{
 const starts=[];
 const provider={slotCount:1,bracketOnOneServer:true,async warm(){return {warm:true}},
  async start(x){starts.push(x);return {providerId:String(1500000000+starts.length),address:'192.0.2.80:27015',ready:true}},
  async poll(){return {ready:true,address:'192.0.2.80:27015',status:'ready'}},async stop(){return {stopped:true}},
  acceptEvent({authorization,body}){return authorization==='Bearer ok'?{accepted:true,providerId:String(body.matchid),bracketEvent:body.ev}:{accepted:false}},getConfig(){return null}};
 const {base,post,state,users}=await lobbyApp(t,{PROVIDER_MODE:'matchzy'},{provider});const [a,b,c,d,e,f]=users;
 await post('/api/tables',e,{kind:'classic',format:'1v1',stake:5});await post('/api/join',f,{tableId:(await state(f)).tables[0].id});
 await post('/api/tables',a,{kind:'spin',format:'1v1',stake:10});
 const id=(await state(b)).tables.find(x=>x.kind==='spin').id;
 for(const u of [b,c,d])await post('/api/join',u,{tableId:id});
 for(const u of [a,b,c,d])await post('/api/ready',u);await tick();
 assert.equal(starts.length,1);assert.equal(starts[0].bracket,true);assert.equal(starts[0].players.length,4);
 const P=starts[0].players;
 for(const u of [e,f])await post('/api/ready',u);await tick();
 assert.equal(starts.length,1,'the plain table waits: the only server runs the bracket');
 let s=await state(a);assert.equal(s.table.server.state,'live');assert.equal(s.table.server.address,'192.0.2.80:27015');
 assert.deepEqual(s.table.matches.map(m=>m.state),['waiting','waiting']);
 const hook=(ev,auth='Bearer ok')=>fetch(base+'/api/matchzy/webhook',{method:'POST',headers:{'Content-Type':'application/json',authorization:auth},body:JSON.stringify({matchid:1500000001,ev})});
 assert.equal((await hook({type:'match_start',match:'semi_a'},'Bearer bad')).status,401);
 assert.equal((await hook({type:'match_start',match:'semi_a'})).status,200);
 s=await state(a);assert.equal(s.table.matches[0].state,'live');
 await hook({type:'match_end',match:'semi_a',winner:P[1],score:'1 : 3'});
 await hook({type:'match_start',match:'semi_b'});
 await hook({type:'match_end',match:'semi_b',winner:P[2],score:'3 : 2'});
 s=await state(a);assert.equal(s.table.matches.length,3);assert.equal(s.table.matches[2].state,'waiting');
 assert.deepEqual(s.table.matches[2].teams.map(x=>x.length),[1,1]);
 assert.equal(starts.length,1,'the final does not ask for another server');
 await hook({type:'match_start',match:'final'});
 await hook({type:'match_end',match:'final',winner:P[2],score:'3 : 1'});await tick();await tick();
 const all=await Promise.all([a,b,c,d].map(state));
 assert.ok(all.every(x=>x.table.phase==='complete'));
 const champ=all.find(x=>x.table.result.won);assert.ok(champ);assert.equal(champ.me.balance,990+champ.table.prize);
 assert.equal(all.filter(x=>x.me.balance===990).length,3);
 assert.equal(starts.length,2,'the server is free again and the waiting plain table starts');
});
