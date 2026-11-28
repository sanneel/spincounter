import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from './server.mjs';
const IDS=Array.from({length:4},(_,i)=>'7656119800000010'+(i+1));
const start=async app=>{await new Promise(r=>app.server.listen(0,'127.0.0.1',r)); return 'http://127.0.0.1:'+app.server.address().port};
test('four clients join and ready, both matches and final, payout is once',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes'}),base=await start(app);
 t.after(()=>app.server.close());
 const action=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const state=async cookie=>(await fetch(base+'/api/state',{headers:{cookie}})).json();
 assert.equal((await fetch(base+'/')).status,200);
 let cookies=[];
 for(const id of IDS){
  const r=await action('/api/test-login',null,{id});assert.equal(r.status,200);
  cookies.push(r.headers.getSetCookie()[0].split(';')[0]);
 }
 assert.equal((await state(cookies[0])).me.balance,100);
 assert.equal((await action('/api/ready',cookies[0])).status,409);
 for(const c of cookies)assert.equal((await action('/api/join',c)).status,200);
 for(const c of cookies.slice(0,3))assert.equal((await action('/api/ready',c)).status,200);
 assert.equal((await state(cookies[0])).prize,null);
 assert.equal((await action('/api/ready',cookies[3])).status,200);
 let a=await state(cookies[0]),b=await state(cookies[2]);assert.equal(a.phase,'playing');
 assert.notEqual(a.match.address,b.match.address);assert.equal(a.me.balance,90);
 assert.equal((await action('/api/mock-result',cookies[1],{label:a.match.label,side:1})).status,403);
 for(const l of [a.match.label,b.match.label,'ფინალი'])assert.equal((await action('/api/mock-result',cookies[0],{label:l,side:1})).status,200);
 assert.equal((await action('/api/mock-result',cookies[0],{label:'ფინალი',side:1})).status,409);
 const final=await state(cookies[0]);assert.equal(final.phase,'complete');assert.equal(final.me.balance,90+a.prize);
 assert.equal((await action('/api/reset',cookies[0])).status,200);assert.equal((await state(cookies[0])).phase,'open');
 assert.equal((await fetch(base+'/api/join',{method:'POST',headers:{origin:'https://other.invalid','x-spin-action':'1',cookie:cookies[0]}})).status,403);
});
test('real Steam route redirects only to Steam, validates signed approved ID, replay denied',async t=>{
 const app=build({APP_ORIGIN:'https://example.test',STEAM_ALLOWLIST:IDS.join(','),LOCAL_TEST_LOGIN:'yes'},{fetcher:async(url,opt)=>{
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
 const app=build({APP_ORIGIN:'https://example.test',PROVIDER_MODE:'matchzy',STEAM_ALLOWLIST:IDS.join(',')},{provider}),base=await start(app);
 t.after(()=>app.server.close());
 const route=base+'/api/matchzy/config/123.json';
 const no=await fetch(route);assert.equal(no.status,404);
 const ok=await fetch(route,{headers:{Authorization:'Bearer fixture-config'}});assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'no-store');assert.deepEqual(await ok.json(),{id:123});
 const send=authorization=>fetch(base+'/api/matchzy/webhook',{method:'POST',headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify({event:'series_start'})});
 assert.equal((await send('Bearer fixture-config')).status,401);assert.equal((await send('Bearer fixture-event')).status,200);
});
test('two-player smoke path requests only slot one and settles a single test match',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes',MATCHZY_SMOKE_TWO_PLAYERS:'yes'}),base=await start(app);
 t.after(()=>app.server.close());const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const [a,b]=await Promise.all(IDS.slice(0,2).map(async id=>(await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]));
 for(const c of [a,b])assert.equal((await post('/api/join',c)).status,200);
 for(const c of [a,b])assert.equal((await post('/api/ready',c)).status,200);
 const state=await(await fetch(base+'/api/state',{headers:{cookie:a}})).json();
 assert.equal(state.requiredSeats,2);assert.equal(state.simMatches.length,1);assert.equal(state.match.address,'192.0.2.11:27015');
 const done=await (await post('/api/mock-result',a,{label:state.match.label,side:1})).json();assert.equal(done.phase,'complete');assert.equal(done.me.balance,90+state.prize);
});
test('without STEAM_ALLOWLIST any Steam account signs in and the first one becomes host',async t=>{
 const anyId='76561198123456789';
 const app=build({APP_ORIGIN:'https://example.test'},{fetcher:async url=>url.startsWith('https://steamcommunity.com/profiles/')?new Response('',{status:404}):new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n')}),base=await start(app);
 t.after(()=>app.server.close());
 const sign=await fetch(base+'/auth/steam',{redirect:'manual'}),dest=new URL(sign.headers.get('location'));
 const cookie=sign.headers.getSetCookie()[0].split(';')[0],ret=new URL(dest.searchParams.get('openid.return_to'));
 const claimed='https://steamcommunity.com/openid/id/'+anyId;
 const fields={ns:'http://specs.openid.net/auth/2.0',mode:'id_res',op_endpoint:'https://steamcommunity.com/openid/login',claimed_id:claimed,identity:claimed,return_to:ret.href,response_nonce:new Date().toISOString().slice(0,19)+'Zopen1',assoc_handle:'test',signed:'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',sig:'fixture'};
 for(const [k,v]of Object.entries(fields))ret.searchParams.set('openid.'+k,v);
 const ok=await fetch(base+ret.pathname+ret.search,{redirect:'manual',headers:{cookie}});assert.equal(ok.headers.get('location'),'/');
 const session=ok.headers.getSetCookie()[0].split(';')[0];
 const st=await (await fetch(base+'/api/state',{headers:{cookie:session}})).json();
 assert.equal(st.me.id,anyId);assert.equal(st.canSimulate,true);
 assert.throws(()=>build({APP_ORIGIN:'https://example.test',STEAM_ALLOWLIST:'not-an-id'}));
});
test('one-server mode plays semifinal A, then B, then the final on slot 1; leave and host cancel work',async t=>{
 const app=build({LOCAL_TEST_LOGIN:'yes',MATCHZY_ONE_SERVER:'yes'}),base=await start(app);
 t.after(()=>app.server.close());const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
 const st=async c=>(await fetch(base+'/api/state',{headers:{cookie:c}})).json();
 const cs=[];for(const id of IDS)cs.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
 assert.equal((await post('/api/join',cs[3])).status,200);
 assert.equal((await post('/api/leave',cs[3])).status,200);assert.equal((await st(cs[3])).seats.length,0);
 for(const c of cs)assert.equal((await post('/api/join',c)).status,200);
 for(const c of cs)assert.equal((await post('/api/ready',c)).status,200);
 assert.equal((await post('/api/leave',cs[0])).status,409);
 let a=await st(cs[0]),b=await st(cs[2]);
 assert.equal(a.oneServer,true);assert.equal(a.match.address,'192.0.2.11:27015');
 assert.equal(b.match.queued,true);assert.equal(b.match.address,null);
 assert.equal((await post('/api/mock-result',cs[0],{label:b.match.label,side:1})).status,409);
 assert.equal((await post('/api/mock-result',cs[0],{label:a.match.label,side:1})).status,200);
 b=await st(cs[2]);assert.equal(b.match.queued,false);assert.equal(b.match.address,'192.0.2.11:27015');
 assert.equal((await st(cs[0])).match.won,true);assert.equal((await st(cs[1])).match.won,false);
 assert.equal((await post('/api/mock-result',cs[0],{label:b.match.label,side:2})).status,200);
 const f=await st(cs[3]);assert.equal(f.match.label,'ფინალი');assert.equal(f.match.address,'192.0.2.11:27015');
 assert.equal((await post('/api/cancel',cs[1])).status,403);
 assert.equal((await post('/api/cancel',cs[0])).status,200);
 const e=await st(cs[0]);assert.equal(e.phase,'error');assert.equal(e.me.balance,100);assert.equal(e.canReset,true);
 assert.equal((await post('/api/reset',cs[0])).status,200);
});
test('a failed server start tells the host why (wrong DatHost password, server already on)',async t=>{
 for(const [err,expect] of [[Object.assign(new Error('DatHost action failed (HTTP 401).'),{httpStatus:401}),/email ან პაროლი/],[new Error('MatchZy requires a verified CS2 server; a new slot must be stopped.'),/უკვე ჩართულია/]]){
  const provider={start:async()=>{throw err},stop:async()=>({stopped:false}),poll:async()=>({})};
  const app=build({LOCAL_TEST_LOGIN:'yes',MATCHZY_SMOKE_TWO_PLAYERS:'yes'},{provider}),base=await start(app);
  const post=(path,cookie,payload)=>fetch(base+path,{method:'POST',headers:{origin:app.origin,'x-spin-action':'1',cookie:cookie??'','Content-Type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
  const cs=[];for(const id of IDS.slice(0,2))cs.push((await post('/api/test-login',null,{id})).headers.getSetCookie()[0].split(';')[0]);
  for(const c of cs)await post('/api/join',c);for(const c of cs)await post('/api/ready',c);
  await new Promise(r=>setTimeout(r,30));
  const st=await (await fetch(base+'/api/state',{headers:{cookie:cs[0]}})).json();
  assert.equal(st.phase,'error');assert.match(st.error,expect);assert.equal(st.me.balance,100);
  app.server.close();
 }
});
