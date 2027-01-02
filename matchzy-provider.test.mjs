import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeMatchZyProvider, MATCHZY_WEBHOOK_PATH, parseMatchZyCvars, parseMatchZyMap} from './matchzy-provider.mjs';

const origin='https://example.onrender.com';
const env={MATCHZY_ACK_DEDICATED_TEST:'yes',DATHOST_EMAIL:'test@example.com',DATHOST_PASSWORD:'fixture',DATHOST_SERVER_1_ID:'a',DATHOST_SERVER_2_ID:'b'};
const players=['76561198000000101','76561200000000104'];
const other=['76561198000000102','76561198000000103'];
const eventsToken='my-test-event-token-1234567890234';
const otherToken='other-test-event-token-2345678901234';
function fixture(extraEnv={}) {
  const servers=new Map(['a','b'].map((id,i)=>[id,{id,game:'cs2',on:false,booting:false,raw_ip:'192.0.2.'+(10+i),ports:{game:27015}}]));
  const calls=[];
  let failure=null, configLoader;
  const fetcher=async (url,opt)=>{
    const u=new URL(url); assert.equal(u.origin,'https://dathost.com');
    assert.equal(opt.headers.Authorization, 'Basic '+Buffer.from('test@example.com:fixture').toString('base64'));
    assert.equal(opt.redirect,'error');
    const match=u.pathname.match(/^\/api\/0\.1\/game-servers\/([ab])(?:\/(start|stop|console))?$/);
    assert(match);
    const [,id,op]=match, server=servers.get(id);
    calls.push([opt.method,id,op]);
    if(!op){assert.equal(opt.method,'GET');return Response.json(server);}
    assert.equal(opt.method,'POST');
    if(op==='start'){
      assert.equal(opt.body.get('allow_host_reassignment'),'false');
      server.on=true;server.booting=true;
      return new Response(null,{status:failure==='start'?503:200});
    }
    if(op==='stop'){server.on=server.booting=false;return new Response(null,{status:200});}
    const line=opt.body.get('line');
    const m=line.match(/^(?:matchzy_loadmatch_url|spin_bracket_load_url) "https:\/\/example\.onrender\.com\/api\/matchzy\/config\/(\d{10})\.json" "Authorization" "Bearer ([a-zA-Z0-9_-]+)"$/);
    assert(m);
    if(failure==='console')return new Response(null,{status:503});
    configLoader?.(m[1],m[2]);
    return new Response(null,{status:200});
  };
  const provider=makeMatchZyProvider({env:{...env,...extraEnv},origin,fetcher});
  return {provider,servers,calls,fail(v){failure=v;},loader(fn){configLoader=fn;}};
}
const start=(p,slot,team=players,webhookToken=eventsToken)=>p.start({slot,matchId:'local-'+slot,players:team,webhookToken});
function emit(p,c,event,fields={},token=eventsToken) {
  return p.acceptEvent({authorization:'Bearer '+token,body:{matchid:c.matchid,event,...fields}});
}
const roster=(c,scores)=>[c.team1,c.team2].map((t,i)=>({id:t.id,name:t.name,score:scores?.[i],players:Object.keys(t.players).map(steamid=>({steamid}))}));
function finish(p,c) {
  const [team1,team2]=roster(c,[13,7]);
  const winner={team:'team1',side:'ct'};
  assert.equal(emit(p,c,'going_live',{map_number:0}).accepted,true);
  assert.equal(emit(p,c,'series_end',{winner,team1_series_score:1,team2_series_score:0}).accepted,true);
  assert.equal(emit(p,c,'map_result',{winner,team1,team2,map_number:0}).accepted,true);
}

test('dedicated servers boot in parallel, config retrieval and readiness are authenticated, results close/reuse slots',async()=>{
  const f=fixture(), p=f.provider, configs=new Map();
  f.loader((id,secret)=>{
    assert.equal(p.getConfig({providerId:id,authorization:'Bearer '+eventsToken}),null);
    const conf=p.getConfig({providerId:id,authorization:'Bearer '+secret});
    assert(conf);assert.equal(conf.matchid, Number(id));assert.equal(conf.players_per_team,1);
    assert.equal(conf.cvars.matchzy_remote_log_url,origin+MATCHZY_WEBHOOK_PATH);
    assert.equal(conf.cvars.matchzy_remote_log_header_value,'Bearer '+(configs.size===0?eventsToken:otherToken));
    configs.set(id,conf);
  });
  const [a,b]=await Promise.all([start(p,1),start(p,2,other,otherToken)]);
  assert.notEqual(a.providerId,b.providerId);
  assert.equal((await p.poll({slot:1,providerId:a.providerId})).ready,false);
  assert.equal(f.calls.filter(([, ,op])=>op==='console').length,0);
  f.servers.get('a').booting=false;
  await Promise.all([p.poll({slot:1,providerId:a.providerId}),p.poll({slot:1,providerId:a.providerId})]);
  assert.equal(f.calls.filter(([, ,op])=>op==='console').length,1);
  f.servers.get('b').booting=false;
  await p.poll({slot:2,providerId:b.providerId});
  const c=configs.get(a.providerId);
  const [team1,team2]=roster(c);
  assert.equal(emit(p,c,'series_start',{team1,team2,num_maps:1},otherToken).accepted,false);
  assert.equal(emit(p,c,'series_start',{team1,team2,num_maps:1}).accepted,true);
  assert.equal((await p.poll({slot:1,providerId:a.providerId})).address,'192.0.2.10:27015');
  assert.equal((await p.poll({slot:2,providerId:b.providerId})).ready,false);
  finish(p,c);
  const out=await p.poll({slot:1,providerId:a.providerId});
  assert.equal(out.status,'finished');assert.equal(out.winner,players[0]);assert.deepEqual(out.scores,[13,7]);
  assert.equal(out.address,null);
  const final=await start(p,1,[players[0],other[0]]);
  assert.notEqual(final.providerId,a.providerId);
  assert.equal(emit(p,c,'series_end',{winner:{team:'none'}}).accepted,false);
  assert.deepEqual(await p.stop({slot:1}),{stopped:true});
  assert.deepEqual(await p.stop({slot:2}),{stopped:true});
  assert.deepEqual(await p.stop({slot:2}),{stopped:false});
});
test('no start on an unmanaged live server; uncertain boot is not retried',async()=>{
  const f=fixture({MATCHZY_ADOPT_RUNNING:'no'}),p=f.provider;
  assert.throws(()=>makeMatchZyProvider({env:{...env,MATCHZY_ACK_DEDICATED_TEST:'no'},origin}),/explicit/);
  assert.throws(()=>makeMatchZyProvider({env,origin:'http://localhost'}),/HTTPS/);
  f.servers.get('a').on=true;
  await assert.rejects(start(p,1),/stopped/);
  assert.equal(f.calls.filter(([method])=>method==='POST').length,0);
  f.servers.get('a').on=false;f.fail('start');
  await assert.rejects(start(p,1),{uncertain:true});
  await assert.rejects(start(p,1),/busy/);
  await assert.rejects(p.stop({slot:1}),/manually/);
});
test('never releases wrong roster or single uncorroborated result', async()=>{
  const f=fixture(),p=f.provider;let c;
  f.loader((id,key)=>{c=p.getConfig({providerId:id,authorization:'Bearer '+key});});
  const a=await start(p,1);f.servers.get('a').booting=false;
  await p.poll({slot:1,providerId:a.providerId});
  const [team1,team2]=roster(c,[13,4]);const winner={team:'team1'};
  emit(p,c,'series_start',{team1,team2,num_maps:1});emit(p,c,'going_live',{map_number:0});
  const wrong={...team2,players:[{steamid:other[0]}]};
  assert.equal(emit(p,c,'map_result',{winner,team1,team2:wrong,map_number:0}).accepted,false);
  emit(p,c,'series_end',{winner,team1_series_score:1,team2_series_score:0});
  assert.equal((await p.poll({slot:1,providerId:a.providerId})).winner,null);
  assert.equal(emit(p,c,'map_result',{winner,team1,team2,map_number:0}).accepted,true);
  assert.equal((await p.poll({slot:1,providerId:a.providerId})).winner,players[0]);
});

test('explicit two-player smoke mode needs only slot 1 and rejects slot 2 before network',async()=>{
  let calls=0;
  const p=makeMatchZyProvider({origin,env:{...env,DATHOST_SERVER_2_ID:undefined,MATCHZY_SMOKE_TWO_PLAYERS:'yes'},
    fetcher:async()=>{calls++;return Response.json({id:'a',game:'cs2',on:false,booting:false});}});
  await assert.rejects(start(p,2),/permits only server slot 1/);
  await assert.rejects(p.poll({slot:2,providerId:'123'}),/permits only server slot 1/);
  await assert.rejects(p.stop({slot:2}),/permits only server slot 1/);
  assert.equal(calls,0);
  assert.equal((await start(p,1)).ready,false);
});

test('match config carries 1v1 rules, custom cvars and a workshop map; unsafe settings are refused', async()=>{
  const f=fixture({MATCHZY_SMOKE_TWO_PLAYERS:'yes',MATCHZY_WORKSHOP_MAP_ID:'3070284539',MATCHZY_CVARS:'mp_maxrounds 24; mp_startmoney 16000\nmp_buy_anywhere 1'}),p=f.provider;let c;
  f.loader((id,key)=>{c=p.getConfig({providerId:id,authorization:'Bearer '+key});});
  const a=await start(p,1);f.servers.get('a').booting=false;
  await p.poll({slot:1,providerId:a.providerId});
  assert.deepEqual(c.maplist,['3070284539']);assert.deepEqual(c.map_sides,['team1_ct']);
  assert.equal(c.cvars.mp_maxrounds,'24');assert.equal(c.cvars.mp_startmoney,'16000');assert.equal(c.cvars.mp_buy_anywhere,'1');
  assert.equal(c.cvars.bot_quota,'0');assert.equal(c.cvars.matchzy_remote_log_url,origin+MATCHZY_WEBHOOK_PATH);
  assert.equal(parseMatchZyMap({}),'de_dust2');assert.equal(parseMatchZyMap({MATCHZY_MAP:'aim_map'}),'aim_map');
  for(const bad of [{MATCHZY_WORKSHOP_MAP_ID:'12ab'},{MATCHZY_MAP:'../x'}])assert.throws(()=>parseMatchZyMap(bad));
  for(const bad of ['rcon_password x','sv_password 1','matchzy_remote_log_url https://evil.test','get5_x 1','mp_x a"b','mp_x a;exec x','justaname'])
    assert.throws(()=>parseMatchZyCvars(bad),undefined,bad);
  assert.throws(()=>makeMatchZyProvider({env:{...env,MATCHZY_CVARS:'rcon_password x'},origin,fetcher:async()=>{throw Error('no network')}}));
});

test('one-server four-player mode needs only server 1 and refuses slot 2',async()=>{
  const p=makeMatchZyProvider({origin,env:{...env,DATHOST_SERVER_2_ID:undefined,MATCHZY_ONE_SERVER:'yes'},fetcher:async()=>{throw Error('no network')}});
  await assert.rejects(start(p,2),/permits only server slot 1/);
  assert.equal(makeMatchZyProvider({origin,env:{...env,DATHOST_SERVER_2_ID:undefined}}).slotCount,1);
  assert.equal(makeMatchZyProvider({origin,env}).slotCount,2);
});

test('match IDs fit MatchZy (32-bit), 2v2 rosters and AWP rules reach the config, warm-up boots once',async()=>{
  const f=fixture({MATCHZY_SMOKE_TWO_PLAYERS:'yes'}),p=f.provider;let c;
  f.loader((id,key)=>{c=p.getConfig({providerId:id,authorization:'Bearer '+key});});
  assert.deepEqual(await p.warm({slot:1}),{warm:true});
  assert.equal(f.calls.filter(([, ,op])=>op==='start').length,1);
  const teams=[['76561198000000101','76561198000000102'],['76561198000000103','76561198000000104']];
  const a=await p.start({slot:1,matchId:'t-1',teams,format:'1v1awp',webhookToken:eventsToken});
  assert.equal(f.calls.filter(([, ,op])=>op==='start').length,1,'no second start on a warm server');
  f.servers.get('a').booting=false;await p.poll({slot:1,providerId:a.providerId});
  assert.ok(c.matchid>0&&c.matchid<=2147483647);assert.equal(c.players_per_team,2);
  assert.deepEqual(Object.keys(c.team1.players),teams[0]);assert.deepEqual(Object.keys(c.team2.players),teams[1]);
  assert.equal(c.cvars.mp_ct_default_primary,'weapon_awp');assert.equal(c.cvars.mp_buytime,'0');
  const roster=i=>({id:c['team'+(i+1)].id,name:c['team'+(i+1)].name,score:i?13:5,players:teams[i].map(steamid=>({steamid}))});
  emit(p,c,'series_start',{team1:roster(0),team2:roster(1),num_maps:1});emit(p,c,'going_live',{map_number:0});
  emit(p,c,'map_result',{winner:{team:'team2'},team1:roster(0),team2:roster(1),map_number:0});
  assert.equal(emit(p,c,'map_result',{winner:{team:'team2'},team1:roster(0),team2:{...roster(1),players:[{steamid:teams[1][0]}]},map_number:0}).accepted,false);
  emit(p,c,'series_end',{winner:{team:'team2'},team1_series_score:0,team2_series_score:1});
  const out=await p.poll({slot:1,providerId:a.providerId});assert.equal(out.status,'finished');assert.equal(out.winnerTeam,1);
});

test('a pasted workshop link is read as its ID',()=>{
  assert.equal(parseMatchZyMap({MATCHZY_WORKSHOP_MAP_ID:'https://steamcommunity.com/sharedfiles/filedetails/?id=3084291314&searchtext='}),'3084291314');
});

test('the table map goes into the MatchZy config instead of the env default',async()=>{
  const f=fixture({MATCHZY_SMOKE_TWO_PLAYERS:'yes'}),p=f.provider;let c;
  f.loader((id,key)=>{c=p.getConfig({providerId:id,authorization:'Bearer '+key});});
  const a=await p.start({slot:1,matchId:'m-1',teams:[[players[0]],[players[1]]],format:'5v5x',map:'de_mirage',webhookToken:eventsToken}).catch(()=>null);
  const b=a||await p.start({slot:1,matchId:'m-1',teams:[[players[0]],[players[1]]],format:'1v1',map:'3084291314',webhookToken:eventsToken});
  f.servers.get('a').booting=false;await p.poll({slot:1,providerId:b.providerId});
  assert.deepEqual(c.maplist,[a?'de_mirage':'3084291314']);
  await assert.rejects(p.start({slot:1,matchId:'m-2',teams:[[players[0]],[players[1]]],map:'../evil',webhookToken:eventsToken}));
});

test('Spin Counter plays first to 13 by default (SPIN_FIRST_TO changes it) with short freeze times; MATCHZY_CVARS still wins',async()=>{
  assert.throws(()=>fixture({SPIN_FIRST_TO:'17'}),/SPIN_FIRST_TO/);
  for(const [extra,kind,format,expect] of [[{},'spin','1v1',{mp_maxrounds:'25',mp_halftime:'0',mp_freezetime:'2',mp_round_restart_delay:'2'}],
    [{},'classic','5v5',{mp_maxrounds:'24'}],[{MATCHZY_CVARS:'mp_freezetime 5',SPIN_FIRST_TO:'3'},'spin','1v1awp',{mp_maxrounds:'5',mp_freezetime:'5',mp_ct_default_primary:'weapon_awp'}]]){
    const f=fixture({MATCHZY_SMOKE_TWO_PLAYERS:'yes',...extra}),p=f.provider;let c;
    f.loader((id,key)=>{c=p.getConfig({providerId:id,authorization:'Bearer '+key});});
    const a=await p.start({slot:1,matchId:'k-1',teams:[[players[0]],[players[1]]],format,kind,webhookToken:eventsToken});
    f.servers.get('a').booting=false;await p.poll({slot:1,providerId:a.providerId});
    for(const [k,v] of Object.entries(expect))assert.equal(c.cvars[k],v,kind+' '+format+' '+k);
    if(format==='5v5')assert.equal(c.cvars.mp_freezetime,undefined);
  }
});

test('bracket run: the plugin gets a load command and a bracket config; reports must follow the bracket',async()=>{
  const f=fixture({MATCHZY_SMOKE_TWO_PLAYERS:'yes',SPIN_BRACKET_ONE_SERVER:'yes',SPIN_FIRST_TO:'3'}),p=f.provider;let conf;
  assert.equal(p.bracketOnOneServer,true);
  const four=['76561198000000101','76561198000000102','76561198000000103','76561198000000104'];
  f.loader((id,key)=>{conf=p.getConfig({providerId:id,authorization:'Bearer '+key});});
  const a=await p.start({slot:1,matchId:'b-1',players:four,bracket:true,format:'1v1',kind:'spin',map:'3084291314',webhookToken:eventsToken});
  f.servers.get('a').booting=false;await p.poll({slot:1,providerId:a.providerId});
  assert.equal(conf.loser_action,'kick');
  assert.deepEqual(conf.players,four);assert.equal(conf.first_to,3);assert.equal(conf.map,'3084291314');
  assert.equal(conf.events_auth,'Bearer '+eventsToken);assert.equal(conf.bracketid,Number(a.providerId));
  const ev=(event,x={},tok=eventsToken)=>p.acceptEvent({authorization:'Bearer '+tok,body:{matchid:Number(a.providerId),event,...x}});
  assert.equal(ev('spin_match_start',{match:'semi_a',players:[four[0],four[1]]}).accepted,false,'not loaded yet');
  assert.equal(ev('spin_bracket_loaded',{arenas:2}).accepted,true);
  assert.equal((await p.poll({slot:1,providerId:a.providerId})).ready,true);
  assert.equal(ev('spin_match_start',{match:'semi_a',players:[four[0],four[2]]}).accepted,false,'wrong pair');
  assert.equal(ev('spin_match_start',{match:'semi_a',players:[four[0],four[1]]}).bracketEvent.type,'match_start');
  assert.equal(ev('spin_match_start',{match:'semi_b',players:[four[2],four[3]]}).accepted,true,'both semifinals run at once');
  assert.equal(ev('spin_match_end',{match:'semi_a',winner:four[0],loser:four[1],score:[2,1]}).accepted,false,'not first to 3');
  assert.equal(ev('spin_match_end',{match:'semi_a',winner:four[2],loser:four[1],score:[3,1]}).accepted,false,'winner not in the match');
  const r=ev('spin_match_end',{match:'semi_a',winner:four[0],loser:four[1],score:[3,1]});assert.equal(r.bracketEvent.winner,four[0]);
  assert.equal(ev('spin_match_start',{match:'semi_a',players:[four[0],four[1]]}).accepted,false,'a settled semifinal stays settled');
  assert.equal(ev('spin_match_start',{match:'final',players:[four[0],four[3]]}).accepted,false,'the other semifinal is still running');
  ev('spin_match_end',{match:'semi_b',winner:four[3],loser:four[2],score:[0,3]});
  assert.equal(ev('spin_match_start',{match:'final',players:[four[0],four[2]]}).accepted,false,'final pair must be the winners');
  assert.equal(ev('spin_match_start',{match:'final',players:[four[0],four[3]]}).accepted,true);
  assert.equal(ev('spin_match_end',{match:'final',winner:four[3],loser:four[0],score:[1,3]},otherToken).accepted,false);
  assert.equal(ev('spin_match_end',{match:'final',winner:four[3],loser:four[0],score:[1,3]}).bracketEvent.match,'final');
});

test('a cup brings its own first to N: config, rounds and accepted results follow it, other matches keep the site setting',async()=>{
  const f=fixture({SPIN_BRACKET_ONE_SERVER:'yes',SPIN_FIRST_TO:'3',MATCHZY_CVARS:'mp_maxrounds 99'}),p=f.provider,confs=new Map();
  const four=['76561198000000101','76561198000000102','76561198000000103','76561198000000104'];
  f.loader((id,key)=>confs.set(id,p.getConfig({providerId:id,authorization:'Bearer '+key})));
  await assert.rejects(p.start({slot:1,matchId:'c-0',teams:[[four[0]],[four[1]]],format:'1v1',kind:'cup',firstTo:17,webhookToken:eventsToken}));
  const group=await p.start({slot:1,matchId:'c-1',players:four,bracket:true,format:'1v1',kind:'cup',firstTo:5,webhookToken:eventsToken});
  const single=await p.start({slot:2,matchId:'c-2',teams:[[players[0]],[players[1]]],format:'1v1',kind:'cup',firstTo:5,webhookToken:otherToken});
  f.servers.get('a').booting=f.servers.get('b').booting=false;
  await p.poll({slot:1,providerId:group.providerId});await p.poll({slot:2,providerId:single.providerId});
  assert.equal(confs.get(single.providerId).cvars.mp_maxrounds,'9','MATCHZY_CVARS cannot change the rule of a cup');
  assert.equal(confs.get(group.providerId).first_to,5);
  const ev=(event,x={})=>p.acceptEvent({authorization:'Bearer '+eventsToken,body:{matchid:Number(group.providerId),event,...x}});
  ev('spin_bracket_loaded',{arenas:2});ev('spin_match_start',{match:'semi_a',players:[four[0],four[1]]});
  for(const score of [[3,1],[7,2],[5,5]])assert.equal(ev('spin_match_end',{match:'semi_a',winner:four[0],loser:four[1],score}).accepted,false,score.join(':'));
  assert.equal(ev('spin_match_end',{match:'semi_a',winner:four[0],loser:four[1],score:[5,4]}).accepted,true);

  const g=fixture({SPIN_BRACKET_ONE_SERVER:'yes',SPIN_FIRST_TO:'3'}),q=g.provider;let normal;
  g.loader((id,key)=>{normal=q.getConfig({providerId:id,authorization:'Bearer '+key});});
  const a=await q.start({slot:1,matchId:'n-1',players:four,bracket:true,format:'1v1',kind:'spin',webhookToken:eventsToken});
  g.servers.get('a').booting=false;await q.poll({slot:1,providerId:a.providerId});
  assert.equal(normal.first_to,3);
});
