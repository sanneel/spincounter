// Top-ups with CS2 skins without a network: a fake CSBoard answers in the shapes of api.csboard.com.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {makeCsboard} from './csboard.mjs';
import {parseNowpayments} from './nowpayments.mjs';
import {makeSkinDeposits,parseSkinDeposits,signHook,hookSigned} from './skin-deposits.mjs';

const HOST='76561198000000101',PLAYER='76561198000000102',OTHER='76561198000000103';
const link=(id,token='abcdEF12')=>'https://steamcommunity.com/tradeoffer/new/?partner='+(BigInt(id)-76561197960265728n)+'&token='+token;
const KEY='csb_pub_test',SECRET='csb_whsec_test',DAY=24*3600e3,quiet={log(){},error(){}};
const ENV={LOCAL_TEST_LOGIN:'yes',ADMIN_STEAMID:HOST,NOWPAYMENTS_API_KEY:'k',NOWPAYMENTS_IPN_SECRET:'s',NOWPAYMENTS_BASE_URL:'https://api-sandbox.nowpayments.io',SKIN_DEPOSITS:'yes',CSBOARD_WEBHOOK_SECRET:SECRET};
const ITEMS=[['1','AK-47 | Redline (Field-Tested)',31.2],['2','AWP | Asiimov (Battle-Scarred)',80.55],['3','P250 | Sand Dune (Battle-Scarred)',1.5],['4','★ Karambit | Doppler (Factory New)',5200]];

// The skins of everybody are the same. set(id,change) moves a sale on.
function fakeCsb(clock={at:Date.now()}){
 const csb={calls:[],sales:new Map(),refuse:null,down:false,lose:false,next:1,clock,
  set(id,x){Object.assign(csb.sales.get(id),x);},
  last:()=>[...csb.sales.values()].at(-1),
  async fetch(url,o={}){
   const path=String(url).replace('https://csboard.com/v1',''),body=o.body?JSON.parse(o.body):null,json=(status,x)=>({ok:status<400,status,json:async()=>structuredClone(x)});
   if(path===String(url))return {ok:false,status:404,text:async()=>'',json:async()=>({})};
   csb.calls.push({path,method:o.method||'GET',body,auth:o.headers?.authorization});
   if(csb.down)throw new TypeError('fetch failed');
   if(path==='/sell/status')return json(200,{enabled:true,access:'invite_only',selling_enabled_for_key:csb.canSell!==false,margin:null,min_item_usd:1,max_items_per_order:250,max_active_orders:null,hold_days_estimate:8});
   if(path.startsWith('/listings?')){const name=new URLSearchParams(path.split('?')[1]).get('name'),i=csb.shop?.[name];return json(200,{items:i?[{market_hash_name:name,...i}]:[]});}
   if(csb.refuse)return json(csb.refuse[0],{code:csb.refuse[1],detail:'no'});
   if(path==='/sell/quotes')return json(200,{expires_at:new Date(clock.at+120e3).toISOString(),items:ITEMS.map(([asset_id,market_hash_name,price_usd])=>({asset_id,app_id:730,market_hash_name,price_usd,float:.2,phase:null,icon_url:null,offer_group:'a'}))});
   if(path==='/sell/orders'&&o.method==='POST'){
    const total=Math.round(body.asset_ids.reduce((n,a)=>n+ITEMS.find(i=>i[0]===a)[2],0)*100)/100,id='sale'+csb.next++;
    const s={id,external_id:body.external_id,app_id:730,status:'offer_sent',currency:'USD',total_usd:total,credited_usd:0,unhold_at:null,trade_offer_ids:['700'],fail_reason:null,
     offers:[{offer_group:'a',trade_offer_id:'700',status:'offer_sent',amount_usd:total,items:[],bot:{name:'CSBoard Bot #4',steam_id:'76561198000000999',level:30}}]};
    csb.sales.set(id,s);
    if(csb.lose)throw new TypeError('terminated');
    return json(201,s);
   }
   const by=path.match(/^\/sell\/orders\?external_id=(\w+)$/);
   if(by){const s=[...csb.sales.values()].find(x=>x.external_id===by[1]);return s?json(200,s):json(404,{code:'order_not_found'});}
   const one=path.match(/^\/sell\/orders\/(\w+)(\/cancel)?$/),s=csb.sales.get(one?.[1]);
   if(!s)return json(404,{code:'order_not_found'});
   if(one[2]){if(s.status!=='offer_sent')return json(409,{code:'not_cancellable'});Object.assign(s,{status:'cancelled',fail_reason:'cancelled_by_merchant'});}
   return json(200,s);
  }};
 return csb;
}
const hold=(csb,id,days=7)=>csb.set(id,{status:'received',unhold_at:new Date(csb.clock.at+days*DAY).toISOString()});
const pay=(csb,id,usd)=>csb.set(id,{status:'completed',credited_usd:usd??csb.sales.get(id).total_usd});

// the module alone, with a clock of its own
async function alone(t,over={}){
 const clock={at:Date.now()},csb=fakeCsb(clock),store=openStore(':memory:',{log:quiet,startBalance:0}),notes=[],bonus=[];
 t.after(()=>store.close());
 const skins=makeSkinDeposits({store,config:{test:false,secret:SECRET},seller:makeCsboard({key:KEY,fetcher:csb.fetch}),fetcher:csb.fetch,notify:async x=>{notes.push(x);},onDeposit:(u,n)=>bonus.push([u,n]),log:quiet,now:()=>clock.at,...over});
 const start=async(ids=['1','2'],user=PLAYER)=>{clock.at+=2*60e3;await skins.quote(user,link(user));return skins.create(user,ids);};
 await skins.refresh();csb.calls.length=0;
 const row=id=>store.money.db.prepare('SELECT * FROM skin_deposits WHERE id=?').get(id);
 const credits=()=>store.money.db.prepare("SELECT user,amount,ref FROM ledger WHERE kind='deposit' ORDER BY id").all().map(x=>({...x}));
 return {clock,csb,store,skins,notes,bonus,start,row,credits,balance:(u=PLAYER)=>store.ledger.balance(u),go:async ms=>{clock.at+=ms;await skins.follow();}};
}
const code=n=>e=>e.code===n;

test('CSBoard not answering when the site starts: asked again in a minute, not in five',async t=>{
 const clock={at:Date.now()},csb=fakeCsb(clock),store=openStore(':memory:',{log:quiet,startBalance:0});t.after(()=>store.close());
 const skins=makeSkinDeposits({store,config:{test:false,secret:SECRET},seller:makeCsboard({key:KEY,fetcher:csb.fetch}),fetcher:csb.fetch,notify:async()=>{},onDeposit:()=>{},log:quiet,now:()=>clock.at});
 csb.down=true;await skins.refresh();assert.equal(skins.state().open,false);
 csb.down=false;clock.at+=30e3;await skins.follow();assert.equal(skins.state().open,false);
 clock.at+=30e3;await skins.follow();assert.equal(skins.state().open,true);
 csb.calls.length=0;clock.at+=60e3;await skins.follow();assert.equal(csb.calls.length,0,'an answer holds for five minutes');
});

test('a sale: exact request, nothing during the hold, credited once after it, with the bonus',async t=>{
 const x=await alone(t),d=await x.start();
 const sent=x.csb.calls.find(c=>c.path==='/sell/orders');
 assert.deepEqual(sent.body,{trade_url:link(PLAYER),asset_ids:['1','2'],app_id:730,split:false,min_total_usd:111.75,external_id:d.id});
 assert.equal(sent.auth,'Bearer '+KEY);
 assert.deepEqual([d.status,d.usd,d.units,d.offer.id,d.offer.bot.name,d.credited],['offer_sent',111.75,111,'700','CSBoard Bot #4',false]);
 hold(x.csb,'sale1');await x.go(60e3);
 assert.equal(x.skins.mine(PLAYER)[0].status,'received');assert.ok(x.skins.mine(PLAYER)[0].holdUntil>x.clock.at);
 for(let i=0;i<6;i++)await x.go(DAY);
 assert.equal(x.balance(),0,'nothing during the hold');assert.deepEqual(x.bonus,[]);
 pay(x.csb,'sale1');await x.go(DAY);await x.go(DAY);
 assert.equal(x.balance(),111);assert.deepEqual(x.credits(),[{user:PLAYER,amount:111,ref:'csboard:sale1'}]);
 assert.deepEqual(x.bonus,[[PLAYER,111]]);assert.deepEqual(x.notes,[]);
});

test('the same "completed" from the timer, the player and two webhooks at once credits once',async t=>{
 const x=await alone(t),d=await x.start();pay(x.csb,'sale1');x.clock.at+=60e3;
 const raw=Buffer.from(JSON.stringify({type:'sell.updated',data:{external_id:d.id}})),at=Math.floor(x.clock.at/1000),head=`t=${at},v1=${signHook(raw,SECRET,at)}`;
 await Promise.all([x.skins.follow(),x.skins.watch(PLAYER,d.id),x.skins.webhook(raw,head),x.skins.webhook(raw,head)]);
 await x.skins.webhook(raw,head);
 assert.equal(x.balance(),111);assert.equal(x.credits().length,1);assert.equal(x.bonus.length,1);
});

test('cents that do not make a whole SD are kept for the next top-up',async t=>{
 const x=await alone(t);
 await x.start(['2']);pay(x.csb,'sale1');await x.go(60e3);assert.equal(x.balance(),80);
 await x.start(['2']);pay(x.csb,'sale2');await x.go(60e3);assert.equal(x.balance(),161,'80.55 + 80.55 = 161.10');
});

test('no clear answer to the sale: found again by our id, never sent twice',async t=>{
 const x=await alone(t);x.csb.lose=true;
 const d=await x.start();x.csb.lose=false;
 assert.equal(d.status,'creating');
 await assert.rejects(x.start(['1']),code(409),'one trade offer at a time');
 await x.go(60e3);
 assert.equal(x.row(d.id).status,'offer_sent');assert.equal(x.row(d.id).order_id,'sale1');
 assert.equal(x.csb.calls.filter(c=>c.path==='/sell/orders').length,1);
});

test('a sale CSBoard never got ends after an hour, and still counts if it turns up later',async t=>{
 const x=await alone(t);await x.skins.quote(PLAYER,link(PLAYER));x.csb.down=true;
 const d=await x.skins.create(PLAYER,['1']);x.csb.down=false;
 await x.go(30*60e3);assert.equal(x.row(d.id).status,'creating');
 await x.go(31*60e3);assert.equal(x.row(d.id).status,'failed');
 x.csb.sales.set('sale9',{id:'sale9',external_id:d.id,status:'completed',currency:'USD',total_usd:31.2,credited_usd:31.2,unhold_at:null,offers:[]});
 const raw=Buffer.from(JSON.stringify({type:'sell.updated',data:{external_id:d.id}})),at=Math.floor(x.clock.at/1000);
 await x.skins.webhook(raw,`t=${at},v1=${signHook(raw,SECRET,at)}`);
 assert.equal(x.balance(),31);
});

test('a clear no: the player hears why, nothing stays open, and problems with our account are not shown',async t=>{
 const x=await alone(t);await x.skins.quote(PLAYER,link(PLAYER));
 x.csb.refuse=[409,'price_drift'];
 await assert.rejects(x.skins.create(PLAYER,['1']),e=>e.code===409&&/prices have just changed/.test(e.message));
 assert.deepEqual(x.skins.mine(PLAYER),[]);
 x.clock.at+=20*60e3;
 for(const [status,c,want] of [[400,'private_inventory',409],[429,'rate_limited',429],[403,'selling_not_enabled',503],[401,'invalid_api_key',503],[503,'sell_disabled',503]]){
  x.csb.refuse=[status,c];x.clock.at+=3*60e3;
  await assert.rejects(x.skins.quote(PLAYER),e=>e.code===want&&!e.message.includes(c),c);
 }
 x.csb.refuse=null;assert.equal((await x.start(['1'])).status,'offer_sent');
});

test('the page decides neither the prices nor whose skins they are',async t=>{
 const x=await alone(t);
 await assert.rejects(x.skins.create(PLAYER,['1']),code(409),'no prices were shown');
 await assert.rejects(x.skins.quote(PLAYER),code(400),'no trade link yet');
 await assert.rejects(x.skins.quote(PLAYER,link(OTHER)),code(400),'the link of somebody else');
 await assert.rejects(x.skins.quote(PLAYER,'https://evil.example/?partner=1&token=abcdEF12'),code(400));
 assert.equal(x.csb.calls.length,0);
 await x.skins.quote(PLAYER,link(PLAYER));
 await assert.rejects(x.skins.create(OTHER,['1']),code(409),'prices shown to somebody else');
 for(const bad of [null,[],'1',['1','1'],Array.from({length:51},(_,i)=>String(i))])await assert.rejects(x.skins.create(PLAYER,bad),code(400));
 await assert.rejects(x.skins.create(PLAYER,['1','99']),code(409));
 await assert.rejects(x.skins.create(PLAYER,['4']),code(400),'over the maximum');
 x.clock.at+=121e3;await assert.rejects(x.skins.create(PLAYER,['1']),code(409),'old prices');
 assert.equal(x.csb.sales.size,0);
});

test('prices are asked for once per player and at most 9 times a minute for the whole site',async t=>{
 const x=await alone(t),asked=()=>x.csb.calls.filter(c=>c.path==='/sell/quotes').length,id=i=>String(BigInt(PLAYER)+BigInt(i));
 await Promise.all([x.skins.quote(PLAYER,link(PLAYER)),x.skins.quote(PLAYER,link(PLAYER))]);await x.skins.quote(PLAYER);
 assert.equal(asked(),1);
 for(let i=1;i<9;i++)await x.skins.quote(id(i),link(id(i)));
 await assert.rejects(x.skins.quote(id(9),link(id(9))),code(429));assert.equal(asked(),9);
 x.clock.at+=61e3;await x.skins.quote(id(9),link(id(9)));assert.equal(asked(),10);
});

test('cancel: only your own and only before the trade; ten a day',async t=>{
 const x=await alone(t),d=await x.start(['1']);
 await assert.rejects(x.skins.cancel(OTHER,d.id),code(404));
 assert.equal((await x.skins.cancel(PLAYER,d.id)).status,'cancelled');
 const e=await x.start(['1']);hold(x.csb,'sale2');
 await assert.rejects(x.skins.cancel(PLAYER,e.id),code(409));
 assert.equal(x.row(e.id).status,'received','the refusal showed the player had accepted');
 for(let i=0;i<8;i++){const c=await x.start(['1']);await x.skins.cancel(PLAYER,c.id);}
 await assert.rejects(x.start(['1']),code(429));
 await x.go(60e3);assert.equal(x.balance(),0);
});

test('reversed or declined: nothing is credited',async t=>{
 const x=await alone(t);
 const a=await x.start(['1']);hold(x.csb,'sale1');await x.go(60e3);x.csb.set('sale1',{status:'failed',fail_reason:'reversed'});await x.go(3600e3);
 assert.deepEqual([x.row(a.id).status,x.row(a.id).reason],['failed','reversed']);
 const b=await x.start(['1']);x.csb.set('sale2',{status:'cancelled',fail_reason:'offer_declined'});await x.go(60e3);
 assert.equal(x.row(b.id).status,'cancelled');
 assert.equal(x.balance(),0);assert.deepEqual(x.credits(),[]);
});

test('the host is told when the money is not as expected; a review is closed once',async t=>{
 const x=await alone(t);
 const a=await x.start(['1']);pay(x.csb,'sale1',20);await x.go(60e3);
 assert.equal(x.balance(),20,'never more than CSBoard paid');assert.match(x.row(a.id).review,/paid 20\.00 USD, the player was shown 31\.20/);
 const b=await x.start(['1']);pay(x.csb,'sale2',0);await x.go(60e3);
 assert.equal(x.balance(),20);assert.match(x.row(b.id).review,/paid nothing/);assert.equal(x.row(b.id).status,'received','it does not block the next top-up');
 const c=await x.start(['1'],OTHER);pay(x.csb,'sale3',900);await x.go(60e3);
 assert.equal(x.balance(OTHER),31,'never more than the skins were sold for');
 // reversed after we were paid
 x.csb.set('sale3',{status:'failed',fail_reason:'reversed'});
 const raw=Buffer.from(JSON.stringify({type:'sell.updated',data:{external_id:c.id}})),at=Math.floor(x.clock.at/1000);
 await x.skins.webhook(raw,`t=${at},v1=${signHook(raw,SECRET,at)}`);
 assert.match(x.row(c.id).review,/reversed after it was credited/);assert.equal(x.balance(OTHER),31,'the host decides what to do');
 assert.equal(x.notes.length,3);
 assert.equal(x.skins.reviewed(a.id).id,a.id);assert.equal(x.skins.reviewed(a.id),null);
 // somebody else's sale under our id
 const d=await x.start(['1']);x.csb.set('sale4',{external_id:'other',status:'completed',credited_usd:31.2});await x.go(60e3);
 assert.equal(x.balance(),20);assert.match(x.row(d.id).review,/another sale/);
});

test('a hold that ended three days ago without payment is flagged',async t=>{
 const x=await alone(t),d=await x.start(['1']);hold(x.csb,'sale1');await x.go(60e3);
 await x.go(8*DAY);assert.equal(x.row(d.id).review,null);
 await x.go(3*DAY);assert.match(x.row(d.id).review,/has not paid/);
 pay(x.csb,'sale1');await x.go(DAY);assert.equal(x.balance(),31,'and it is still credited when it comes');
});

test('webhook: the signature covers the body as it arrived, and an old one is refused',()=>{
 const raw=Buffer.from('{"a": 1}'),at=1800000000,sig=signHook(raw,SECRET,at),now=at*1000;
 assert.equal(hookSigned(raw,`t=${at},v1=${sig}`,SECRET,now),true);
 assert.equal(hookSigned(Buffer.from('{"a":1}'),`t=${at},v1=${sig}`,SECRET,now),false);
 assert.equal(hookSigned(raw,`t=${at+1},v1=${sig}`,SECRET,now),false);
 assert.equal(hookSigned(raw,`t=${at},v1=${sig}`,SECRET,now+301e3),false);
 for(const bad of [undefined,'','t=1',`t=${at},v1=zz`,['x']])assert.equal(hookSigned(raw,bad,SECRET,now),false);
 assert.equal(hookSigned(raw,`t=${at},v1=${sig}`,null,now),false,'without a secret every webhook is refused');
});

test('settings: off by default, half-set is refused, and test payments never touch real skins',()=>{
 const np={sandbox:false};
 assert.equal(parseSkinDeposits({},np),null);assert.equal(parseSkinDeposits({SKIN_DEPOSITS:'no'},null),null);
 assert.throws(()=>parseSkinDeposits({SKIN_DEPOSITS:'on'},np),/yes or no/);
 assert.throws(()=>parseSkinDeposits({SKIN_DEPOSITS:'yes',CSBOARD_API_KEY:KEY},null),/NOWPayments/);
 assert.throws(()=>parseSkinDeposits({SKIN_DEPOSITS:'yes'},np),/CSBOARD_API_KEY/);
 assert.deepEqual(parseSkinDeposits({SKIN_DEPOSITS:'yes',CSBOARD_API_KEY:KEY},np),{test:false,key:KEY,secret:null});
 assert.equal(parseSkinDeposits({...ENV,CSBOARD_API_KEY:KEY},parseNowpayments(ENV)).test,true);
});

async function site(t,env={},over={}){
 const csb=fakeCsb(),app=build({...ENV,...env},{fetcher:csb.fetch,skinSeller:makeCsboard({key:KEY,fetcher:csb.fetch}),...over});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const base='http://127.0.0.1:'+app.server.address().port,cookies={};
 const call=async(id,path,body)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json',cookie:cookies[id]||''},body:body?JSON.stringify(body):undefined});
  if(path==='/api/test-login')cookies[id]=r.headers.getSetCookie()[0].split(';')[0];
  return {status:r.status,body:await r.json()};
 };
 for(const id of [HOST,PLAYER,OTHER])await call(id,'/api/test-login',{id});
 await app.skinDeposits?.refresh();
 return {csb,app,base,call};
}

test('on the site: sign-in, the player\'s own list, the webhook and the back office',async t=>{
 const {csb,app,base,call}=await site(t),P='/api/deposits/skins/';
 assert.equal((await call('nobody',P+'quote',{})).status,401);
 assert.deepEqual((await call(PLAYER,'/api/deposits')).body.skins,{min:1,max:5000,maxItems:50,holdDays:8,link:false});
 const q=await call(PLAYER,P+'quote',{tradeUrl:link(PLAYER)});
 assert.equal(q.status,200);assert.deepEqual(q.body.items.map(i=>i.id),['4','2','1','3'],'dearest first');assert.ok(q.body.left>60e3);
 assert.equal((await call(PLAYER,'/api/deposits')).body.skins.link,true);
 const d=(await call(PLAYER,P+'create',{items:['1']})).body.deposit;
 assert.equal((await call(PLAYER,'/api/deposits')).body.deposits[0].id,d.id);assert.deepEqual((await call(OTHER,'/api/deposits')).body.deposits,[]);
 assert.equal((await call(OTHER,P+'cancel',{id:d.id})).status,404);
 pay(csb,'sale1');
 const send=async(text,t=Math.floor(Date.now()/1000),secret=SECRET)=>(await fetch(base+'/api/webhooks/csboard',{method:'POST',headers:{'content-type':'application/json','x-csboard-signature':`t=${t},v1=${signHook(Buffer.from(text),secret,t)}`},body:text})).status;
 const event=JSON.stringify({id:'e1',type:'sell.updated',data:{external_id:d.id,status:'completed',credited_usd:9999}},null,1);
 assert.equal(await send(event,undefined,'wrong'),401);assert.equal(app.store.ledger.balance(PLAYER),0);
 csb.down=true;assert.equal(await send(event),503,'CSBoard sends it again');csb.down=false;
 assert.equal(await send(event),200);assert.equal(await send(event),200);
 assert.equal(app.store.ledger.balance(PLAYER),31,'the amount is CSBoard\'s own answer, not the webhook\'s');
 assert.equal(await send('{"type":"webhook.test","data":{}}'),200);
 const list=(await call(HOST,'/api/admin/deposits')).body.deposits;
 assert.deepEqual([list[0].kind,list[0].paymentId,list[0].user],['skins','sale1',PLAYER]);assert.equal((await call(PLAYER,'/api/admin/deposits')).status,404);
});

test('off: the page is told so and every address answers 404',async t=>{
 const {base,call}=await site(t,{SKIN_DEPOSITS:'no'});
 assert.equal((await call(PLAYER,'/api/deposits')).body.skins,null);
 assert.equal((await call(PLAYER,'/api/deposits/skins/quote',{})).status,404);
 assert.equal((await fetch(base+'/api/webhooks/csboard',{method:'POST',body:'{}'})).status,404);
});

test('with test payments the skins are made up: CSBoard is never asked',async t=>{
 const {csb,call}=await site(t,{CSBOARD_API_KEY:KEY},{skinSeller:undefined});
 const q=(await call(PLAYER,'/api/deposits/skins/quote',{tradeUrl:link(PLAYER)})).body;
 const d=(await call(PLAYER,'/api/deposits/skins/create',{items:[q.items[0].id]})).body.deposit;
 assert.equal(d.status,'offer_sent');assert.deepEqual(csb.calls,[]);
});

test('pictures come from Steam when it answers, and only from its picture server',async t=>{
 const icon='A'.repeat(40),steam=(over,name,color)=>async url=>String(url).startsWith('https://steamcommunity.com/inventory/'+PLAYER)?{ok:true,json:async()=>({assets:[],descriptions:[{market_hash_name:name,icon_url:over,tags:[{category:'Rarity',color}]}]})}:{ok:false,status:404,json:async()=>({})};
 const see=async(over,name=ITEMS[0][1],color='eb4b4b')=>{const x=await alone(t,{fetcher:steam(over,name,color)});return (await x.skins.quote(PLAYER,link(PLAYER))).items.find(i=>i.name===name);};
 assert.equal((await see('../../x"onerror='+icon)).image,null);
 const got=await see(icon);
 assert.equal(got.color,'eb4b4b');assert.equal((await see(icon,ITEMS[1][1],'red;x')).color,null);
 assert.equal(got.image,'https://community.fastly.steamstatic.com/economy/image/'+icon+'/256fx192f');
 assert.equal((await see('',ITEMS[0][1])).image,got.image,'seen once, it is known when Steam does not answer');
 assert.match(readFileSync(new URL('./server.mjs',import.meta.url),'utf8'),/img-src [^;]*https:\/\/community\.fastly\.steamstatic\.com[ ;]/);
});

test('the smallest top-up with skins is 1 USD',async t=>{
 const x=await alone(t),real=x.csb.fetch,quoted=async(url,o)=>{const r=await real(url,o);return String(url).endsWith('/sell/quotes')?{...r,json:async()=>({expires_at:new Date(x.clock.at+120e3).toISOString(),items:[{asset_id:ITEMS[0][0],market_hash_name:'A',price_usd:.99},{asset_id:ITEMS[2][0],market_hash_name:'B',price_usd:ITEMS[2][2]}]})}:r;};
 const skins=makeSkinDeposits({store:x.store,config:{test:false,secret:SECRET},seller:makeCsboard({key:KEY,fetcher:quoted}),fetcher:quoted,log:quiet,now:()=>x.clock.at});await skins.refresh();
 await skins.quote(PLAYER,link(PLAYER));
 await assert.rejects(skins.create(PLAYER,[ITEMS[0][0]]),/worth 1 to 5000 USD/);
 assert.equal((await skins.create(PLAYER,[ITEMS[2][0]])).units,1,'1.50 USD is 1 SD');
});

test('pictures come from CSBoard when Steam refuses, and are asked for once',async t=>{
 const items=[['p1','AK-47 | Slate (Field-Tested)'],['p2','AWP | Atheris (Field-Tested)'],['p3','P90 | Nostalgia (Field-Tested)']],image='https://cdn.cs2c.app/images/econ/default_generated/ak.png';
 const x=await alone(t),real=x.csb.fetch,quoted=async(url,o)=>{const r=await real(url,o);return String(url).endsWith('/sell/quotes')?{...r,json:async()=>({expires_at:new Date(x.clock.at+120e3).toISOString(),items:items.map(([asset_id,market_hash_name])=>({asset_id,market_hash_name,price_usd:20}))})}:r;};
 const skins=makeSkinDeposits({store:x.store,config:{test:false,secret:SECRET},seller:makeCsboard({key:KEY,fetcher:quoted}),fetcher:quoted,log:quiet,now:()=>x.clock.at});await skins.refresh();
 x.csb.shop={[items[0][1]]:{image,rarity:'Restricted'},[items[1][1]]:{image:'https://evil.example/a.png',rarity:'Covert'}};
 const see=async()=>Object.fromEntries((await skins.quote(PLAYER,link(PLAYER))).items.map(i=>[i.id,[i.image,i.color]])),asked=()=>x.csb.calls.filter(c=>c.path.startsWith('/listings')).length;
 const want={p1:[image,'8847ff'],p2:[null,null],p3:[null,null]};
 assert.deepEqual(await see(),want);assert.equal(asked(),3);
 x.clock.at+=2*60e3;assert.deepEqual(await see(),want);assert.equal(asked(),3,'known, or known to have none');
 const csp=readFileSync(new URL('./server.mjs',import.meta.url),'utf8').match(/img-src [^;]*/)[0];
 for(const host of ['cdn.cs2c.app','community.akamai.steamstatic.com','community.cloudflare.steamstatic.com','community.steamstatic.com'])assert.ok((csp+' ').includes(' https://'+host+' '),host);
});

test('one player cannot use up the price lists of the others, not even with new trade links',async t=>{
 const x=await alone(t),asked=()=>x.csb.calls.filter(c=>c.path==='/sell/quotes').length;
 for(let i=0;i<6;i++)await x.skins.quote(PLAYER,link(PLAYER,'token00'+i));
 await assert.rejects(x.skins.quote(PLAYER,link(PLAYER,'token009')),code(429));assert.equal(asked(),6);
 await x.skins.quote(OTHER,link(OTHER));assert.equal(asked(),7);
 x.clock.at+=10*60e3;await x.skins.quote(PLAYER);assert.equal(asked(),8);
});

test('players see skins only while CSBoard lets this key sell; sales under way go on',async t=>{
 const x=await alone(t),d=await x.start(['1']);
 x.csb.canSell=false;await x.go(5*60e3);
 assert.equal(x.skins.info(PLAYER),null);assert.match(x.skins.state().why,/has not turned on instant sell/);
 await assert.rejects(x.skins.quote(PLAYER),code(503));await assert.rejects(x.skins.create(PLAYER,['1']),code(503));
 pay(x.csb,'sale1');await x.go(60e3);assert.equal(x.balance(),31);assert.equal(x.row(d.id).credited,1);
 x.csb.canSell=true;await x.go(5*60e3);assert.equal(x.skins.info(PLAYER).min,1);
 x.csb.down=true;await x.go(5*60e3);assert.ok(x.skins.info(PLAYER),'no answer is not a no');
});

test('a sale CSBoard refuses to talk about does not hold up the others',async t=>{
 const x=await alone(t);await x.start(['1']);await x.start(['1'],OTHER);
 x.csb.sales.delete('sale1');pay(x.csb,'sale2');await x.go(60e3);
 assert.equal(x.balance(OTHER),31);
});

test('without a webhook: a reversal after we were paid is still found, and a smaller total is told to the host',async t=>{
 const x=await alone(t),d=await x.start(['1']);pay(x.csb,'sale1');await x.go(60e3);
 x.csb.set('sale1',{status:'failed',fail_reason:'reversed'});await x.go(3600e3);assert.equal(x.row(d.id).review,null);
 await x.go(DAY);assert.match(x.row(d.id).review,/reversed after it was credited/);
 const e=await x.start(['2']);x.csb.set('sale2',{status:'received',total_usd:50});await x.go(60e3);
 assert.equal(x.row(e.id).cents,8055,'the player was shown 80.55');
 pay(x.csb,'sale2',50);await x.go(3600e3);assert.equal(x.balance(),81);assert.match(x.row(e.id).review,/paid 50\.00 USD, the player was shown 80\.55/);
});

test('a request from another site is refused, and the trade link never leaves the server',async t=>{
 const {app,base,call}=await site(t);
 const login=await fetch(base+'/api/test-login',{method:'POST',headers:{origin:app.origin,'x-spin-action':'1','content-type':'application/json'},body:JSON.stringify({id:PLAYER})}),cookie=login.headers.getSetCookie()[0].split(';')[0];
 for(const headers of [{origin:'https://evil.example','x-spin-action':'1'},{origin:app.origin}])for(const p of ['quote','create','cancel'])
  assert.equal((await fetch(base+'/api/deposits/skins/'+p,{method:'POST',headers:{...headers,cookie,'content-type':'application/json'},body:'{}'})).status,403);
 await call(PLAYER,'/api/deposits/skins/quote',{tradeUrl:link(PLAYER)});await call(PLAYER,'/api/deposits/skins/create',{items:['1']});
 for(const [who,path] of [[PLAYER,'/api/deposits'],[HOST,'/api/admin/deposits']])assert.ok(!JSON.stringify((await call(who,path)).body).includes('abcdEF12'));
 assert.deepEqual((await call(HOST,'/api/admin/deposits')).body.skins,{open:true,why:null,webhook:true});
});
