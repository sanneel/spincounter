// Test bots: only the host adds them, they pay nothing, a prize a bot wins is not paid,
// and the SpinBracket config tells the plugin which seats are bots.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeLobby,isBotId} from './tables.mjs';
import {makeMatchZyProvider} from './matchzy-provider.mjs';

const quiet={error(){},log(){}};
const settle=()=>new Promise(r=>setTimeout(r,20));
const BOT=n=>'9'+'0'.repeat(14)+String(n).padStart(2,'0');

function lobbyWith(bots,provider){
 let clock=1e6;const balances=new Map();
 provider??={async start({matchId}){return {providerId:matchId,address:'192.0.2.1:27015',ready:true};},async stop(){return {}}};
 const lobby=makeLobby({provider,balances,profiles:new Map(),admin:()=>'host',bots,slotCount:2,log:quiet,now:()=>clock,prewarm:false});
 return {lobby,balances,advance:ms=>{clock+=ms;}};
}

test('bot IDs are never Steam accounts',()=>{
 assert.ok(isBotId(BOT(1)));assert.ok(!isBotId('76561198000000101'));assert.ok(!isBotId('9000000000000001'));
});

test('the host fills a Spin bracket with bots; bot matches finish by themselves; a bot prize is not paid',async()=>{
 const {lobby,balances,advance}=lobbyWith('any');
 lobby.create('host',{kind:'spin',format:'1v1',stake:10});
 assert.throws(()=>{lobby.join('guest',lobby.tableOf('host'));lobby.addBot('guest');},/Only the host/);
 lobby.leave('guest');
 for(let i=0;i<3;i++)lobby.addBot('host');
 assert.throws(()=>lobby.addBot('host'),/full/);
 let v=lobby.view('host').table;
 assert.equal(v.taken,4);assert.equal(v.canAddBot,false);
 assert.deepEqual(v.teams.flat().filter(s=>s.bot).map(s=>s.label).sort(),['BOT 1','BOT 2','BOT 3']);
 lobby.removeBot('host',BOT(2));assert.equal(lobby.view('host').table.canAddBot,true);lobby.addBot('host');
 lobby.ready('host');await settle();
 assert.equal(balances.get('host'),990,'only the host paid an entry');
 // the semifinal with only bots is decided by itself; the host plays the other one
 advance(4000);await lobby.tick();await settle();
 v=lobby.view('host').table;
 const mine=v.matches.find(m=>m.mine);
 assert.equal(v.matches.filter(m=>m.state==='done').length,1,'bot semifinal decided');
 lobby.mockResult('host',mine.teams[0].some(p=>p.me)?0:1);await settle();
 v=lobby.view('host').table;assert.equal(v.matches.length,3);
 const final=v.matches[2];assert.equal(final.state,'live');
 // the host loses the final to a bot: nothing is paid
 lobby.mockResult('host',final.teams[0].some(p=>p.me)?1:0);await settle();
 v=lobby.view('host').table;assert.equal(v.phase,'complete');assert.equal(v.result.won,false);
 assert.equal(balances.get('host'),990);
});

test('a table with only bots left goes away, and bots stay off where MatchZy would run the match',()=>{
 const {lobby}=lobbyWith('bracket',{bracketOnOneServer:true,async start(){return {}}});
 lobby.create('host',{kind:'classic',format:'1v1',stake:5});
 assert.throws(()=>lobby.addBot('host'),/Spin Counter 1v1/);
 lobby.leave('host');
 lobby.create('host',{kind:'spin',format:'1v1',stake:5});lobby.addBot('host');
 lobby.leave('host');assert.equal(lobby.tableOf('host'),null);assert.equal(lobby.view('host').tables.length,0);
 const off=lobbyWith(null).lobby;off.create('host',{kind:'spin',format:'1v1',stake:5});
 assert.throws(()=>off.addBot('host'),/off/);
});

test('the bracket config lists the bot seats; a normal MatchZy match refuses bots',async()=>{
 const lines=[];
 const p=makeMatchZyProvider({origin:'https://example.test',env:{MATCHZY_ACK_DEDICATED_TEST:'yes',DATHOST_EMAIL:'t@example.com',DATHOST_PASSWORD:'fixture',DATHOST_SERVER_1_ID:'a'},
  fetcher:async(url,opt)=>{if(url.endsWith('/console'))lines.push(opt.body.get('line'));return url.endsWith('/a')?Response.json({id:'a',game:'cs2',on:true,booting:false,raw_ip:'192.0.2.5',ports:{game:27015}}):new Response(null,{status:200});}});
 const human='76561198000000101',token='t'.repeat(32);
 await assert.rejects(p.start({slot:1,matchId:'m1',teams:[[human],[BOT(1)]],webhookToken:token}),/Invalid/);
 const out=await p.start({slot:1,matchId:'m2',bracket:true,players:[human,BOT(1),BOT(2),BOT(3)],webhookToken:token});
 await p.poll({slot:1,providerId:out.providerId});
 const m=lines[0].match(/"https:\/\/example\.test\S+\/(\d+)\.json" "Authorization" "(Bearer \S+)"/);
 const cfg=p.getConfig({providerId:m[1],authorization:m[2]});
 assert.deepEqual(cfg.bots,[BOT(1),BOT(2),BOT(3)]);assert.deepEqual(cfg.players,[human,BOT(1),BOT(2),BOT(3)]);
});
