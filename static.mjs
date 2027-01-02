import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {brotliCompressSync,gzipSync,constants} from 'node:zlib';

// Text that is worth compressing; pictures, video and woff2 fonts are compressed already.
const TEXT=/^(text\/|image\/svg|application\/json)/;
const YEAR='public, max-age=31536000, immutable';

// The site's own files: read once, compressed once (Brotli, or gzip for older browsers) and kept in memory.
// The pages name each script, style, font and picture with ?v=<hash of the file>, so the browser (or a CDN
// in front of the site) can keep that copy for a year; a changed file gets a new hash and is fetched again.
// A path may stand for several files sent as one, so a page waits for one style sheet instead of eight.
// edit: changes a page's text before it is sent, for what this server has switched off.
// fresh: read the files again on every request (local development, so edits show without a restart).
export function makeStatic(dir,assets,{fresh=false,edit=null}={}){
 const files=new Map(),packs=new Map();
 function load(file){
  const list=[file].flat();file=list.join('+');
  if(!fresh&&files.has(file))return files.get(file);
  let data;try{data=Buffer.concat(list.flatMap((f,i)=>[Buffer.from(i?'\n':''),readFileSync(new URL(f,dir))]))}catch{return null}
  if(edit&&file.endsWith('.html'))data=Buffer.from(edit(data.toString('utf8')));
  if(/\.(html|css|js)$/.test(file))data=Buffer.from(stamp(data.toString('utf8')));
  const hash=createHash('sha1').update(data).digest('base64url').slice(0,10);
  // weak: the same file is sent as Brotli, gzip or plain bytes
  const f={data,hash,etag:'W/"'+hash+'"'};
  if(!fresh)files.set(file,f);
  return f;
 }
 // src="/app.js" -> src="/app.js?v=Ab3..." for every file of ours that a page names (not other pages),
 // and url(/fonts/x.woff2) in a style sheet the same way, so a preloaded font is the one the style uses.
 // Pictures named in full in a script ("/assets/maps/nuke.avif") and in a srcset get it too.
 function stamp(text){
  const v=(all,before,path,after)=>{
   const file=assets[path]?.[0],f=file&&!String(file).endsWith('.html')&&load(file);
   return f?before+path+'?v='+f.hash+after:all;
  };
  return text.replace(/(\s(?:src|href)=")(\/[^"?#]+)(")/g,v).replace(/(url\()(\/[^)"'?#\s]+)(\))/g,v)
   .replace(/(["'\s])(\/[\w./-]+\.(?:avif|webp|png|jpg))(["'\s])/g,v);
 }
 // kept by content hash, so a file read again (fresh) is not compressed again until it changes
 function packed(f,enc){
  const key=enc+f.hash;
  if(!packs.has(key))packs.set(key,enc==='br'
   ?brotliCompressSync(f.data,{params:{[constants.BROTLI_PARAM_QUALITY]:11,[constants.BROTLI_PARAM_SIZE_HINT]:f.data.length}})
   :gzipSync(f.data,{level:9}));
  return packs.get(key);
 }
 // Sends the file; false when it is missing (a picture not added yet must not be cached as missing).
 // owner: a file only the signed-in host gets (the back office); never cached.
 return {
  version:file=>load(file)?.hash,
  // compresses every text file ahead of time, one per tick, so no visitor waits for it after a restart
  warm(){
   if(fresh)return;
   const todo=[...new Set(Object.values(assets).filter(([,t])=>TEXT.test(t)).map(([f])=>f))];
   const next=()=>{const file=todo.shift();if(!file)return;const f=load(file);if(f&&f.data.length>1024){packed(f,'br');packed(f,'gzip')}setImmediate(next)};
   setImmediate(next);
  },
  serve(req,res,file,type,{owner=false}={}){
   const f=load(file);if(!f)return false;
   const v=new URL(req.url,'http://x').searchParams.get('v');
   res.setHeader('Vary','Accept-Encoding');
   if(!owner){
    res.setHeader('Cache-Control',v===f.hash?YEAR:type.startsWith('text/')?'no-cache':'public, max-age=604800');res.setHeader('ETag',f.etag);
    // Cloudflare turns the weak tag into its own and back, so only the hash is compared
    if(req.headers['if-none-match']?.includes('"'+f.hash+'"')){res.writeHead(304);res.end();return true}
   }
   const headers={'Content-Type':type};let body=f.data;
   if(TEXT.test(type)&&body.length>1024){
    const ae=req.headers['accept-encoding']||'',enc=/\bbr\b/.test(ae)?'br':/\bgzip\b/.test(ae)?'gzip':null;
    if(enc){body=packed(f,enc);headers['Content-Encoding']=enc}
   }
   headers['Content-Length']=body.length;
   res.writeHead(200,headers);res.end(body);return true;
  },
 };
}
