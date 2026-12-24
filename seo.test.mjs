import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {build} from './server.mjs';
import {SITE,makeSeo} from './seo.mjs';
import {CHECK} from './seo/parts.mjs';
import {DEFAULT_WHEEL,spin} from './wheel.mjs';
import {draw} from './packs.mjs';

const PACKS=JSON.parse(readFileSync(new URL('./packs.json',import.meta.url),'utf8'));
const LIVE={APP_ORIGIN:SITE,ADMIN_STEAMID:'76561198000000101'};
const LOCAL={LOCAL_TEST_LOGIN:'yes'};
async function start(t,env){
 const app=build({DATABASE_PATH:':memory:',...env},{fetcher:async()=>{throw new Error('no network')}});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.closeAllConnections();app.server.close();});
 const get=(path,{method='GET',host='spincounter.pro',...headers}={})=>new Promise((ok,no)=>request({port:app.server.address().port,host:'127.0.0.1',path,method,headers:{host,...headers}},res=>{
  const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{const raw=Buffer.concat(parts);ok({status:res.statusCode,headers:res.headers,text:(res.headers['content-encoding']==='gzip'?gunzipSync(raw):raw).toString('utf8')});});
 }).on('error',no).end());
 return {...app,get};
}
const urls=xml=>[...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1].slice(SITE.length));
const attr=(html,rx)=>html.match(rx)?.[1];

test('every page in the sitemap answers with its own title, description, canonical and one visible topic',async t=>{
 const {get}=await start(t,LIVE),map=await get('/sitemap.xml');
 assert.match(map.headers['content-type'],/^application\/xml/);
 const paths=urls(map.text),titles=new Set(),descs=new Set(),known=new Set(paths);
 assert.equal(paths.length,12);assert.ok(['/','/ka','/ru','/ru/cs2-1v1','/ka/skin-packs'].every(p=>known.has(p)));
 for(const path of paths){
  const r=await get(path),lang=path.match(/^\/(ka|ru)\b/)?.[1]||'en';
  assert.equal(r.status,200,path);assert.match(r.headers['content-type'],/^text\/html/);assert.equal(r.headers['x-robots-tag'],undefined,path);
  assert.equal(attr(r.text,/<html lang="(\w+)"/),lang);
  const title=attr(r.text,/<title>(.*?)<\/title>/),desc=attr(r.text,/<meta name="description" content="(.*?)">/);
  assert.ok(title.length>=20&&title.length<=65,path+': title '+title.length);assert.ok(desc.length>=100&&desc.length<=175,path+': description '+desc.length);
  assert.ok(!titles.has(title)&&!descs.has(desc),path);titles.add(title);descs.add(desc);
  assert.equal(attr(r.text,/<link rel="canonical" href="(.*?)">/),SITE+path);
  if(path!=='/')assert.equal(r.text.match(/<h1/g).length,1,path);
  const alt=[...r.text.matchAll(/rel="alternate" hreflang="([\w-]+)" href="(.*?)"/g)];
  assert.deepEqual(alt.map(m=>m[1]),['en','ka','ru','x-default']);assert.ok(alt.every(m=>known.has(m[2].slice(SITE.length))));assert.ok(alt.some(m=>m[2]===SITE+path));
  const ld=JSON.parse(attr(r.text,/<script type="application\/ld\+json">(.*?)<\/script>/));assert.equal(ld['@context'],'https://schema.org');
  assert.doesNotMatch(r.text,/undefined|NaN|\[object|\sstyle="|\son\w+="/,path);
 }
});

test('every link and picture on the pages exists',async t=>{
 const {get}=await start(t,LIVE),seen=new Set(),spots=new Set();
 for(const path of urls((await get('/sitemap.xml')).text)){
  const html=(await get(path)).text;
  for(const m of html.matchAll(/(?:href|src)="(\/[^"#]*)/g))seen.add(m[1]);
  for(const m of html.matchAll(/href="(\/[^"#]*)?#([\w-]+)"/g))spots.add((m[1]||path)+'#'+m[2]);
 }
 assert.ok(['/#check','/#about-5v5','/ka#about-bracket','/ru/skin-packs#eagle','/cs2-1v1#own'].every(s=>spots.has(s)));
 for(const s of spots){const [path,id]=s.split('#');assert.ok((await get(path)).text.includes(` id="${id}"`),s);}
 seen.delete('/auth/steam');seen.delete('/admin');seen.add('/og.jpg');
 for(const path of seen)assert.equal((await get(path)).status,200,path);
});

test('only spincounter.pro is open to search engines; other addresses lead there or stay out',async t=>{
 const {get}=await start(t,LIVE);
 const robots=(await get('/robots.txt')).text;
 assert.match(robots,/^User-agent: \*\nDisallow: \/auth\/\n/);assert.ok(robots.includes('Sitemap: '+SITE+'/sitemap.xml'));assert.doesNotMatch(robots,/admin/i);
 for(const path of ['/wallet','/cups'])assert.equal((await get(path)).headers['x-robots-tag'],'noindex',path);
 for(const host of ['www.spincounter.pro','spincounter.onrender.com']){
  const r=await get('/ru/cs2-1v1?a=1',{host});assert.equal(r.status,301);assert.equal(r.headers.location,SITE+'/ru/cs2-1v1?a=1');
  assert.equal((await get('/r/ABCD12',{host})).headers.location,SITE+'/r/ABCD12');
  assert.equal((await get('/healthz',{host})).status,200);
 }
 const slash=await get('/ka/');assert.equal(slash.status,301);assert.equal(slash.headers.location,'/ka');
 assert.equal((await get('/ka/nothing')).status,404);assert.equal((await get('/skin-packs/nothing')).status,404);
 const copy=await start(t,{...LIVE,APP_ORIGIN:'https://spincounter.onrender.com'}),home=await copy.get('/',{host:'spincounter.onrender.com'});
 assert.equal(home.status,200);assert.equal(home.headers['x-robots-tag'],'noindex');
});

test('the back office still looks like any missing page, also for HEAD',async t=>{
 const {get}=await start(t,LIVE);
 for(const method of ['GET','HEAD']){
  const [a,b]=[await get('/admin',{method}),await get('/no-such-page',{method})],strip=h=>{const {date,...rest}=h;return rest;};
  assert.equal(a.status,404);assert.equal(b.status,404);assert.deepEqual(strip(a.headers),strip(b.headers));assert.equal(a.text,b.text);
 }
});

test('HEAD, gzip and ETag work on pages and files',async t=>{
 const {get}=await start(t,LIVE);
 for(const path of ['/','/ru','/style.css','/og.jpg','/healthz']){const r=await get(path,{method:'HEAD'});assert.equal(r.status,200,path);assert.equal(r.text,'');}
 const r=await get('/cs2-1v1',{'accept-encoding':'gzip'});assert.equal(r.headers['content-encoding'],'gzip');assert.match(r.text,/<h1>/);
 assert.equal((await get('/cs2-1v1',{'if-none-match':r.headers.etag})).status,304);
});

test('pages show the real prices, chances and commission, and the lobby arrives with its packs',async t=>{
 const app=await start(t,LOCAL);
 let packs;for(let i=0;i<50&&!packs?.length;i++){packs=JSON.parse((await app.get('/api/packs')).text).packs;if(!packs.length)await new Promise(r=>setTimeout(r,20));}
 const tiger=packs.find(p=>p.id==='tiger'),html=(await app.get('/skin-packs')).text.match(/<section class="pg-pack pk-tiger"[\s\S]*?<\/section>/)[0];
 for(const s of tiger.skins)assert.ok(html.includes(`<strong>${s.value} SD</strong><em>chance ${(s.chance/1000).toFixed(s.chance<1000?2:1)}%</em>`),s.name);
 const sure=tiger.skins.filter(s=>s.value>=tiger.price).reduce((n,s)=>n+s.chance,0)/1000;assert.ok(html.includes(`at least the price of the pack is ${sure.toFixed(1)}%`));assert.ok(html.includes('href="/#/packs/tiger"'));
 assert.match((await app.get('/cs2-1v1')).text,/SpinCounter keeps 10%[\s\S]*<td>18&nbsp;SD<\/td>/);
 for(const s of DEFAULT_WHEEL.segments)assert.ok((await app.get('/ru')).text.includes(`<th scope="row">${s.times}x</th><td>${s.weight/100}%</td>`));
 const lobby=(await app.get('/')).text;
 assert.match(lobby,/<div id="banner" class="sc-slider"><div class="sc-stage">/);
 assert.match(lobby,/<html lang="en" data-theme="dark" class="has-packs">/);assert.equal(lobby.match(/class="pk-card /g).length,6);assert.doesNotMatch(lobby,/<!--head-->|<!--check-->|<!--pages-->/);
});

test('without packs there are no pack pages and no links to them',async t=>{
 const {get}=await start(t,{...LIVE,SKIN_PACKS:'no'}),paths=urls((await get('/sitemap.xml')).text);
 assert.equal(paths.length,9);assert.equal((await get('/skin-packs')).status,404);
 for(const path of paths)assert.doesNotMatch((await get(path)).text,/href="[^"]*skin-packs/,path);
});

test('pages never claim test points are worthless once payments are real',()=>{
 const d={test:false,cut:10,first:13,min:1,max:1000,start:1000,wheel:[{times:3,chance:80}],back:90,packBack:90,packs:[]},seo=makeSeo({packs:PACKS,data:()=>d});
 for(const path of seo.paths().filter(p=>p!=='/'))assert.doesNotMatch(seo.page(path),/in testing|no cash value|тест(?:ир|ов)|денежной стоимости|ტესტირებ|სატესტო|ფულადი ღირებულება/,path);
});

test('the script players can check a result with gives the same result as the server',async()=>{
 const seed='ab'.repeat(32),run=async(id,size)=>{
  let out;const code=CHECK.replace('PASTE THE SEED',seed).replace('id="tiger"',`id="${id}"`).replace('size=100000','size='+size);
  await new (async()=>{}).constructor('crypto','console',code)(webcrypto,{log:x=>out=x});return out;
 };
 assert.equal(await run('tiger',100000),draw([{chance:100000}],seed,'tiger').roll);
 assert.equal(await run('match-1',10000),spin(DEFAULT_WHEEL,seed,'match-1').roll);
});
