// Load test against a private copy of the site on this computer (mock provider,
// no Steam, no DatHost). It never touches a deployed server.
//   node loadtest.mjs [signedInUsers=2000] [openTables=500] [seconds=8]
import {fork} from 'node:child_process';
import {Agent,request} from 'node:http';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ids=n=>Array.from({length:n},(_,i)=>String(76561198000000000n+BigInt(1000+i)));
const self=fileURLToPath(import.meta.url);

if(process.argv[2]==='serve'){
 const port=Number(process.argv[3]),users=Number(process.argv[4]);
 const {build}=await import('./server.mjs');
 // a real database file, so the numbers include writing to disk
 const db=join(mkdtempSync(join(tmpdir(),'spin-load-')),'load.db');
 build({DATABASE_PATH:db,LOCAL_TEST_LOGIN:'yes',APP_ORIGIN:'http://127.0.0.1:'+port,STEAM_ALLOWLIST:ids(users).join(',')}).server.listen(port,'127.0.0.1',()=>process.send('up'));
 process.on('message',()=>process.send({cpu:process.cpuUsage(),rss:process.memoryUsage().rss}));
}else{
 const USERS=Number(process.argv[2]||2000),TABLES=Number(process.argv[3]||500),SECONDS=Number(process.argv[4]||8);
 const PORT=3900+Math.floor(Math.random()*90),ORIGIN='http://127.0.0.1:'+PORT,CONCURRENCY=100;
 const child=fork(self,['serve',String(PORT),String(USERS)]);
 await new Promise((ok,bad)=>{child.once('message',ok);child.once('exit',()=>bad(new Error('server did not start')))});
 const agent=new Agent({keepAlive:true,maxSockets:CONCURRENCY});
 const call=(path,{cookie,body,headers={}}={})=>new Promise((ok,bad)=>{
  const data=body?JSON.stringify(body):null;
  const req=request(ORIGIN+path,{agent,method:data?'POST':'GET',headers:{...(data?{Origin:ORIGIN,'X-Spin-Action':'1','Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{}),...(cookie?{Cookie:cookie}:{}),...headers}},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}));
  });
  req.on('error',bad);req.end(data);
 });
 const pool=async(items,work)=>{let i=0;await Promise.all(Array.from({length:CONCURRENCY},async()=>{while(i<items.length){const n=i++;await work(items[n],n)}}))};
 const stats=()=>new Promise(ok=>{child.once('message',ok);child.send('stats')});

 let t=Date.now();
 const cookies=[];
 await pool(ids(USERS),async(id,n)=>{const r=await call('/api/test-login',{body:{id}});cookies[n]=r.headers['set-cookie'][0].split(';')[0];});
 console.log(`login: ${USERS} users in ${((Date.now()-t)/1000).toFixed(1)}s`);
 let signedIn=0;
 await pool(cookies,async cookie=>{if(JSON.parse((await call('/api/state',{cookie})).bytes).me)signedIn++;});
 console.log(`still signed in: ${signedIn} of ${USERS}`);

 const formats=[['spin','1v1'],['classic','5v5'],['classic','1v1'],['spin','1v1awp'],['classic','2v2']],stakes=[5,10,25,50,100];
 let opened=0;const refused=new Map();
 await pool(cookies.slice(0,TABLES),async(cookie,n)=>{
  const [kind,format]=formats[n%formats.length];
  const r=await call('/api/tables',{cookie,body:{kind,format,stake:stakes[n%stakes.length]}});
  if(r.status===200)opened++;else{const why=JSON.parse(r.bytes).error;refused.set(why,(refused.get(why)||0)+1);}
 });
 console.log(`tables opened: ${opened} of ${TABLES}`+[...refused].map(([why,n])=>`  (${n} refused: ${why})`).join(''));

 // The home page polls /api/state; measure what one server process can answer.
 const viewers=cookies.slice(TABLES).length?cookies.slice(TABLES):cookies;
 const tags=new Map();
 for(const [label,cookieFor,remember] of [['signed out',()=>undefined],['signed in ',n=>viewers[n%viewers.length]],['unchanged ',n=>viewers[n%100%viewers.length],true]]){
  const times=[];let bytes=0,done=0,errors=0,i=0;
  const before=await stats(),start=Date.now(),end=start+SECONDS*1000;
  await Promise.all(Array.from({length:CONCURRENCY},async()=>{
   while(Date.now()<end){
    const at=performance.now();
    const cookie=cookieFor(i++),tag=remember&&tags.get(cookie);
    const r=await call('/api/state',{cookie,headers:{'Accept-Encoding':'gzip',...(tag?{'If-None-Match':tag}:{})}});
    if(remember)tags.set(cookie,r.headers.etag);
    times.push(performance.now()-at);done++;bytes+=r.bytes.length;if(r.status>=400)errors++;
   }
  }));
  const secs=(Date.now()-start)/1000,after=await stats();
  const cpu=(after.cpu.user+after.cpu.system-before.cpu.user-before.cpu.system)/1e6/secs;
  times.sort((a,b)=>a-b);
  console.log(`${label}: ${Math.round(done/secs)} req/s, p50 ${times[done>>1].toFixed(0)}ms, p95 ${times[Math.floor(done*.95)].toFixed(0)}ms, ${(bytes/done/1024).toFixed(1)} KB/answer, server CPU ${(cpu*100).toFixed(0)}%, errors ${errors}`);
 }
 {
  const players=cookies.slice(0,TABLES),times=[];let reads=0,writes=0,errors=0,i=0;
  const start=Date.now(),end=start+SECONDS*1000;
  await Promise.all(Array.from({length:CONCURRENCY},async(_,worker)=>{
   while(Date.now()<end){
    const n=i++;
    if(worker<10){
     const cookie=players[n%players.length];
     await call('/api/leave',{cookie,body:{}});
     const at=performance.now();
     const r=await call('/api/play',{cookie,body:{kind:'classic',format:'1v1',stake:stakes[n%stakes.length]},headers:{'Accept-Encoding':'gzip'}});
     times.push(performance.now()-at);writes+=2;if(r.status!==200)errors++;
    }else{await call('/api/state',{cookie:viewers[n%viewers.length],headers:{'Accept-Encoding':'gzip'}});reads++;}
   }
  }));
  const secs=(Date.now()-start)/1000;times.sort((a,b)=>a-b);
  console.log(`mixed: ${Math.round(reads/secs)} reads/s + ${Math.round(writes/secs)} seat changes/s, quick play p95 ${times[Math.floor(times.length*.95)].toFixed(0)}ms, refused ${errors}`);
 }
 console.log(`server memory: ${((await stats()).rss/1048576).toFixed(0)} MB`);
 child.kill();agent.destroy();
}
