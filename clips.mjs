// Short silent video clips that play when a card is hovered (see CLIPS.md).
// Clips live in public/assets/clips as <name>.mp4 or <name>.webm. The folder is read
// once at start, so a clip shows up after the next deploy. Videos are sent in byte
// ranges, which Safari (every iPhone) needs before it plays an .mp4.
import {createReadStream,readdirSync,statSync} from 'node:fs';

const NAME=/^[a-z0-9-]{1,48}$/;
const TYPES={mp4:'video/mp4',webm:'video/webm'};

// Sends {url,size,type} from disk, whole or the byte range the browser asked for.
export function sendFile(req,res,f){
 res.setHeader('Cache-Control','public, max-age=604800');
 res.setHeader('Accept-Ranges','bytes');
 const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
 let start=0,end=f.size-1,status=200;
 if(range&&(range[1]||range[2])){
  if(range[1]){start=Number(range[1]);if(range[2])end=Math.min(Number(range[2]),f.size-1);}
  else start=Math.max(0,f.size-Number(range[2]));
  if(start>end||start>=f.size){res.writeHead(416,{'Content-Range':'bytes */'+f.size});res.end();return;}
  status=206;res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+f.size);
 }
 res.writeHead(status,{'Content-Type':f.type,'Content-Length':end-start+1});
 if(req.method==='HEAD'){res.end();return;}
 createReadStream(f.url,{start,end}).on('error',()=>res.destroy()).pipe(res);
}

export function makeClips(dir=new URL('./public/assets/clips/',import.meta.url)){
 const files=new Map(),list={};
 let names=[];try{names=readdirSync(dir);}catch{}
 // .mp4 wins over .webm: it plays everywhere
 for(const file of names.sort((a,b)=>a.endsWith('.mp4')?-1:b.endsWith('.mp4')?1:0)){
  const m=file.match(/^(.+)\.(mp4|webm)$/);
  if(!m||!NAME.test(m[1])||list[m[1]])continue;
  const url=new URL(file,dir);
  let size=0;try{size=statSync(url).size;}catch{continue;}
  if(!size)continue;
  list[m[1]]=m[2];files.set('/assets/clips/'+file,{url,size,type:TYPES[m[2]]});
 }
 // Answers a request for a clip; false when the path is not one.
 function serve(req,res,path){
  const f=files.get(path);
  if(!f)return false;
  sendFile(req,res,f);return true;
 }
 return {list,serve};
}
