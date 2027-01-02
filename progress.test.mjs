// Weekly missions, ranks and the free cases they give (progress.mjs, packs.mjs).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openStore} from './store.mjs';
import {parsePacks,makePacks} from './packs.mjs';
import {fixtureSupplier} from './csboard.mjs';
import {parsePromo} from './promotions.mjs';
import {makeProgress,weekOf,weekStart,RANKS,WEEKS} from './progress.mjs';
import {build} from './server.mjs';

const [A,B,C,D]=['1','2','3','4'].map(x=>'7656119800000020'+x),DAY=24*3600e3;
const RAW=JSON.parse(readFileSync(new URL('./packs.json',import.meta.url),'utf8')),CASES=parsePacks(RAW);
function setup(t,raw={}){
 const store=openStore(':memory:',{startBalance:0,log:{log(){}}});t.after(()=>store.close());
 let at=weekStart(2960)+DAY,config=parsePromo(raw),n=0;
 const progress=makeProgress({store,cases:CASES,config:()=>config,now:()=>at});
 const match=r=>progress.onResult({tableId:'t'+(++n),players:[A,B],winners:[A],...r},.14);
 const spin=(stake,winner=A)=>match({kind:'spin',format:'1v1',stake,pot:stake*4,prize:stake*2,players:[A,B,C,D],winners:[winner]});
 const duel=(stake,winner=A,more)=>match({kind:'classic',format:'1v1',stake,pot:stake*2,prize:Math.round(stake*1.8),winners:[winner],...more});
 return {store,progress,spin,duel,match,set:raw=>{config=parsePromo(raw);},to:week=>{at=weekStart(week)+DAY;},me:(u=A)=>progress.view(u)};
}

test('weeks start on Monday 00:00 UTC',()=>{
 const monday=Date.UTC(2027,0,4);
 assert.equal(weekStart(weekOf(monday)),monday);assert.equal(weekOf(monday-1),weekOf(monday)-1);assert.equal(weekOf(monday+7*DAY-1),weekOf(monday));
});

test('all three missions give one free case a week, and the next week starts from zero',t=>{
 const {progress,spin,me,to}=setup(t,{ranks:{on:false}});assert.equal(WEEKS.length,4);
 to(2960);assert.deepEqual(me().missions.list.map(x=>[x.n,x.goal]),[[0,50],[0,4],[0,2]]);
 for(let i=0;i<3;i++)spin(10);
 assert.deepEqual(me().missions.list.map(x=>x.n),[30,3,2]);assert.deepEqual(progress.left(A),{});
 spin(20,B);assert.ok(me().missions.done);assert.deepEqual(progress.left(A),{recruit:1});
 assert.equal(me(B).missions.done,false,'B won once only');assert.deepEqual(progress.left(B),{});
 for(let i=0;i<5;i++)spin(10);assert.deepEqual(progress.left(A),{recruit:1},'once a week');
 to(2961);assert.deepEqual(me().missions.list.map(x=>x.n),[0,0,0]);assert.deepEqual(progress.left(A),{recruit:1},'an earned case stays');
});

test('a streak starts again after a loss',t=>{
 const {duel,me,to}=setup(t);to(2962);const streak=()=>me().missions.list[1].n;
 duel(5);assert.equal(streak(),1);duel(5,B);assert.equal(streak(),0);duel(5);duel(5);assert.equal(streak(),2);duel(5,B);assert.equal(streak(),2,'done stays done');
});

test('nothing counts where the house earned nothing: challenges, demo matches, no commission, small entries, bots',t=>{
 const {progress,duel,match,me}=setup(t);
 duel(500,A,{private:true});duel(500,A,{pot:1000,prize:1000});duel(500,A,{tableId:'demo-1'});
 assert.equal(me().ranks.xp,0);assert.ok(me().missions.list.every(x=>x.n===0));
 duel(1);assert.equal(me().missions.list[0].n,0,'under the smallest entry');assert.equal(me().ranks.xp,0,'1 SD pays out whole');
 match({kind:'spin',format:'1v1',stake:5,pot:20,prize:10,players:[A,'bot-1'],winners:['bot-1']});
 assert.equal(progress.view('bot-1').ranks.xp,0);assert.equal(me().ranks.xp,70);
});

test('a rank gives its case once, and all ranks together never give back more than the share',t=>{
 const {store,progress,spin,me,set}=setup(t,{missions:{on:false}}),list=me().ranks.list;
 assert.equal(list.length,18);assert.equal(list[1].need,1000,'a case of 2 SD at 20% is 10 SD the house kept');
 list.forEach((x,i)=>{const paid=list.slice(0,i+1).reduce((n,y)=>n+(y.case?.price||0),0);assert.ok(paid*100<=x.need*.2+1e-9,x.name);});
 spin(71);assert.equal(me().ranks.xp,994);assert.deepEqual(progress.left(A),{});
 spin(1,B);assert.equal(me().ranks.rank,1);assert.deepEqual(progress.left(A),{recruit:1},'a lost match counts too');
 spin(400);assert.equal(me().ranks.rank,5);assert.deepEqual(progress.left(A),{recruit:4,frost:1},'every rank on the way');
 // a smaller share later does not take ranks away, a bigger one does not pay them again
 set({missions:{on:false},ranks:{share:5}});spin(1);assert.equal(me().ranks.rank,5);
 set({missions:{on:false},ranks:{share:20}});spin(1);assert.deepEqual(progress.left(A),{recruit:4,frost:1});
 for(let i=0;i<60;i++)spin(1000);assert.equal(me().ranks.rank,RANKS.length-1);
 assert.equal(store.money.db.prepare('SELECT COUNT(*) AS n FROM free_cases WHERE user=?').get(A).n,RANKS.length-1);
});

test('switched off in the back office: no progress, no cases',t=>{
 const {progress,spin,me}=setup(t,{missions:{on:false},ranks:{on:false}});
 for(let i=0;i<10;i++)spin(500);
 assert.deepEqual(progress.left(A),{});assert.equal(me().missions.on,false);assert.equal(me().ranks.on,false);assert.equal(me().ranks.xp,0);
});

test('a free case opens once, costs nothing and never falls back to the balance',async t=>{
 const {store,progress,spin}=setup(t),{tx,credit,db}=store.money;
 const packs=makePacks({store,packs:CASES,free:progress,supplier:fixtureSupplier(RAW)});await packs.refresh();
 const open=(pack,more)=>{const v=packs.view(A);return packs.open(A,{pack,rev:v.packs.find(p=>p.id===pack).rev,next:v.next,gift:true,...more});};
 tx(()=>credit(A,100,'test'));
 assert.throws(()=>open('recruit'),/no free Recruit case/);
 spin(75);assert.deepEqual(packs.view(A).free,{recruit:1});
 assert.throws(()=>open('tiger'),{code:409});assert.throws(()=>open('recruit',{count:2}),/one at a time/);
 const next=packs.view(A).next,r=open('recruit');
 assert.equal(r.skins.length,1);assert.equal(store.ledger.balance(A),100);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='pack'").get().n,0);
 assert.notEqual(r.next,next);assert.deepEqual(packs.view(A).free,{});
 assert.throws(()=>open('recruit'),{code:409});assert.equal(packs.view(A).skins.length,1);
 packs.sell(A,r.skins[0].id);assert.equal(store.ledger.balance(A),100+r.skins[0].value);
});

test('server: progress is in /api/promo for everyone; without cases there are no missions',async t=>{
 const run=async env=>{const app=build({LOCAL_TEST_LOGIN:'yes',...env});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});return 'http://127.0.0.1:'+app.server.address().port;};
 const on=await (await fetch(await run({})+'/api/promo')).json();
 assert.equal(on.signedIn,false);assert.equal(on.missions.list.length,3);assert.deepEqual(on.free,{});assert.equal(on.ranks.perDollar.duel,10);
 const off=await run({SKIN_PACKS:'no'}),b=await (await fetch(off+'/api/promo')).json();
 assert.equal(b.missions,undefined);assert.equal((await fetch(off+'/api/drops')).status,404);
 // the page itself says so, so the links to cases do not flash before the script asks
 const links=async url=>(await (await fetch(url)).text()).match(/<[^>]* data-cases[^>]*>/g),hidden=await links(off),shown=await links(await run({}));
 assert.ok(shown.length>3);assert.equal(hidden.length,shown.length);
 assert.ok(hidden.every(x=>/ hidden>$/.test(x)));assert.ok(shown.every(x=>!/ hidden/.test(x)));
});
