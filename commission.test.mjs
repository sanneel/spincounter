// The house commission on 1v1 and 5v5: a share of the pot, fixed when the table opens,
// rounded down in the players' favour; SpinCounter has none (the wheel's odds are its edge).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeLobby,COMMISSION_DEFAULT} from './tables.mjs';

const quiet={error(){},log(){}};
const settle=()=>new Promise(r=>setTimeout(r,20));

function lobbyAt(rate){
 const balances=new Map(),cfg={rate};
 const provider={async start({matchId}){return {providerId:matchId,address:'192.0.2.1:27015',ready:true};},async stop(){return {};}};
 const lobby=makeLobby({provider,balances,profiles:new Map(),log:quiet,prewarm:false,slotCount:4,commission:()=>cfg.rate});
 return {lobby,balances,cfg};
}
const P=n=>'7656119800000'+String(1000+n);

test('the default is 10%',()=>{assert.equal(COMMISSION_DEFAULT,10);});

test('1v1 at 10: the winner gets 18 of the 20 pot, and the rate is the one the table opened with',async()=>{
 const {lobby,balances,cfg}=lobbyAt(10);
 lobby.create(P(1),{kind:'classic',format:'1v1',stake:10});
 const id=lobby.tableOf(P(1));
 assert.equal(lobby.view(P(1)).table.commission,10);
 cfg.rate=25; // changed in the back office after the table opened
 lobby.join(P(2),id);lobby.ready(P(1));lobby.ready(P(2));await settle();
 const v=lobby.view(P(1)).table;
 lobby.mockResult(P(1),v.teams[0].some(s=>s.me)?0:1);await settle();
 assert.equal(lobby.view(P(1)).table.result.each,18);
 assert.equal(balances.get(P(1)),1008,'paid 10, won 18');
 assert.equal(balances.get(P(2)),990);
 // a table opened now uses the new rate
 lobby.create(P(3),{kind:'classic',format:'1v1',stake:10});
 assert.equal(lobby.view(P(3)).table.commission,25);
});

test('5v5 at 10: the winners split 90 of the 100 pot, 18 each; the house share rounds down',async()=>{
 const {lobby,balances}=lobbyAt(10);
 lobby.create(P(1),{kind:'classic',format:'5v5',stake:10});
 const id=lobby.tableOf(P(1));
 for(let i=2;i<=10;i++)lobby.join(P(i),id);
 for(let i=1;i<=10;i++)lobby.ready(P(i));await settle();
 const v=lobby.view(P(1)).table,mySide=v.teams[0].some(s=>s.me)?0:1;
 lobby.mockResult(P(1),mySide);await settle();
 const won=lobby.view(P(1)).table.teams[mySide].map(s=>s.id).filter(Boolean);
 assert.equal(lobby.view(P(1)).table.result.each,18);
 const total=[...Array(10)].reduce((n,_,i)=>n+balances.get(P(i+1)),0);
 assert.equal(total,10*1000-10,'the house kept exactly 10 of the 100 pot');
 if(won.length)for(const w of won)assert.equal(balances.get(w),1008);
 // 37 a seat in 1v1: pot 74, 10% is 7.4, so the house takes 7 and the winner 67
 const two=lobbyAt(10);
 two.lobby.create(P(1),{kind:'classic',format:'1v1',stake:37});two.lobby.join(P(2),two.lobby.tableOf(P(1)));
 two.lobby.ready(P(1));two.lobby.ready(P(2));await settle();
 const t2=two.lobby.view(P(1)).table;two.lobby.mockResult(P(1),t2.teams[0].some(s=>s.me)?0:1);await settle();
 assert.equal(two.lobby.view(P(1)).table.result.each,67);
});

test('SpinCounter tables carry no commission',()=>{
 const {lobby}=lobbyAt(10);
 lobby.create(P(1),{kind:'spin',format:'1v1',stake:10});
 assert.equal(lobby.view(P(1)).table.commission,0);
});
