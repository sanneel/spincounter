// Promotions: the deposit wheel, referrals and bonus S$ (promotions.mjs, store.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from './store.mjs';
import {makePromotions,parsePromo,savedPromo,DEFAULT_PROMO} from './promotions.mjs';

const A='76561198000000201',B='76561198000000202',C='76561198000000203',D='76561198000000204';
const DAY=24*3600e3;
function setup({config=parsePromo({firstDeposit:{on:true}}),creator}={}){
 const store=openStore(':memory:',{startBalance:0,log:{log(){}}});
 let t=Date.UTC(2026,11,14,12);
 const clock={now:()=>t,add:ms=>{t+=ms;}};
 const promo=makePromotions({store,salt:'x'.repeat(24),config:()=>config,now:clock.now,creator});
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
 const {promo,deposit,spin,ledger,store}=setup({config:parsePromo({firstDeposit:{on:true,wager:1,cashCap:2}})});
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

test('deposit wheel: a deposit of S$20+ earns a spin once it was played on SpinCounter; the prize is a percent of it',()=>{
 assert.equal(parsePromo({}).depositWheel.on,true);
 assert.throws(()=>parsePromo({depositWheel:{prizes:'5'}}),/2 to 12 prizes/);
 assert.throws(()=>parsePromo({depositWheel:{prizes:'5:1,x:2'}}),/amount:weight/);
 assert.throws(()=>parsePromo({depositWheel:{prizes:'5:1,101:2'}}),/percent of the deposit/);
 const {promo,deposit,spin,ledger,clock}=setup({config:parsePromo({depositWheel:{prizes:'6:1,6:1'}})});
 const w=()=>promo.view(A).depositWheel;
 for(const u of [B,C,D])deposit(u,5000);
 deposit(A,19);assert.equal(w().playing,null,'under the smallest deposit');
 deposit(A,50);
 assert.equal(w().spins,0);assert.deepEqual([w().playing.deposit,w().playing.left],[50,50]);
 assert.throws(()=>promo.spin(A),/play it once/,'a deposit alone is not enough');
 promo.onResult({tableId:'x',kind:'classic',format:'1v1',stake:50,players:[A,B],winners:[A]},0.1);
 assert.equal(w().playing.left,50,'1v1 does not count');
 for(let i=0;i<4;i++)spin([A,B,C,D],10,B);
 assert.equal(w().playing.left,10);assert.equal(w().spins,0);
 // the rest of an entry goes to the next deposit
 deposit(A,150);spin([A,B,C,D],25,A);
 assert.equal(w().spins,1);assert.equal(w().of,50);assert.deepEqual([w().playing.deposit,w().playing.left],[150,135]);
 const r=promo.spin(A);
 assert.equal(r.prize,3,'6% of 50');assert.ok([0,1].includes(r.segment));
 assert.equal(ledger.bonus(A),3,'the prize is bonus S$');assert.equal(r.view.bonus.offer.wagerTotal,3,'wagered once');
 assert.throws(()=>promo.spin(A),/No spins left/);
 const cash=ledger.balance(A);spin([A,B,C,D],10,A);
 assert.equal(ledger.bonus(A),0);assert.equal(ledger.balance(A),cash-7+30,'played once, the bonus part of the win is cash too');
 // 100 of a larger deposit counts
 for(let i=0;i<5;i++)spin([A,B,C,D],25,B);
 assert.equal(w().of,100);assert.equal(promo.spin(A).prize,6);
});

test('deposit wheel: maxPerDay, unplayed deposits expire, a ready spin keeps a week, prizes with cents',()=>{
 const {promo,deposit,spin,ledger,clock}=setup({config:parsePromo({depositWheel:{maxPerDay:2,prizes:'2:1,2:1'}})});
 const w=()=>promo.view(A).depositWheel;
 for(const u of [B,C,D])deposit(u,5000);
 deposit(A,25);deposit(A,25);deposit(A,25);
 for(let i=0;i<3;i++)spin([A,B,C,D],25,A);
 assert.equal(w().spins,2,'two a day');assert.equal(w().playing,null);
 assert.equal(promo.spin(A).prize,.5);assert.equal(ledger.bonus(A),.5);assert.deepEqual(w().last.map(x=>x.prize),[.5]);
 clock.add(2*DAY);deposit(A,30);
 clock.add(29*DAY);spin([A,B,C,D],30,B);assert.equal(w().spins,1,'the first one left has expired, this one was played in time');
 clock.add(6*DAY);assert.equal(w().spins,1,'ready on day 29 of 30, and still there 6 days later');
 clock.add(2*DAY);assert.equal(w().spins,0);
 deposit(A,25);clock.add(31*DAY);spin([A,B,C,D],25,B);assert.equal(w().spins,0,'not played in time');
});

test('the prizes give back 4.5% on average; the wheel, the daily bonus and the code are on, the first-deposit bonus and referrals off',()=>{
 const d=DEFAULT_PROMO,avg=text=>{const p=text.split(',').map(x=>x.split(':').map(Number));return p.reduce((n,[a,b])=>n+a*b,0)/p.reduce((n,[,b])=>n+b,0);};
 assert.equal(avg(d.depositWheel.prizes),4.5);assert.equal(avg(d.daily.prizes),2.2);
 assert.deepEqual([d.depositWheel.on,d.creator.on,d.daily.on,d.firstDeposit.on,d.referral.on],[true,true,true,false,false]);
 assert.equal(d.creator.percent*d.creator.wager,100,'the code bonus is done when the deposit was played once');
});

test('settings saved when wheel prizes were dollars are replaced by the new offers; later ones are kept',()=>{
 const old={firstDeposit:{on:true,percent:20},depositWheel:{on:false,prizes:'1:50,10:4,2:25,50:1,3:12,5:8'},daily:{prizes:'5:45,10:30'}};
 assert.deepEqual(savedPromo(old),parsePromo({}));
 const now=parsePromo({depositWheel:{on:false},referral:{on:true}});
 assert.deepEqual(savedPromo(JSON.parse(JSON.stringify(now))),now);
});

test('creator code: 5% of the first deposit as bonus, cash once the deposit was played; once per person; no friend bonus with it',()=>{
 const used=new Map([[A,{partner:D,code:'CLIPS'}],[B,{partner:D,code:'CLIPS'}]]);
 const {promo,deposit,spin,ledger}=setup({config:parsePromo({referral:{on:true}}),creator:u=>used.get(u)??null});
 assert.equal(promo.view(A).creator.code,'CLIPS');assert.ok(promo.canUseCode(A));
 assert.equal(promo.attach(A,promo.codeFor(C),{isNew:true}),null,'a friend’s link after a creator’s code');
 deposit(A,50);
 assert.equal(ledger.bonus(A),2.5);assert.equal(promo.view(A).bonus.offer.wagerTotal,50);
 assert.equal(promo.canUseCode(A),false);
 deposit(A,50);assert.equal(ledger.bonus(A),2.5,'the first deposit only');
 promo.note(A,'ip','203.0.113.9');promo.note(B,'ip','203.0.113.9');
 deposit(B,50);assert.equal(ledger.bonus(B),0,'a linked account already had it');
 deposit(C,2000);assert.equal(ledger.bonus(C),0,'no code');
 const big=setup({creator:()=>({partner:D,code:'CLIPS'})});big.deposit(C,5000);assert.equal(big.ledger.bonus(C),50,'the cap');
});

test('small bonuses add up: a finished or expired offer leaves the bonus that was already cleared',()=>{
 const {promo,deposit,spin,ledger,clock}=setup({config:parsePromo({daily:{prizes:'40:1,40:1'}})});
 for(const u of [A,B,C,D])deposit(u,1000);
 for(let i=1;i<=2;i++){promo.openPack(A,0);spin([A,B,C,D],5,B);assert.equal(ledger.bonus(A),.4*i);clock.add(DAY);}
 promo.openPack(A,0);assert.equal(ledger.bonus(A),1.2);
 clock.add(8*DAY);promo.expire();
 assert.equal(ledger.bonus(A),.8,'only the unplayed 40 cents expire');
 promo.openPack(A,0);promo.voidOffer(A,'test','host');assert.equal(ledger.bonus(A),0,'the host voids all of it');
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
 assert.ok(open.promo.openPack(C).cents>=1);
});
