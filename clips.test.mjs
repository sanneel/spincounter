import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {makeClips} from './clips.mjs';

test('hover clips: the list prefers mp4, and videos are sent in byte ranges', async()=>{
 const dir=mkdtempSync(join(tmpdir(),'clips-'));
 const bytes=Buffer.from(Array.from({length:1000},(_,i)=>i%256));
 writeFileSync(join(dir,'card-1v1.mp4'),bytes);
 writeFileSync(join(dir,'card-1v1.webm'),bytes);
 writeFileSync(join(dir,'mode-5v5.webm'),bytes);
 writeFileSync(join(dir,'Bad Name.mp4'),bytes);
 writeFileSync(join(dir,'empty.mp4'),'');
 writeFileSync(join(dir,'notes.txt'),'x');
 const clips=makeClips(pathToFileURL(dir+'/'));
 assert.deepEqual(clips.list,{'card-1v1':'mp4','mode-5v5':'webm'});
 const server=createServer((req,res)=>{if(!clips.serve(req,res,new URL(req.url,'http://x').pathname)){res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  let r=await fetch(base+'/assets/clips/card-1v1.mp4');
  assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'video/mp4');assert.equal(r.headers.get('accept-ranges'),'bytes');
  assert.equal((await r.arrayBuffer()).byteLength,1000);
  r=await fetch(base+'/assets/clips/card-1v1.mp4',{headers:{range:'bytes=100-199'}});
  assert.equal(r.status,206);assert.equal(r.headers.get('content-range'),'bytes 100-199/1000');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes.subarray(100,200));
  r=await fetch(base+'/assets/clips/card-1v1.mp4',{headers:{range:'bytes=-10'}});
  assert.equal(r.status,206);assert.equal(r.headers.get('content-range'),'bytes 990-999/1000');await r.arrayBuffer();
  r=await fetch(base+'/assets/clips/card-1v1.mp4',{headers:{range:'bytes=900-'}});
  assert.equal(r.headers.get('content-range'),'bytes 900-999/1000');await r.arrayBuffer();
  r=await fetch(base+'/assets/clips/card-1v1.mp4',{headers:{range:'bytes=5000-'}});
  assert.equal(r.status,416);await r.arrayBuffer();
  for(const path of ['/assets/clips/card-1v1.webm','/assets/clips/Bad%20Name.mp4','/assets/clips/empty.mp4','/assets/clips/notes.txt','/assets/clips/../clips.mjs']){
   r=await fetch(base+path);assert.equal(r.status,404,path);await r.arrayBuffer();
  }
 }finally{server.close();rmSync(dir,{recursive:true,force:true});}
});

test('hover clips: no clips folder means no clips', ()=>{
 assert.deepEqual(makeClips(pathToFileURL(join(tmpdir(),'no-such-clips-folder-'+Date.now())+'/')).list,{});
});
