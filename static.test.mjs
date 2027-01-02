import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {request} from 'node:http';
import {build} from './server.mjs';

async function serve(t){
 const {server,store}=build({LOCAL_TEST_LOGIN:'yes',DATABASE_PATH:':memory:'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();store.close?.();});
 return (path,headers={})=>new Promise((ok,bad)=>request('http://127.0.0.1:'+server.address().port+path,{headers},r=>{const parts=[];r.on('data',c=>parts.push(c));r.on('end',()=>ok({status:r.statusCode,headers:r.headers,body:Buffer.concat(parts)}));}).on('error',bad).end());
}
const YEAR='public, max-age=31536000, immutable';

test('every file the lobby names exists, carries its version and is kept for a year',async t=>{
 const get=await serve(t),page=await get('/'),html=page.body.toString();
 assert.equal(page.headers['cache-control'],'no-cache');
 const links=text=>[...text.matchAll(/\/[\w./-]+\.(?:css|js|avif|webp|png|jpg|svg|woff2)(?:\?v=[\w-]+)?/g)].map(m=>m[0]);
 const css=(await get('/site.css')).body.toString(),js=(await get('/app.js')).body.toString()+(await get('/promo.js')).body.toString();
 const named=new Set([...links(html),...links(css),...links(js)]);
 assert.ok(named.size>30);
 for(const path of named){
  const r=await get(path);
  assert.equal(r.status,200,path);assert.match(path,/\?v=/);assert.equal(r.headers['cache-control'],YEAR,path);
 }
});

test('only the right version is kept for a year; the rest is asked again',async t=>{
 const get=await serve(t);
 assert.equal((await get('/app.js')).headers['cache-control'],'no-cache');
 assert.equal((await get('/app.js?v=old')).headers['cache-control'],'no-cache');
 assert.equal((await get('/assets/promo/cup.avif?v=old')).headers['cache-control'],'public, max-age=604800');
 const br=await get('/app.js',{'accept-encoding':'gzip, br'});
 assert.equal(br.headers['content-encoding'],'br');assert.deepEqual(brotliDecompressSync(br.body),(await get('/app.js')).body);
});

test('the lobby style sheet holds every part in order',async t=>{
 const get=await serve(t),all=(await get('/site.css')).body.toString();let at=-1;
 for(const f of ['style','coin','promo','lobby','lobby-promos','daily-bonus','packs','deposit']){
  const one=(await get('/'+f+'.css')).body.toString(),i=all.indexOf(one);assert.ok(i>at,f);at=i;
 }
});

test('the banner slide in the page says the same as the one promo.js draws',()=>{
 const html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8'),js=readFileSync(new URL('./public/promo.js',import.meta.url),'utf8');
 const first=js.slice(js.indexOf('const matches=')),of=key=>first.match(new RegExp('\\b'+key+":'([^']*)'"))[1];
 const slide=html.match(/<div class="sc-slide sc-operator active">[^]*?class="sc-copy".*/)[0],text=slide.replace(/<[^>]+>/g,'|').replace(/ \|/g,' ').replace(/\|+/g,'|');
 for(const key of ['tag','lead','emphasis','headline'])assert.ok(text.includes('|'+of(key)),key+': '+text);
 assert.ok(slide.includes('class="sc-hit" aria-label="'+of('action')+'"'),'the slide itself is the button');
 assert.ok(slide.includes('class="sc-cta" aria-hidden="true">'+of('action')+'<'),'the visible label matches the button before hydration');
 assert.ok(slide.includes('class="op-turn"'),'app.js draws the wheel there');
});
