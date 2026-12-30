import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {brotliDecompressSync,gunzipSync} from 'node:zlib';
import {EventEmitter} from 'node:events';
import {makeStatic} from './static.mjs';
import {makeTelemetry} from './telemetry.mjs';

function fakeRes(){
 const res=new EventEmitter();
 Object.assign(res,{headers:{},statusCode:200,headersSent:false,writableFinished:false,
  setHeader(k,v){this.headers[k.toLowerCase()]=v},
  writeHead(status,h={}){this.statusCode=status;for(const [k,v] of Object.entries(h))this.setHeader(k,v);this.headersSent=true;return this},
  end(body){if(!this.headersSent)this.writeHead(this.statusCode);this.body=body;this.writableFinished=true;this.emit('close')}});
 return res;
}

test('static files: versioned links, Brotli or gzip, a year of caching for the versioned copy, 304 when unchanged',()=>{
 const dir=mkdtempSync(join(tmpdir(),'sc-static-'));
 try{
  const big='@font-face{src:url(/a.woff2)}'+'body{color:red}\n'.repeat(200);
  writeFileSync(join(dir,'index.html'),'<link rel="stylesheet" href="/style.css"><a href="/wallet">w</a><img src="/missing.avif">');
  writeFileSync(join(dir,'style.css'),big);writeFileSync(join(dir,'a.woff2'),'font');
  const assets={'/':['index.html','text/html'],'/wallet':['wallet.html','text/html'],'/style.css':['style.css','text/css'],'/a.woff2':['a.woff2','font/woff2']};
  const files=makeStatic(pathToFileURL(dir+'/'),assets);
  const v=files.version('style.css'),stamped=big.replace('/a.woff2','/a.woff2?v='+files.version('a.woff2'));
  let res=fakeRes();files.serve({url:'/',headers:{}},res,'index.html','text/html');
  assert.match(String(res.body),new RegExp('href="/style.css\\?v='+v+'"'));
  assert.match(String(res.body),/href="\/wallet"/,'pages are not stamped');
  assert.match(String(res.body),/src="\/missing.avif"/,'unknown files are left alone');
  assert.equal(res.headers['cache-control'],'no-cache');

  res=fakeRes();files.serve({url:'/style.css?v='+v,headers:{'accept-encoding':'gzip, deflate, br'}},res,'style.css','text/css');
  assert.equal(res.headers['content-encoding'],'br');
  assert.equal(brotliDecompressSync(res.body).toString(),stamped,'the font link in the style sheet is versioned too');
  assert.match(res.headers['cache-control'],/immutable/);

  res=fakeRes();files.serve({url:'/style.css',headers:{'accept-encoding':'gzip'}},res,'style.css','text/css');
  assert.equal(gunzipSync(res.body).toString(),stamped);
  assert.doesNotMatch(res.headers['cache-control'],/immutable/,'an unversioned link is not kept for a year');

  const etag=res.headers.etag;res=fakeRes();files.serve({url:'/style.css',headers:{'if-none-match':etag}},res,'style.css','text/css');
  assert.equal(res.statusCode,304);

  res=fakeRes();files.serve({url:'/style.css?v='+v,headers:{}},res,'style.css','text/css',{owner:true});
  assert.equal(res.headers['cache-control'],undefined,'back office files keep the no-store the server sets');assert.equal(res.headers.etag,undefined);
  assert.equal(files.serve({url:'/x',headers:{}},fakeRes(),'nope.css','text/css'),false);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('telemetry: times routes and outside calls, adds Server-Timing, sends OpenTelemetry spans when an endpoint is set',async()=>{
 const sent=[];
 const exporter=async(url,o)=>{sent.push({url,headers:o.headers,body:JSON.parse(o.body)});return {ok:true,status:200}};
 const t=makeTelemetry({OTEL_EXPORTER_OTLP_ENDPOINT:'https://otel.example/',OTEL_EXPORTER_OTLP_HEADERS:'x-api-key=abc'},{fetcher:exporter,log:{error(){}}});
 try{
  const api=t.fetch(async()=>({ok:true,status:200}));
  const res=fakeRes();
  await t.handle({method:'GET',headers:{traceparent:'00-'+'a'.repeat(32)+'-'+'b'.repeat(16)+'-01'}},res,'GET /api/state',async()=>{await api('https://api.faceit.example/x');res.writeHead(200);res.end('{}');});
  assert.match(res.headers['server-timing'],/^app;dur=\d/);
  const v=t.view();
  assert.equal(v.routes[0].name,'GET /api/state');assert.equal(v.routes[0].count,1);
  assert.equal(v.calls[0].name,'GET api.faceit.example');
  await t.flush();
  assert.equal(sent[0].url,'https://otel.example/v1/traces');
  assert.equal(sent[0].headers['x-api-key'],'abc');
  const spans=sent[0].body.resourceSpans[0].scopeSpans[0].spans;
  const server=spans.find(s=>s.kind===2),client=spans.find(s=>s.kind===3);
  assert.equal(server.traceId,'a'.repeat(32),'continues the caller\'s trace');
  assert.equal(client.parentSpanId,server.spanId,'the outside call is a child of the request');
  assert.ok(BigInt(server.endTimeUnixNano)>=BigInt(server.startTimeUnixNano));
  await assert.rejects(t.fetch(async()=>{throw Object.assign(new Error('t'),{name:'TimeoutError'})})('https://slow.example/'));
  assert.equal(t.view().calls.find(c=>c.name==='GET slow.example').errors,1);
 }finally{t.close()}
});
