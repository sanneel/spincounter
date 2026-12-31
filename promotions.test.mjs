// Promotions: the deposit wheel, referrals and bonus S$ (promotions.mjs, store.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from './store.mjs';
import {makePromotions,parsePromo,DEFAULT_PROMO} from './promotions.mjs';

const A='76561198000000201',B='76561198000000202',C='76561198000000203',D='76561198000000204';
const DAY=24*3600e3;
function setup({config=parsePromo({})}={}){
 const store=openStore(':memory:',{startBalance:0,log:{log(){}}});
 let t=Date.UTC(2026,11,14,12);
 const clock={now:()=>t,add:ms=>{t+=ms;}};
 const promo=makePromotions({store,salt:'x'.repeat(24),config:()=>config,now:clock.now});
 const {tx,credit}=store.money;
 // a deposit as the wallet books it, then the hook
 const deposit=(user,units)=>{tx(()=>credit(user,units,'deposit','test:'+Math.random()));promo.onDeposit(user,units);};
 // a finished wheel match: four entries held, the winner paid stake × times
 let n=0;
 const spin=(players,stake,winner,times=3)=>{
  const id='spin-'+(++n);
  for(const p of players)store.ledger.hold(p,id,stake,{useBonus:true});
  store.ledger.settle(id,[[winner,stake*times]]);
  promo.onResult({tableId:id,kind:'spin',format:'1v1',stake,players,winners:[winner]},0.1);
 };
 return {store,promo,clock,deposit,spin,ledger:store.ledger};
}

test('first-deposit bonus: opt-in, wheel only, wagering turns it into capped cash',()=>{
 const {promo,deposit,spin,ledger}=setup();
 promo.optIn(A,'first-deposit',true);
 deposit(A,100);
 assert.equal(ledger.balance(A),100);assert.equal(ledger.bonus(A),20,'20% of 100');
 assert.equal(promo.view(A).bonus.offer.wagerLeft,200);
 assert.equal(ledger.available(A,false),100,'1v1 and 5v5 cannot use bonus S$');
 assert.equal(ledger.available(A,true),120);
 // a second deposit is not a first deposit
 deposit(A,100);assert.equal(ledger.bonus(A),20);
 for(const u of [B,C,D])deposit(u,1000);
 // A's 10 S$ entry is paid from bonus first; A wins 3x: 30 S$, all bonus (the entry was all bonus)
 spin([A,B,C,D],10,A);
 assert.equal(ledger.bonus(A),40);assert.equal(ledger.balance(A),200);
 assert.equal(promo.view(A).bonus.offer.wagerLeft,190);
 // losing entries: still bonus first
 spin([A,B,C,D],10,B);assert.equal(ledger.bonus(A),30);
 // wager the rest with cash-only entries until done (19 more after 2)
 for(let i=0;i<18;i++)spin([A,B,C,D],10,B);
 assert.equal(promo.view(A).bonus.offer,null,'offer finished');
 assert.equal(ledger.bonus(A),0);
 // the house booked the grant as a cost
 assert.ok(ledger.balance(A)>=0);
});

test('bonus cash-out is capped at cashCap × the bonus; the rest goes back to the house',()=>{
 const {promo,deposit,spin,ledger,store}=setup({config:parsePromo({firstDeposit:{wager:1,cashCap:2}})});
 promo.optIn(A,'first-deposit',true);deposit(A,50);  // bonus 10, wager 10, cap 20
 for(const u of [B,C,D])deposit(u,100);
 spin([A,B,C,D],10,A,50);   // a 50x hit on a bonus entry: 500 bonus S$, wagering done
 assert.equal(ledger.bonus(A),0);
 assert.equal(ledger.balance(A),50+20,'only 2 × 10 becomes cash');
 const house=store.overview(0).house;
 assert.equal(house,-10+(40-500)+480,'grant cost, the spin, and the 480 over the cap back');
 // the back office draws a bar per day; together they are the same profit
 const days=store.houseDays(0);
 assert.equal(days.reduce((n,d)=>n+d.net,0),house);assert.ok(days.every(d=>Math.abs(d.day-Date.now()/DAY)<2));
 assert.deepEqual(store.houseDays(Date.now()+DAY),[]);
});

test('bonus expires after its days and goes back to the house',()=>{
 const {promo,deposit,ledger,clock}=setup();
 promo.optIn(A,'first-deposit',true);deposit(A,100);
 clock.add(31*DAY);promo.expire();
 assert.equal(ledger.bonus(A),0);assert.equal(promo.view(A).bonus.offer,null);
});

test('linked accounts: never on opposite sides; never at one wheel table with bonus S$; one first-deposit bonus between them',()=>{
 const {promo,deposit}=setup();
 promo.note(A,'ip','203.0.113.7');promo.note(B,'ip','203.0.113.7');
 assert.ok(promo.linked(A,B));assert.ok(!promo.linked(A,C));
 assert.match(promo.canPlay(A,{kind:'classic',opponents:[B]}),/other side/);
 assert.equal(promo.canPlay(A,{kind:'classic',mates:[B],opponents:[C]}),null,'same team is fine');
 assert.equal(promo.canPlay(A,{kind:'spin',mates:[B]}),null,'no bonus at the table');
 promo.optIn(A,'first-deposit',true);deposit(A,100);
 assert.match(promo.canPlay(A,{kind:'spin',mates:[B]}),/linked/);
 promo.optIn(B,'first-deposit',true);deposit(B,100);
 assert.equal(promo.view(B).bonus.balance,0,'B is linked to A, who already had one');
});

test('referrals: new accounts only, linked ones earn nothing, share of the house edge, paid by the host',()=>{
 const {promo,store,deposit,spin,ledger}=setup({config:parsePromo({referral:{on:true}})});
 const code=promo.codeFor(A);
 assert.equal(promo.attach(B,code.toLowerCase(),{isNew:true}),'active');
 assert.equal(promo.attach(C,code,{isNew:false}),null,'an existing account cannot be claimed');
 assert.equal(promo.attach(A,code,{isNew:true}),null,'not yourself');
 promo.note(D,'payout','evm:0xabc');promo.note(A,'payout','evm:0xabc');
 assert.equal(promo.attach(D,code,{isNew:true}),'linked');
 // B's first deposit: B gets the friend bonus (wheel only, wagered once)
 deposit(B,200);assert.equal(ledger.bonus(B),5);
 for(const u of [A,C,D])deposit(u,500);
 // B plays 10 wheel entries of 10: the house expects 10 × 10 × 10% = 10; A earns 20% = 2
 for(let i=0;i<10;i++)spin([A,B,C,D],10,C);
 assert.equal(promo.view(A).referral.open,2);
 // D (linked) played too: nothing for A from D
 const before=ledger.balance(A);
 assert.deepEqual(promo.payReferrals('host'),{total:2,people:1});
 assert.equal(ledger.balance(A),before+2);
 assert.equal(promo.view(A).referral.open,0);assert.equal(promo.view(A).referral.paid,2);
 // a link found later stops the rewards
 promo.note(B,'kyc','docA');promo.note(A,'kyc','docA');
 spin([A,B,C,D],10,C);assert.equal(promo.view(A).referral.open,0);
});

test('a held bonus entry comes back as bonus when the player leaves',()=>{
 const {promo,deposit,ledger}=setup();
 promo.optIn(A,'first-deposit',true);deposit(A,100);
 ledger.hold(A,'t1',25,{useBonus:true});
 assert.equal(ledger.bonus(A),0);assert.equal(ledger.balance(A),95);
 ledger.release(A,'t1');
 assert.equal(ledger.bonus(A),20);assert.equal(ledger.balance(A),100);
});

test('settings are checked',()=>{
 assert.deepEqual(parsePromo({}),JSON.parse(JSON.stringify(DEFAULT_PROMO)));
 assert.throws(()=>parsePromo({firstDeposit:{percent:500}}),/percent/);
 assert.throws(()=>parsePromo({referral:{share:90}}),/share/);
});

test('server: referral link, promo view, back office sees it',async t=>{
 const {build}=await import('./server.mjs');
 const IDS=Array.from({length:3},(_,i)=>'765611980000001'+String(i+1).padStart(2,'0'));
 const app=build({LOCAL_TEST_LOGIN:'yes',PROVIDER_MODE:'mock'});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.server.close());
 const base='http://127.0.0.1:'+app.server.address().port,jar={};
 const req=async(who,path,body,extra='')=>{const r=await fetch(base+path,{method:body?'POST':'GET',redirect:'manual',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:[jar[who],extra].filter(Boolean).join('; ')},body:body?JSON.stringify(body):undefined});
  return {status:r.status,body:r.headers.get('content-type')?.includes('json')?await r.json():null,headers:r.headers};};
 const login=async(who,extra)=>{const r=await req(who,'/api/test-login',{id:who},extra);jar[who]=r.headers.getSetCookie()[0].split(';')[0];return r;};
 const [host,friend,other]=IDS;
 await login(host);
 // the referral program is off by default; the host switches it on
 assert.equal((await req(host,'/api/promo')).body.referral,null);
 assert.equal((await req(host,'/api/admin/promo',{config:{referral:{on:true}}})).status,200);
 const code=(await req(host,'/api/promo')).body.referral.code;
 // the link stores the code, then the friend signs in for the first time
 const link=await req(null,'/r/'+code);
 assert.equal(link.status,303);
 const refCookie=link.headers.getSetCookie()[0].split(';')[0];
 assert.match(refCookie,new RegExp('sc_ref='+code));
 await login(friend,refCookie);
 assert.equal((await req(host,'/api/promo')).body.referral.friends,1);
 // the host's back office lists the referral (local run: no code needed)
 const admin=(await req(host,'/api/admin/promo')).body;
 assert.equal(admin.referrals.length,1);
});

test('deposit wheel: off by default; a spin per deposit of S$10+, at most maxPerDay a day; the prize is bonus S$',()=>{
 assert.equal(parsePromo({}).depositWheel.on,false);
 assert.throws(()=>parsePromo({depositWheel:{prizes:'5'}}),/2 to 12 prizes/);
 assert.throws(()=>parsePromo({depositWheel:{prizes:'5:1,x:2'}}),/amount:weight/);
 const {promo,deposit,ledger,clock}=setup({config:parsePromo({depositWheel:{on:true,minDeposit:10,maxPerDay:2,prizes:'4:1,4:1'}})});
 deposit(A,9);
 assert.equal(promo.view(A).depositWheel.spins,0,'under the smallest deposit');
 assert.throws(()=>promo.spin(A),/No spins left/);
 deposit(A,10);deposit(A,50);deposit(A,20);
 assert.equal(promo.view(A).depositWheel.spins,2,'two a day');
 const r=promo.spin(A);
 assert.equal(r.prize,4);assert.ok([0,1].includes(r.segment));
 assert.equal(ledger.bonus(A),4,'prize is bonus S$');
 assert.equal(r.view.bonus.offer.wagerTotal,4*5,'wagered 5x by default');
 promo.spin(A);assert.equal(ledger.bonus(A),8);
 assert.throws(()=>promo.spin(A),/No spins left/);
 clock.add(DAY+1);deposit(A,10);
 assert.equal(promo.view(A).depositWheel.spins,1,'a new day, a new spin');
 clock.add(8*DAY);assert.equal(promo.view(A).depositWheel.spins,0,'unused spins expire');
});

test('daily bonus: one pick of three packs every 24 hours; the prize (cents) goes straight to bonus; linked accounts share the pick',()=>{
 assert.equal(parsePromo({}).daily.on,true);
 const DAYMS=24*3600e3;
 const {promo,deposit,ledger,clock,spin}=setup({config:parsePromo({daily:{prizes:'40:1,40:1'}})});
 assert.equal(promo.view(A).daily.needsDeposit,true);
 assert.throws(()=>promo.openPack(A),/Top up first/);
 deposit(A,10);
 assert.throws(()=>promo.openPack(A,3),/Pick pack/);
 let r=promo.openPack(A,2);
 assert.equal(r.choice,2);assert.equal(r.packs.length,3,'all three packs are shown');assert.equal(r.packs[2],r.cents,'the picked pack shows the prize');
 assert.equal(r.cents,40);assert.equal(ledger.bonus(A),0.4,'$0.40 straight to bonus');
 assert.equal(r.view.bonus.offer.wagerTotal,1.2,'wagered 3x, to the cent');
 assert.ok(r.view.daily.nextAt>clock.now());
 assert.throws(()=>promo.openPack(A,0),/next pack opens in 24 h/,'one pick a day, whichever pack');
 clock.add(DAYMS);promo.openPack(A,0);clock.add(DAYMS);promo.openPack(A,1);
 assert.equal(ledger.bonus(A),1.2);
 // bonus pays entries in whole dollars only, so cash stays whole
 assert.equal(ledger.available(A,true),10+1);
 for(const p of [B,C,D])deposit(p,10);
 spin([A,B,C,D],5,B);
 assert.equal(ledger.bonus(A),0.2,'$1 of bonus paid the entry, 20 cents stay');assert.equal(ledger.balance(A),6);
 assert.equal(promo.view(A).bonus.offer,null,'wagering done');
 // a linked account shares the day's pick
 promo.note(A,'ip','10.0.0.9');promo.note(B,'ip','10.0.0.9');
 clock.add(DAYMS);promo.openPack(B,1);assert.throws(()=>promo.openPack(A,1),/next pack/);
 // switched to everyone: no deposit needed
 const open=setup({config:parsePromo({daily:{depositedOnly:false}})});
 assert.ok(open.promo.openPack(C).cents>=5);
});
