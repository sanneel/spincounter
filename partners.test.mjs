// The partner program (partners.mjs): links, applications, counting views and payouts, and its pages and API.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {openStore} from './store.mjs';
import {makePartners,parseVideo,parseChannel,parseProgram} from './partners.mjs';
import {tronFromHex} from './crypto/tron.mjs';
import {build} from './server.mjs';

const A='76561198000000101',B='76561198000000102',HOST='76561198000000110';
const ADDR=tronFromHex('41'+'11'.repeat(20)),ADDR2=tronFromHex('41'+'22'.repeat(20)),TX='ab'.repeat(32);
const tiktok=n=>'https://www.tiktok.com/@cs.clips/video/'+(7300000000000000000n+BigInt(n));
const code=c=>e=>e.code===c;
function setup({fetcher=async()=>{throw new Error('no network')},program=parseProgram({}),linked}={}){
 const store=openStore(':memory:',{startBalance:0,log:{log(){}}});
 return {store,partners:makePartners({store,fetcher,program:()=>program,linked})};
}
const join=(p,user,rate=50)=>{p.apply(user,{channels:['tiktok.com/@cs.clips'],contact:'@me'});p.decide(HOST,user,{status:'approved',rate});};

test('video links: every way to write one video gives the same key; anything else is refused',()=>{
 const yt=['https://youtube.com/shorts/dQw4w9WgXcQ?feature=share','youtu.be/dQw4w9WgXcQ','https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=3'].map(parseVideo);
 for(const v of yt)assert.deepEqual(v,{platform:'youtube',key:'youtube:dQw4w9WgXcQ',url:'https://www.youtube.com/shorts/dQw4w9WgXcQ'});
 assert.equal(parseVideo(tiktok(1)+'?_r=1&_t=x').url,tiktok(1));
 assert.equal(parseVideo('https://vm.tiktok.com/ZMabc123/').short,true);
 assert.equal(parseVideo('https://www.instagram.com/some.one/reel/C1a_b-2dE/?igsh=1').key,parseVideo('instagram.com/reel/C1a_b-2dE').key);
 for(const bad of ['','hello','javascript:alert(1)','https://evil.com/@a/video/7300000000000000000','https://tiktok.com.evil.com/@a/video/7300000000000000000','https://www.tiktok.com/@cs.clips','https://youtube.com/shorts/short','https://www.instagram.com/some.one/',null,{}])assert.equal(parseVideo(bad),null,String(bad));
});

test('channel links',()=>{
 assert.deepEqual(parseChannel('tiktok.com/@cs.clips?lang=en'),{platform:'tiktok',name:'@cs.clips',url:'https://www.tiktok.com/@cs.clips'});
 assert.equal(parseChannel('https://youtube.com/@Clips-CS/shorts').url,'https://www.youtube.com/@Clips-CS');
 assert.equal(parseChannel('https://www.instagram.com/cs_clips/').name,'@cs_clips');
 for(const bad of ['https://www.instagram.com/reel/C1a_b-2dE/',tiktok(1),'https://twitch.tv/x','https://youtube.com/@%E0%A4%A','@me',''])assert.equal(parseChannel(bad),null,bad);
});

test('apply, decline, apply again, approve; the rate shows only after approval',async()=>{
 const {partners:p}=setup();
 assert.deepEqual(p.view(A),{status:null});
 assert.throws(()=>p.apply(A,{channels:[],contact:'@me'}),code(400));
 assert.throws(()=>p.apply(A,{channels:['tiktok.com/@a'],contact:''}),code(400));
 assert.throws(()=>p.apply(A,{channels:['tiktok.com/@a','tiktok.com/@b','tiktok.com/@c','tiktok.com/@d'],contact:'@me'}),code(400));
 p.apply(A,{channels:['tiktok.com/@a','https://www.tiktok.com/@A'],contact:'@me'});
 assert.equal(p.view(A).channels.length,1,'the same channel twice is kept once');
 assert.equal(p.view(A).rate,undefined);assert.equal(p.waiting(),1);
 assert.throws(()=>p.apply(A,{channels:['tiktok.com/@a'],contact:'@me'}),code(409));
 await assert.rejects(p.addVideo(A,tiktok(1)),code(409));
 assert.throws(()=>p.setAddress(A,ADDR),code(409));
 p.decide(HOST,A,{status:'declined',note:'No posts yet'});
 assert.equal(p.view(A).note,'No posts yet');
 p.apply(A,{channels:['tiktok.com/@a'],contact:'@me2'});
 assert.equal(p.view(A).note,null);
 for(const rate of ['',1.5,-1,10001])assert.throws(()=>p.decide(HOST,A,{status:'approved',rate}),code(400),String(rate));
 p.decide(HOST,A,{status:'approved',rate:50});
 assert.equal(p.view(A).rate,50);assert.equal(p.waiting(),0);
 assert.throws(()=>p.decide(HOST,A,{status:'declined'}),code(409));
 assert.throws(()=>p.decide(HOST,B,{status:'approved',rate:50}),code(404));
});

test('views earn rate per 1,000; a recount moves earnings; a video keeps its rate; small videos earn nothing',async()=>{
 const {partners:p,store}=setup();join(p,A,50);join(p,B,80);
 await p.addVideo(A,tiktok(1));
 await assert.rejects(p.addVideo(A,tiktok(1)+'?x=1'),/already added/);
 await assert.rejects(p.addVideo(B,tiktok(1)),/another partner/);
 const id=p.view(A).list[0].id;
 for(const n of ['',undefined,-1,1.5,'x'])assert.throws(()=>p.count(HOST,id,n),code(400),String(n));
 p.count(HOST,id,999);assert.equal(p.view(A).balance,0,'under 1,000 views');
 p.count(HOST,id,12345);assert.equal(p.view(A).balance,617);assert.equal(p.view(A).views,12345);
 p.decide(HOST,A,{status:'approved',rate:100});
 p.count(HOST,id,20000);assert.equal(p.view(A).balance,1000,'still 50¢: the rate it was first counted at');
 const v=await p.addVideo(A,tiktok(2));p.count(HOST,v.list[0].id,1000);assert.equal(p.view(A).balance,1100,'a new video uses the new rate');
 assert.throws(()=>p.removeVideo(A,id),code(409));
 assert.throws(()=>p.declineVideo(HOST,id,''),code(400));
 p.declineVideo(HOST,id,'Banner cut');assert.equal(p.view(A).balance,100);
 const w=await p.addVideo(A,tiktok(3));
 assert.throws(()=>p.removeVideo(B,w.list[0].id),code(409),'not their video');
 assert.equal(p.removeVideo(A,w.list[0].id).list.length,2);
 assert.equal(store.ledger.exists(A),false,'the players’ SD balances are not touched');
});

test('payouts: never above what is owed, only to the address the host saw',async()=>{
 const {partners:p}=setup();join(p,A,100);
 const v=await p.addVideo(A,tiktok(1));p.count(HOST,v.list[0].id,50000);
 assert.equal(p.view(A).balance,5000);
 assert.throws(()=>p.pay(HOST,A,{cents:100,address:null}),code(409));
 for(const bad of ['',ADDR.slice(0,-1)+(ADDR.endsWith('1')?'2':'1'),'0x'+'1'.repeat(40)])assert.throws(()=>p.setAddress(A,bad),code(400),bad);
 p.setAddress(A,ADDR);p.setAddress(A,ADDR2);
 assert.throws(()=>p.pay(HOST,A,{cents:100,address:ADDR}),/changed the payout address/);
 for(const cents of [0,-5,1.5,NaN])assert.throws(()=>p.pay(HOST,A,{cents,address:ADDR2}),code(400),String(cents));
 assert.throws(()=>p.pay(HOST,A,{cents:5001,address:ADDR2}),code(409));
 assert.throws(()=>p.pay(HOST,A,{cents:100,address:ADDR2,tx:'nope'}),code(400));
 p.pay(HOST,A,{cents:3000,address:ADDR2,tx:TX.toUpperCase()});
 assert.throws(()=>p.pay(HOST,A,{cents:3000,address:ADDR2}),code(409),'the same payout twice');
 const me=p.view(A);assert.equal(me.balance,2000);assert.equal(me.paid,3000);assert.deepEqual(me.payouts.map(x=>[x.cents,x.address,x.tx]),[[3000,ADDR2,TX]]);
 p.decide(HOST,A,{status:'paused',note:'Checking views'});
 await assert.rejects(p.addVideo(A,tiktok(2)),/paused/);
 p.pay(HOST,A,{cents:2000,address:ADDR2});assert.equal(p.view(A).balance,0,'a paused partner is still paid');
});

test('a TikTok share link becomes the video’s own link, so it cannot be added twice',async()=>{
 const seen=[];
 const {partners:p}=setup({fetcher:async(url,o)=>{seen.push([url,o.method,o.redirect]);return new Response(null,{status:302,headers:{location:url.includes('gone')?'https://www.tiktok.com/?_r=1':tiktok(7)+'?_r=1'}});}});
 join(p,A);
 const v=await p.addVideo(A,'https://vm.tiktok.com/ZMabc123/');
 assert.equal(v.list[0].url,tiktok(7));assert.deepEqual(seen,[['https://vm.tiktok.com/ZMabc123/','HEAD','manual']]);
 await assert.rejects(p.addVideo(A,tiktok(7)),/already added/);
 assert.equal((await p.addVideo(A,'https://vm.tiktok.com/gone12/')).list.length,2,'kept as it is when TikTok gives no video');
});

test('codes: made from the channel, or chosen by the host; one owner each; a paused partner’s code stops',()=>{
 const {partners:p}=setup();join(p,A,0);join(p,B,0);
 assert.equal(p.view(A).code,'CSCLIPS');assert.equal(p.view(A).share,10);assert.equal(p.view(B).code,'CSCLIPS2');
 for(const bad of ['abc','!!!'])assert.throws(()=>p.decide(HOST,B,{status:'approved',code:bad}),code(400));
 assert.throws(()=>p.decide(HOST,B,{status:'approved',code:'cs clips'}),code(409));
 p.decide(HOST,B,{status:'approved',code:'frag-10',share:20});
 assert.equal(p.view(B).code,'FRAG10');assert.equal(p.view(B).share,20);
 p.decide(HOST,B,{status:'approved',rate:0});assert.equal(p.view(B).share,20,'kept when it is not sent');
 assert.throws(()=>p.decide(HOST,B,{status:'approved',share:51}),code(400));
 assert.equal(p.useCode('76561198000000103','Frag10'),'FRAG10');assert.ok(p.hasCode('frag10'));
 p.useCode('76561198000000103','CSCLIPS');assert.equal(p.view(B).players,0);assert.equal(p.view(A).players,1,'changed before the first top-up');
 p.decide(HOST,B,{status:'paused'});assert.ok(!p.hasCode('FRAG10'));
 assert.throws(()=>p.useCode('76561198000000103','FRAG10'),code(404));
});

test('the share: 10% of what the house keeps on average from each entry, never for the partner’s own accounts',()=>{
 const P='76561198000000103',Q='76561198000000104',R_='76561198000000105';
 const {partners:p}=setup({linked:(a,b)=>[a,b].includes(R_)&&[a,b].includes(A)});join(p,A,0);
 assert.throws(()=>p.useCode(A,'CSCLIPS'),/your own/);assert.throws(()=>p.useCode(R_,'CSCLIPS'),/linked/);
 p.useCode(P,'CSCLIPS');
 const play=(o,edge=.1415)=>p.onResult({tableId:'t1',players:[P,Q],prize:0,pot:0,...o},edge);
 for(let i=0;i<10;i++)play({kind:'spin',stake:10,pot:40,prize:500});
 assert.equal(p.view(A).balance,141,'10 entries of 10 × 14.15% × 10%, whoever won');
 play({kind:'classic',stake:50,pot:100,prize:90});
 assert.equal(p.view(A).balance,191,'5 of the 10 commission is this player’s, 50 cents of it the partner’s');
 play({kind:'classic',stake:3,pot:6,prize:6});play({tableId:'demo-1',kind:'spin',stake:100});
 assert.equal(p.view(A).balance,191);
 p.decide(HOST,A,{status:'paused'});play({kind:'spin',stake:100});assert.equal(p.view(A).balance,191,'nothing while paused');
 p.setAddress(A,ADDR);p.pay(HOST,A,{cents:191,address:ADDR});assert.equal(p.view(A).balance,0);
});

test('partner pages and API: public page, sign-in, host only, downloads',async()=>{
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 const origin='http://127.0.0.1:'+port;
 const {server}=build({LOCAL_TEST_LOGIN:'yes',APP_ORIGIN:origin,ADMIN_STEAMID:HOST},{fetcher:async()=>{throw new Error('no network')}});
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 const login=async id=>(await fetch(origin+'/api/test-login',{method:'POST',headers:{origin,'x-spin-action':'1'},body:JSON.stringify({id})})).headers.getSetCookie()[0].split(';')[0];
 const call=async(path,cookie,payload)=>{const r=await fetch(origin+path,{method:payload?'POST':'GET',headers:{origin,'x-spin-action':'1',...(cookie?{cookie}:{})},body:payload&&JSON.stringify(payload)});return {status:r.status,body:await r.json()};};
 try{
  for(const page of ['/partners','/partners/dashboard','/partners.js','/partners-dashboard.js','/partners.css','/partners-dashboard.css','/assets/partners/poster-1v1.avif'])assert.equal((await fetch(origin+page)).status,200,page);
  const pub=(await call('/api/partners')).body;
  assert.equal(pub.me,null);assert.equal(pub.banners.length,1);
  for(const b of pub.banners)for(const f of [b.preview,b.mov,b.mp4]){const r=await fetch(origin+f.url,{method:'HEAD'});assert.equal(r.status,200,f.url);assert.equal(Number(r.headers.get('content-length')),f.size);}
  assert.match((await fetch(origin+pub.banners[0].mov.url,{method:'HEAD'})).headers.get('content-disposition'),/attachment; filename="spincounter-1v1.mov"/);
  assert.equal((await fetch(origin+pub.banners[0].preview.url,{headers:{range:'bytes=0-9'}})).status,206);
  assert.equal((await fetch(origin+'/assets/partners/other.mov')).status,404);

  assert.equal((await call('/api/partners/me')).status,401);
  assert.equal((await call('/api/partners/apply',null,{channels:['tiktok.com/@a'],contact:'@me'})).status,401);
  const a=await login(A),host=await login(HOST);
  assert.equal((await call('/api/partners/me',a)).body.status,null);
  assert.equal((await call('/api/partners/apply',a,{channels:['tiktok.com/@a'],contact:'@me'})).body.status,'pending');
  for(const [path,b] of [['/api/admin/partners'],['/api/admin/partners/decide',{user:A,status:'approved',rate:50}]])assert.equal((await call(path,a,b)).status,404,'a player gets no answer from '+path);
  assert.equal((await call('/api/admin/overview',host)).body.partnersWaiting,1);
  assert.equal((await call('/api/admin/partners/decide',host,{user:A,status:'approved',rate:50})).status,200);
  let me=(await call('/api/partners/video',a,{url:tiktok(1)})).body;
  assert.equal((await call('/api/admin/partners/count',host,{id:me.list[0].id,views:4000})).status,200);
  assert.equal((await call('/api/partners/address',a,{address:ADDR})).body.address,ADDR);
  assert.equal((await call('/api/admin/partners/pay',host,{user:A,cents:200,address:ADDR})).status,200);
  me=(await call('/api/partners/me',a)).body;assert.equal(me.balance,0);assert.equal(me.paid,200);
  assert.equal((await call('/api/admin/partners/program',host,{minViews:5000,minPayout:2500})).status,200);
  assert.deepEqual((await call('/api/partners')).body.program,{minViews:5000,minPayout:2500,share:10});
  // the code: from a link at sign-in, or typed in before the first top-up
  const mine=(await call('/api/partners/me',a)).body;assert.equal(mine.code,'SPIN0101');assert.equal(mine.playerBonus,5);
  const link=await fetch(origin+'/r/spin0101',{redirect:'manual'});
  const r=await fetch(origin+'/api/test-login',{method:'POST',headers:{origin,'x-spin-action':'1',cookie:link.headers.getSetCookie()[0].split(';')[0]},body:JSON.stringify({id:B})});
  const b=r.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await call('/api/promo',b)).body.creator.code,'SPIN0101');
  assert.equal((await call('/api/partners/me',a)).body.players,1);
  assert.equal((await call('/api/promo/code',host,{code:'nope1'})).status,404);
  assert.equal((await call('/api/promo/code',a,{code:'SPIN0101'})).status,409,'your own code');
  assert.equal((await call('/api/promo/code',host,{code:' spin-0101 '})).body.creator.code,'SPIN0101');
  assert.equal((await call('/api/promo/code',null,{code:'SPIN0101'})).status,401);

  // Steam sign-in comes back to the partner page it started from, and nowhere else
  const back=async next=>{const r=await fetch(origin+'/auth/steam?next='+encodeURIComponent(next),{redirect:'manual'}),to=new URL(new URL(r.headers.get('location')).searchParams.get('openid.return_to'));
   return (await fetch(to,{redirect:'manual',headers:{cookie:r.headers.getSetCookie()[0].split(';')[0]}})).headers.get('location');};
  assert.equal(await back('/partners/dashboard'),'/partners/dashboard?login=failed');
  assert.equal(await back('https://evil.com'),'/?login=failed');
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
