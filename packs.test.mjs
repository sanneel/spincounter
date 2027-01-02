import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from './store.mjs';
import {seedHash} from './wheel.mjs';
import {readFileSync,existsSync} from 'node:fs';
import {build} from './server.mjs';
import {makeCsboard,fixtureSupplier} from './csboard.mjs';
import {parsePacks,makePacks,chancesFor,fitCase,mostCents,draw,drawName,parseTradeUrl,CHANCE_TOTAL} from './packs.mjs';

const quiet={log(){},error(){},warn(){}},ME='76561198000000101',URL_ME='https://steamcommunity.com/tradeoffer/new/?partner=39734373&token=abcd-123';
const list=[['Knife',24000],['Sniper',3450],['Rifle',1420],['Smg',610],['Pistol',250]];
const PACK=[{id:'tiger',name:'Tiger',price:10,skins:list.map(([name])=>({name,image:'/x.webp',rarity:'red'}))}];

async function setup(t,{delivery=false,supplier={},canOpen,playerKey}={}){
 const store=openStore(':memory:',{log:quiet});t.after(()=>store.close());
 const prices=new Map(list),calls=[];
 const packs=makePacks({store,packs:PACK,delivery,canOpen,playerKey,log:quiet,supplier:{prices:async()=>prices,buy:async o=>{calls.push(o);return {id:'o1',cents:1400};},order:async()=>({status:'sent',cents:1400}),...supplier}});
 await packs.refresh();
 const open=(user=ME,count)=>{const v=packs.view(user),r=packs.open(user,{pack:'tiger',rev:v.packs[0].rev,next:v.next,count});return {...r,skin:r.skins[0]};};
 const total=user=>store.money.db.prepare('SELECT SUM(amount) AS n FROM ledger WHERE user=?').get(user).n;
 return {store,packs,prices,calls,open,total};
}

test('a pack gives back 90% on average and dearer skins are rarer',()=>{
 for(const [values,price] of [[[240,34,14,6,2],10],[[900,120,40,18,7,3],20],[[5000,700,150,60,30],100]]){
  const c=chancesFor(values,price);
  assert.equal(c.reduce((a,b)=>a+b,0),CHANCE_TOTAL);
  assert.ok(Math.abs(c.reduce((n,x,i)=>n+x*values[i],0)/CHANCE_TOTAL/price-.9)<.005);
  assert.deepEqual([...c].sort((a,b)=>a-b),c);
 }
 assert.equal(chancesFor([12,11,10],10),null);assert.equal(chancesFor([3,2,1],10),null);
});

test('opening takes the price once, keeps the skin and can be checked afterwards',async t=>{
 const {store,packs,open,total}=await setup(t),before=packs.view(ME),r=open();
 assert.equal(store.ledger.balance(ME),990);assert.equal(total(ME),990);assert.equal(total('#house'),10);
 assert.equal(seedHash(r.proof.seed),before.next);assert.notEqual(r.next,before.next);
 assert.equal(draw(before.packs[0].skins,r.proof.seed,'tiger').skin.name,r.skin.name);
 assert.throws(()=>packs.open(ME,{pack:'tiger',rev:before.packs[0].rev,next:before.next}),{code:409});
 assert.equal(store.ledger.balance(ME),990);assert.equal(packs.view(ME).skins.length,1);
});

test('several cases at once: one seed, one payment each, all or nothing',async t=>{
 const {store,packs,open,total}=await setup(t),before=packs.view(ME),r=open(ME,5);
 assert.equal(r.skins.length,5);assert.equal(store.ledger.balance(ME),950);assert.equal(total(ME),950);assert.equal(total('#house'),50);
 assert.equal(seedHash(r.proof.seed),before.next);
 r.skins.forEach((s,i)=>{const d=draw(before.packs[0].skins,r.proof.seed,drawName('tiger',i));assert.equal(d.skin.name,s.name);assert.equal(d.roll,r.proof.rolls[i]);});
 assert.equal(new Set(r.proof.rolls).size,5,'each case has its own number');
 for(const n of [0,6,1.5,'2',-1,null])assert.throws(()=>open(ME,n),{code:400});
 store.money.tx(()=>store.money.credit(ME,-911,'test'));
 assert.throws(()=>open(ME,4),/Not enough SD/);assert.equal(store.ledger.balance(ME),39);assert.equal(packs.view(ME).skins.length,5);
 assert.throws(()=>packs.open(ME,{pack:'tiger',rev:before.packs[0].rev,next:packs.view(ME).next,gift:true}),{code:400});
});

test('selling a list sells all of it or nothing',async t=>{
 const {store,packs,open}=await setup(t),{skins}=open(ME,3),ids=skins.map(s=>s.id),value=skins.reduce((n,s)=>n+s.value,0),other=open('76561198000000102').skin.id;
 assert.throws(()=>packs.sell(ME,[...ids,other]),{code:404});assert.throws(()=>packs.sell(ME,[]),{code:400});
 assert.equal(store.ledger.balance(ME),970);
 assert.deepEqual(packs.sell(ME,[...ids,ids[0]]),{value});assert.equal(store.ledger.balance(ME),970+value,'a skin named twice is paid once');
 assert.throws(()=>packs.sell(ME,ids),/already sold/);assert.equal(store.ledger.balance(ME),970+value);
});

test('the latest wins show a name and a key, never a SteamID or a skin id',async t=>{
 const {store,packs,open}=await setup(t,{playerKey:()=>'KEY'});
 const r=open(ME,2);open('76561198000000102');
 const d=packs.drops();assert.equal(d.length,3);assert.deepEqual(Object.keys(d[0]).sort(),['at','id','image','key','name','pack','player','rarity','value']);
 const text=JSON.stringify(packs.view(null));assert.doesNotMatch(text,/7656119\d{10}/);for(const s of r.skins)assert.ok(!text.includes(s.id));
});

test('chances that moved are shown before anything is paid',async t=>{
 const {store,packs,prices}=await setup(t),v=packs.view(ME);
 prices.set('Knife',30000);await packs.refresh();
 assert.throws(()=>packs.open(ME,{pack:'tiger',rev:v.packs[0].rev,next:v.next}),/prices have just changed/);
 assert.equal(store.ledger.balance(ME),1000);
});

test('a case for 10 cents: cents are paid, kept and sold back exactly',async t=>{
 const store=openStore(':memory:',{log:quiet,startBalance:0});t.after(()=>store.close());
 const cents=new Map([['Gold',207],['Blue',29],['Grey',7],['Sand',3]]),skins=[...cents.keys()].map(name=>({name,image:'/x.webp',rarity:'Mil-Spec'}));
 const packs=makePacks({store,log:quiet,packs:parsePacks([{id:'penny',name:'Penny',price:.1,category:'budget',skins}]),supplier:{prices:async()=>cents}});
 await packs.refresh();store.money.tx(()=>store.money.credit(ME,1,'test'));
 const go=count=>{const v=packs.view(ME);return packs.open(ME,{pack:'penny',rev:v.packs[0].rev,next:v.next,count});};
 assert.equal(packs.view(ME).packs[0].category,'budget');assert.ok(Math.abs(packs.view(ME).packs[0].average-.09)<.0005);
 // 3 × 0.10 is 0.30000000000000004 for the computer: a player with 0.30 left can still open three
 go(5);go(2);assert.equal(store.ledger.balance(ME),.3);go(3);assert.equal(store.ledger.balance(ME),0);
 assert.throws(()=>go(1),/Not enough SD/);
 const mine=packs.view(ME).skins,value=mine.reduce((n,s)=>n+Math.round(s.value*100),0)/100;assert.equal(mine.length,10);
 assert.deepEqual(packs.sell(ME,mine.map(s=>s.id)),{value});assert.equal(store.ledger.balance(ME),value);
 const sum=user=>Math.round(store.money.db.prepare('SELECT SUM(amount) AS n FROM ledger WHERE user=?').get(user).n*100)/100;
 assert.equal(sum(ME),value);assert.equal(sum('#house'),Math.round((1-value)*100)/100);
 for(const price of [.05,.125,'1',0])assert.throws(()=>parsePacks([{...PACK[0],price}]),/price/);
 assert.throws(()=>parsePacks([{...PACK[0],category:'other'}]),/category/);
 assert.equal(mostCents(.03),6);assert.equal(mostCents(100),10500);
});

test('chances follow the prices, and a skin CSBoard no longer has leaves the case',async t=>{
 const {packs,prices}=await setup(t),look=()=>packs.view(ME).packs[0],back=p=>p.skins.reduce((n,s)=>n+s.value*s.chance,0)/CHANCE_TOTAL;
 const before=look(),chance=(p,name)=>p.skins.find(s=>s.name===name)?.chance;
 prices.set('Sniper',6900);await packs.refresh();
 assert.ok(chance(look(),'Sniper')<chance(before,'Sniper'),'dearer, so rarer');assert.ok(Math.abs(back(look())-9)<.01);
 prices.delete('Smg');await packs.refresh();
 assert.deepEqual(look().skins.map(s=>s.name),['Knife','Sniper','Rifle','Pistol']);assert.ok(Math.abs(back(look())-9)<.01);
 prices.set('Smg',610);await packs.refresh();assert.equal(look().skins.length,5,'it comes back with its price');
 prices.set('Knife',9e9);await packs.refresh();
 assert.equal(chance(look(),'Knife'),undefined,'too dear for any chance');assert.ok(Math.abs(back(look())-9)<.01);
 for(const n of ['Rifle','Smg','Pistol'])prices.delete(n);await packs.refresh();assert.equal(packs.view(ME).packs.length,0);
});

test('a limited case opens until its last second and its skins stay',async t=>{
 const store=openStore(':memory:',{log:quiet});t.after(()=>store.close());
 let now=1000,asked=[];const limited=parsePacks([...PACK,{...PACK[0],id:'santa',name:'Santa',until:'1970-01-01T00:00:05Z'}]);
 const packs=makePacks({store,packs:limited,now:()=>now,log:quiet,supplier:{prices:async names=>{asked=names;return new Map(list);}}});
 await packs.refresh();
 const go=()=>{const v=packs.view(ME);return packs.open(ME,{pack:'santa',rev:v.packs[0].rev,next:v.next});};
 assert.deepEqual(packs.view(ME).packs.map(p=>[p.id,p.until]),[['tiger',null],['santa',5000]]);assert.equal(packs.view(ME).now,1000);
 now=4999;const won=go().skins[0];assert.equal(store.ledger.balance(ME),990);
 now=5000;assert.throws(go,/has ended/);assert.equal(store.ledger.balance(ME),990);
 assert.deepEqual(packs.view(ME).packs.map(p=>p.id),['tiger']);
 packs.sell(ME,won.id);assert.equal(store.ledger.balance(ME),990+won.value);
 assert.throws(()=>parsePacks([{...PACK[0],until:'soon'}]),/until/);
});

test('no SD, no pack; a banned account opens nothing',async t=>{
 const {store,open}=await setup(t);
 store.money.tx(()=>store.money.credit(ME,-995,'test'));
 assert.throws(()=>open(),/Not enough SD/);
 const b=await setup(t,{canOpen:()=>'banned'});assert.throws(()=>b.open(),{code:403});
});

test('a skin sells once, for the value shown, and only by its owner',async t=>{
 const {store,packs,open,total}=await setup(t),{skin}=open();
 assert.throws(()=>packs.sell('76561198000000102',skin.id),{code:404});
 packs.sell(ME,skin.id);assert.throws(()=>packs.sell(ME,skin.id),/already sold/);
 assert.equal(store.ledger.balance(ME),990+skin.value);assert.equal(total('#house'),10-skin.value);
});

test('sending to Steam: own trade link only, an operator yes, bought once, no selling meanwhile',async t=>{
 assert.throws(()=>parseTradeUrl(URL_ME.replace('39734373','39734374'),ME),/another Steam account/);
 assert.throws(()=>parseTradeUrl('https://evil.example/?partner=39734373&token=abcd-123',ME),{code:400});
 const off=await setup(t);assert.throws(()=>off.packs.send(ME,off.open().skin.id,URL_ME),/not open yet/);
 const {packs,open,calls}=await setup(t,{delivery:true}),{skin}=open();
 packs.send(ME,skin.id,URL_ME);
 assert.throws(()=>packs.sell(ME,skin.id),/on its way/);
 await packs.approve(skin.id);await assert.rejects(packs.approve(skin.id),{code:409});
 assert.equal(calls.length,1);assert.equal(calls[0].ref,skin.id);assert.equal(calls[0].tradeUrl,URL_ME);
 assert.equal(calls[0].maxCents,mostCents(skin.value));
 assert.throws(()=>packs.cancelSend(ME,skin.id),/Too late/);
 await packs.tick();assert.equal(packs.view(ME).skins.length,0);
 assert.throws(()=>packs.sell(ME,skin.id),{code:409});
});

test('a refused order gives the skin back; an unclear one is never handed back early',async t=>{
 const refused=await setup(t,{delivery:true,supplier:{buy:async()=>{throw Object.assign(new Error('no stock'),{refused:true});}}});
 let s=refused.open().skin;refused.packs.send(ME,s.id,URL_ME);await assert.rejects(refused.packs.approve(s.id),{code:409});
 assert.equal(refused.packs.view(ME).skins[0].status,'owned');
 const lost=await setup(t,{delivery:true,supplier:{buy:async()=>{throw new Error('timeout');},order:async()=>({status:'sending'})}});
 s=lost.open().skin;lost.packs.send(ME,s.id,URL_ME);await assert.rejects(lost.packs.approve(s.id),{code:502});
 await lost.packs.tick();assert.equal(lost.packs.view(ME).skins[0].status,'sending');
 assert.throws(()=>lost.packs.sell(ME,s.id),{code:409});
});

test('an order the supplier never got can be given back, but not early and not if it exists',async t=>{
 let found=true;
 const {store,packs,open}=await setup(t,{delivery:true,supplier:{buy:async()=>{throw new Error('timeout');},order:async()=>({found,status:'sending'})}}),{skin}=open();
 packs.send(ME,skin.id,URL_ME);await assert.rejects(packs.approve(skin.id),{code:502});
 found=false;await assert.rejects(packs.release(skin.id),/Wait an hour/);
 store.money.db.prepare('UPDATE skins SET updated=0').run();
 found=true;await assert.rejects(packs.release(skin.id),/has this order/);
 found=false;await packs.release(skin.id);assert.equal(packs.view(ME).skins[0].status,'owned');
});

test('csboard: over the limit it waits as long as it is told, and every skin still gets its price',async()=>{
 let asked=0;const slept=[];
 const fetcher=async url=>{const name=new URL(url).searchParams.get('name');
  return ++asked===2?new Response('{"code":"rate_limit_exceeded"}',{status:429,headers:{'retry-after':'23'}}):Response.json({items:[{market_hash_name:name,tradable:true,price_usd:1.5}]});};
 const got=await makeCsboard({key:'k',fetcher,sleep:async ms=>{slept.push(ms);}}).prices(['a','b','c','d','e','f','g']);
 assert.equal(got.size,7);assert.equal(asked,8);assert.deepEqual(slept,[23000]);
});

test('packs.json: every lasting case but the two first 10 SD ones has a price of its own',()=>{
 const raw=JSON.parse(readFileSync(new URL('./packs.json',import.meta.url),'utf8')).filter(p=>!p.until&&p.id!=='breach');
 assert.equal(new Set(raw.map(p=>p.price)).size,raw.length);
});

test('packs.json: real names, a picture for each, and chances that work at the saved prices',async()=>{
 const raw=JSON.parse(readFileSync(new URL('./packs.json',import.meta.url),'utf8')),prices=fixtureSupplier(raw);
 for(const p of parsePacks(raw)){
  const cents=await prices.prices(p.skins.map(s=>s.name));
  const list=fitCase(p.skins.map(s=>({...s,value:cents.get(s.name)/100})),p.price);assert.equal(list?.length,p.skins.length,p.id);
  assert.ok(Math.abs(list.reduce((n,s)=>n+s.value*s.chance,0)/CHANCE_TOTAL/p.price-.9)<.001,p.id);
  for(const f of [...p.skins.map(s=>s.image),'/assets/cases/'+p.id+'.webp','/assets/cases/'+p.id+'-sm.avif'])assert.ok(existsSync(new URL('./public'+f,import.meta.url)),f);
 }
});

function board(routes,key='csb_pub_test'){
 const calls=[],fetcher=async(url,o={})=>{
  const u=new URL(url),route=(o.method||'GET')+' '+u.pathname.replace('/v1','');calls.push({route,url:u,...o,body:o.body?JSON.parse(o.body):null});
  const [status,data]=await routes[route]();return new Response(JSON.stringify(data),{status});
 };
 return {calls,csb:makeCsboard({key,fetcher})};
}
const LISTING={id:'itm_1',market_hash_name:'Rifle',price_usd:14.1,tradable:true},ORDER={ref:'skin-1',name:'Rifle',maxCents:1499,tradeUrl:URL_ME};

test('CSBoard prices come without a key and are asked for once a minute at most',async()=>{
 const {csb,calls}=board({'GET /public/prices':()=>[200,{appId:730,currency:'USD',items:{Rifle:14.2,Broken:'x'}}]},null);
 assert.deepEqual([...await csb.prices(['Rifle','Broken','Missing','constructor'])],[['Rifle',1420]]);await csb.prices(['Rifle']);
 assert.equal(calls.length,1);assert.equal(calls[0].headers?.authorization,undefined);
});

test('with a key, prices are what can be bought right now, and the free feed is the fallback',async()=>{
 let status=200;
 const fetcher=async url=>{
  const u=new URL(url);
  if(u.pathname.endsWith('/public/prices'))return new Response(JSON.stringify({appId:730,currency:'USD',items:{Rifle:13}}));
  assert.equal(u.searchParams.get('delivery'),'instant');
  const items=u.searchParams.get('name')==='Rifle'?[{...LISTING,tradable:false,price_usd:12},{...LISTING,market_hash_name:'Rifle 2',price_usd:13},LISTING]:[];
  return new Response(JSON.stringify({items}),{status});
 };
 const csb=makeCsboard({key:'csb_pub_test',fetcher});
 assert.deepEqual([...await csb.prices(['Rifle','Sold out'])],[['Rifle',1410]]);
 status=401;assert.deepEqual([...await csb.prices(['Rifle','Sold out'])],[['Rifle',1300]]);
});

test('CSBoard buying: the exact skin, a price limit, our id, and the player\'s trade link',async()=>{
 const {csb,calls}=board({'GET /listings':()=>[200,{items:[{...LISTING,id:'other',market_hash_name:'Rifle (Souvenir)'},LISTING]}],'POST /market/buy':()=>[201,{data:{purchase_id:'pur_1',skins:[{price:14.1}]}}]});
 assert.deepEqual(await csb.buy(ORDER),{id:'pur_1',cents:1410});
 assert.deepEqual(calls[1].body,{item_ids:['itm_1'],partner:'39734373',token:'abcd-123',max_price_usd:14.99,custom_id:'skin-1',skip_unavailable:false});
});

test('CSBoard buying: a clear no is told apart from an unknown result',async()=>{
 const buy=answer=>board({'GET /listings':()=>[200,{items:[LISTING]}],'POST /market/buy':answer}).csb.buy(ORDER);
 for(const [s,code] of [[402,'insufficient_settled_balance'],[403,'recipient_trade_banned'],[409,'price_moved']])await assert.rejects(buy(()=>[s,{code}]),{refused:true});
 for(const answer of [()=>[504,{code:'upstream_timeout'}],()=>[500,{code:'order_failed'}],()=>[408,{}],()=>[409,{code:'idempotency_in_progress'}],()=>{throw new Error('reset');}])await assert.rejects(buy(answer),e=>!e.refused);
 await assert.rejects(board({'GET /listings':()=>[200,{items:[{...LISTING,price_usd:15}]}]}).csb.buy(ORDER),{refused:true});
});

test('CSBoard order states',async()=>{
 for(const [status,want] of [['completed','sent'],['failed','failed'],['cancelled','failed'],['delivering','sending'],['hold','sending']])
  assert.equal((await board({'GET /orders/info':()=>[200,{data:[{custom_id:'skin-1',status,charged_total_usd:14.1}]}]}).csb.order('skin-1')).status,want);
 assert.equal((await board({'GET /orders/info':()=>[200,{data:[]}]}).csb.order('skin-1')).found,false);
});

test('over HTTP: sign-in needed, no other origin, and real skins never leave for test points',async t=>{
 assert.throws(()=>build({LOCAL_TEST_LOGIN:'yes',SKIN_DELIVERY:'yes',CSBOARD_API_KEY:'x'}),/SKIN_DELIVERY/);
 const app=build({LOCAL_TEST_LOGIN:'yes'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port,h={'content-type':'application/json','x-spin-action':'1',origin:app.origin};
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{...h,...headers},body:JSON.stringify(body)});
 assert.equal((await post('/api/packs/open',{pack:'tiger'})).status,401);
 const cookie=(await post('/api/test-login',{id:ME})).headers.getSetCookie()[0].split(';')[0];
 const v=await (await fetch(base+'/api/packs',{headers:{cookie}})).json(),p=v.packs[0];
 assert.equal((await post('/api/packs/open',{pack:p.id,rev:p.rev,next:v.next},{cookie,origin:'https://evil.example'})).status,403);
 const r=await (await post('/api/packs/open',{pack:p.id,rev:p.rev,next:v.next},{cookie})).json();
 assert.equal(r.view.balance,1000-p.price);assert.equal(r.view.skins[0].id,r.skins[0].id);
 assert.equal((await post('/api/packs/send',{id:r.skins[0].id,tradeUrl:URL_ME},{cookie})).status,409);
 assert.equal((await post('/api/admin/skin-approve',{id:r.skins[0].id},{cookie})).status,404);
 assert.equal((await fetch(base+r.skins[0].image)).headers.get('content-type'),'image/avif');
});
