// The partner program (/partners): creators put a SpinCounter banner in their TikTok, Shorts
// or Reels and are paid for the views, in USDT on TRON (TRC-20).
//
// - A creator signs in with Steam and applies with their channels and a contact.
// - The host approves with a rate (US cents per 1,000 views), or declines with a reason.
// - The partner adds video links; the host opens each video, types in its views, and the
//   video earns views × rate. The views can be counted again later: earnings follow them.
// - A video keeps the rate it was first counted at; a new rate is for videos counted after it.
// - Payouts are sent by hand from the host's own wallet and written down here. Nothing in this
//   file moves money, and none of it touches the players' SD balances.
//
// All amounts are whole US cents.
import {isTronAddress} from './crypto/tron.mjs';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const text=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const MAX_CHANNELS=3, MAX_IN_REVIEW=50;
export const DEFAULT_PROGRAM=Object.freeze({minViews:1000,minPayout:1000});

function int(v,lo,hi,name){const n=typeof v==='string'&&!v.trim()?NaN:Number(v);if(!Number.isInteger(n)||n<lo||n>hi)throw fail(400,`${name} must be a whole number from ${lo} to ${hi}`);return n;}
export function parseProgram(raw){
 const d=DEFAULT_PROGRAM;
 return {minViews:int(raw?.minViews??d.minViews,0,1e7,'Smallest view count'),minPayout:int(raw?.minPayout??d.minPayout,0,1e6,'Smallest payout (cents)')};
}

function link(raw){
 let s=text(raw,300);if(!s)return null;
 if(!/^https?:\/\//i.test(s))s='https://'+s;
 try{const u=new URL(s);return {host:u.hostname.toLowerCase().replace(/^(www|m)\./,''),path:u.pathname.replace(/\/+$/,''),params:u.searchParams};}catch{return null}
}
// A video link → {platform,key,url}: key is the same for every way to write one video's link.
// short: a TikTok share link, which only TikTok can turn into the video's own link.
export function parseVideo(raw){
 const u=link(raw);let m;
 if(!u)return null;
 if(u.host==='tiktok.com'&&(m=u.path.match(/^\/@([\w.]{1,30})\/video\/(\d{8,25})$/)))return {platform:'tiktok',key:'tiktok:'+m[2],url:'https://www.tiktok.com/@'+m[1]+'/video/'+m[2]};
 if((u.host==='vm.tiktok.com'||u.host==='vt.tiktok.com')&&(m=u.path.match(/^\/(\w{5,20})$/)))return {platform:'tiktok',short:true,key:'tiktok:'+m[1],url:'https://'+u.host+'/'+m[1]+'/'};
 if(u.host==='tiktok.com'&&(m=u.path.match(/^\/t\/(\w{5,20})$/)))return {platform:'tiktok',short:true,key:'tiktok:'+m[1],url:'https://www.tiktok.com/t/'+m[1]+'/'};
 if(u.host==='youtube.com'||u.host==='youtu.be'){
  const id=u.host==='youtu.be'?u.path.slice(1):u.path==='/watch'?u.params.get('v'):u.path.match(/^\/shorts\/([^/]+)$/)?.[1];
  if(/^[\w-]{11}$/.test(id||''))return {platform:'youtube',key:'youtube:'+id,url:'https://www.youtube.com/shorts/'+id};
 }
 if(u.host==='instagram.com'&&(m=u.path.match(/^(?:\/[\w.]{1,30})?\/(?:reel|reels|p)\/([\w-]{5,40})$/)))return {platform:'instagram',key:'instagram:'+m[1],url:'https://www.instagram.com/reel/'+m[1]+'/'};
 return null;
}
// A channel link → {platform,name,url}
export function parseChannel(raw){
 const u=link(raw);let m;
 if(!u)return null;
 if(u.host==='tiktok.com'&&(m=u.path.match(/^\/@([\w.]{1,30})$/)))return {platform:'tiktok',name:'@'+m[1],url:'https://www.tiktok.com/@'+m[1]};
 if(u.host==='youtube.com'){
  let path;try{path=decodeURIComponent(u.path);}catch{return null}
  if((m=path.match(/^\/@([\p{L}\p{N}_.·-]{3,30})(?:\/(?:shorts|videos|featured))?$/u)))return {platform:'youtube',name:'@'+m[1],url:'https://www.youtube.com/@'+encodeURIComponent(m[1])};
  if((m=path.match(/^\/channel\/(UC[\w-]{22})(?:\/(?:shorts|videos|featured))?$/)))return {platform:'youtube',name:m[1],url:'https://www.youtube.com/channel/'+m[1]};
 }
 if(u.host==='instagram.com'&&(m=u.path.match(/^\/([\w.]{1,30})(?:\/reels)?$/))&&!['p','reel','reels','explore','stories'].includes(m[1]))return {platform:'instagram',name:'@'+m[1],url:'https://www.instagram.com/'+m[1]+'/'};
 return null;
}

export function makePartners({store,fetcher=fetch,program=()=>DEFAULT_PROGRAM,now=()=>Date.now()}){
 const {db,tx}=store.money;
 db.exec(`
  -- status: pending, approved, declined, paused. rate: cents per 1,000 views. note: what the partner is told.
  CREATE TABLE IF NOT EXISTS partners(user TEXT PRIMARY KEY,status TEXT NOT NULL,channels TEXT NOT NULL,contact TEXT NOT NULL,rate INTEGER NOT NULL DEFAULT 0,address TEXT,note TEXT,applied INTEGER NOT NULL,decided INTEGER);
  -- status: review, counted, declined. One video belongs to one partner (key).
  CREATE TABLE IF NOT EXISTS partner_videos(id INTEGER PRIMARY KEY,user TEXT NOT NULL,platform TEXT NOT NULL,key TEXT NOT NULL UNIQUE,url TEXT NOT NULL,status TEXT NOT NULL,views INTEGER NOT NULL DEFAULT 0,rate INTEGER,earned INTEGER NOT NULL DEFAULT 0,note TEXT,added INTEGER NOT NULL,counted INTEGER);
  CREATE INDEX IF NOT EXISTS partner_videos_user ON partner_videos(user,added);
  CREATE INDEX IF NOT EXISTS partner_videos_status ON partner_videos(status,added);
  -- payouts the host sent, never edited
  CREATE TABLE IF NOT EXISTS partner_payouts(id INTEGER PRIMARY KEY,user TEXT NOT NULL,cents INTEGER NOT NULL,address TEXT NOT NULL,tx TEXT,actor TEXT NOT NULL,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS partner_payouts_user ON partner_payouts(user,at);`);
 const q={
  get:db.prepare('SELECT * FROM partners WHERE user=?'),
  apply:db.prepare("INSERT INTO partners(user,status,channels,contact,applied) VALUES(?,'pending',?,?,?) ON CONFLICT(user) DO UPDATE SET status='pending',channels=excluded.channels,contact=excluded.contact,applied=excluded.applied,note=NULL"),
  decide:db.prepare('UPDATE partners SET status=?,rate=?,note=?,decided=? WHERE user=?'),
  address:db.prepare('UPDATE partners SET address=? WHERE user=?'),
  addVideo:db.prepare("INSERT INTO partner_videos(user,platform,key,url,status,added) VALUES(?,?,?,?,'review',?)"),
  video:db.prepare('SELECT * FROM partner_videos WHERE id=?'),
  byKey:db.prepare('SELECT user FROM partner_videos WHERE key=?'),
  videos:db.prepare('SELECT * FROM partner_videos WHERE user=? ORDER BY added DESC,id DESC LIMIT ?'),
  inReview:db.prepare("SELECT COUNT(*) AS n FROM partner_videos WHERE user=? AND status='review'"),
  dropVideo:db.prepare("DELETE FROM partner_videos WHERE id=? AND user=? AND status='review'"),
  setVideo:db.prepare('UPDATE partner_videos SET status=?,views=?,rate=?,earned=?,note=?,counted=? WHERE id=?'),
  sums:db.prepare("SELECT COUNT(*) AS videos,COALESCE(SUM(earned),0) AS earned,COALESCE(SUM(CASE WHEN status='counted' THEN views END),0) AS views FROM partner_videos WHERE user=?"),
  paid:db.prepare('SELECT COALESCE(SUM(cents),0) AS n FROM partner_payouts WHERE user=?'),
  payouts:db.prepare('SELECT cents,address,tx,at FROM partner_payouts WHERE user=? ORDER BY at DESC,id DESC LIMIT 200'),
  pay:db.prepare('INSERT INTO partner_payouts(user,cents,address,tx,actor,at) VALUES(?,?,?,?,?,?)'),
  list:db.prepare("SELECT p.*,pr.name FROM partners p LEFT JOIN profiles pr ON pr.user=p.user ORDER BY (p.status='pending') DESC,CASE WHEN p.status='pending' THEN p.applied END,p.applied DESC LIMIT 500"),
  videosAdmin:db.prepare("SELECT v.*,pr.name FROM partner_videos v LEFT JOIN profiles pr ON pr.user=v.user ORDER BY (v.status='review') DESC,CASE WHEN v.status='review' THEN v.added END,v.counted DESC LIMIT 300"),
  waiting:db.prepare("SELECT (SELECT COUNT(*) FROM partners WHERE status='pending')+(SELECT COUNT(*) FROM partner_videos WHERE status='review') AS n"),
 };
 const need=user=>{const p=q.get.get(user);if(!p)throw fail(404,'No partner application for this account');return p;};
 const money=user=>{const s=q.sums.get(user),paid=q.paid.get(user).n;return {videos:s.videos,views:s.views,earned:s.earned,paid,balance:s.earned-paid};};
 const videoRow=v=>({id:v.id,platform:v.platform,url:v.url,status:v.status,views:v.views,rate:v.rate,earned:v.earned,note:v.note,added:v.added,counted:v.counted});

 // ---- the partner's side ----
 function apply(user,{channels,contact}){
  const cur=q.get.get(user);
  if(cur&&cur.status!=='declined')throw fail(409,cur.status==='pending'?'Your application is already in review':'You are already a partner');
  const given=(Array.isArray(channels)?channels:[channels]).map(x=>text(x,300)).filter(Boolean);
  if(!given.length)throw fail(400,'Add the link to your channel');
  if(given.length>MAX_CHANNELS)throw fail(400,'Up to '+MAX_CHANNELS+' channels');
  const list=given.map(x=>{const c=parseChannel(x);if(!c)throw fail(400,'This is not a TikTok, YouTube or Instagram channel link: '+x.slice(0,80));return c;});
  const how=text(contact,80);if(how.length<3)throw fail(400,'Add a contact: Telegram, Discord or email');
  q.apply.run(user,JSON.stringify([...new Map(list.map(c=>[c.url.toLowerCase(),c])).values()]),how,now());
  store.log('auto','partner-applied',user,list.map(c=>c.url).join(' '));
  return view(user);
 }
 // A TikTok share link leads to the video's own link; if TikTok does not answer, the short one is kept.
 async function expand(v){
  try{
   const r=await fetcher(v.url,{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});
   const full=parseVideo(r.headers.get('location'));
   if(full&&!full.short)return full;
  }catch{}
  return v;
 }
 async function addVideo(user,raw){
  const open=()=>{const p=need(user);if(p.status!=='approved')throw fail(409,p.status==='paused'?'Your account is paused':'You can add videos once your application is approved');
   if(q.inReview.get(user).n>=MAX_IN_REVIEW)throw fail(429,MAX_IN_REVIEW+' of your videos are waiting for review. Add more when some are counted');};
  open();
  let v=parseVideo(raw);if(!v)throw fail(400,'Paste the link to one TikTok, YouTube Shorts or Instagram Reels video');
  if(v.short){v=await expand(v);open();}
  const owner=q.byKey.get(v.key);
  if(owner)throw fail(409,owner.user===user?'You already added this video':'This video was added by another partner');
  q.addVideo.run(user,v.platform,v.key,v.url,now());
  return view(user);
 }
 function removeVideo(user,id){if(!q.dropVideo.run(Number(id)||0,user).changes)throw fail(409,'Only a video still in review can be removed');return view(user);}
 function setAddress(user,address){
  const p=need(user);if(p.status!=='approved'&&p.status!=='paused')throw fail(409,'Add your payout address once your application is approved');
  const a=text(address,64);if(!isTronAddress(a))throw fail(400,'This is not a TRON (TRC-20) address. It starts with T and has 34 characters');
  if(a!==p.address){q.address.run(a,user);store.log(user,'partner-address',user,(p.address||'none')+' → '+a);}
  return view(user);
 }
 function view(user){
  const p=q.get.get(user);if(!p)return {status:null};
  const out={status:p.status,channels:JSON.parse(p.channels),contact:p.contact,note:p.note,applied:p.applied};
  if(p.status!=='approved'&&p.status!=='paused')return out;
  return {...out,rate:p.rate,address:p.address,...money(user),list:q.videos.all(user,500).map(videoRow),payouts:q.payouts.all(user)};
 }

 // ---- the host's side ----
 function decide(actor,user,{status,rate,note}){
  const p=need(user),from={approved:['pending','declined','approved','paused'],declined:['pending'],paused:['approved']}[status];
  if(!from)throw fail(400,'status: approved, declined or paused');
  if(!from.includes(p.status))throw fail(409,'This partner is '+p.status);
  const cents=status==='approved'?int(rate,1,10000,'Rate (cents per 1,000 views)'):p.rate,why=text(note,300)||null;
  q.decide.run(status,cents,why,now(),user);
  store.log(actor,'partner-'+status,user,[status==='approved'&&cents+'¢ per 1,000 views',why].filter(Boolean).join(' · ')||null);
 }
 function count(actor,id,views){
  const v=q.video.get(Number(id)||0);if(!v)throw fail(404,'No such video');
  const n=int(views,0,1e10,'Views'),rate=v.rate??need(v.user).rate;
  const earned=n>=program().minViews?Math.floor(n*rate/1000):0;
  q.setVideo.run('counted',n,rate,earned,null,now(),v.id);
  store.log(actor,'partner-video',v.user,v.url+' · '+n+' views · '+earned+'¢');
 }
 function declineVideo(actor,id,note){
  const v=q.video.get(Number(id)||0);if(!v)throw fail(404,'No such video');
  const why=text(note,300);if(!why)throw fail(400,'Write the reason: the partner sees it');
  q.setVideo.run('declined',v.views,v.rate,0,why,now(),v.id);
  store.log(actor,'partner-video-declined',v.user,v.url+' · '+why);
 }
 // Writes down a payout already sent. address: the one the host sent to, so a change made meanwhile is noticed.
 function pay(actor,user,{cents,address,tx:hash}){
  const h=text(hash,80).toLowerCase()||null;
  if(h&&!/^[0-9a-f]{64}$/.test(h))throw fail(400,'A TRON transaction ID has 64 characters, 0-9 and a-f');
  tx(()=>{
   const p=need(user),balance=money(user).balance;
   if(!p.address)throw fail(409,'This partner has not added a payout address yet');
   if(address!==p.address)throw fail(409,'The partner changed the payout address. Reload and check it');
   const n=int(cents,1,1e9,'Amount (cents)');
   if(n>balance)throw fail(409,'That is more than the '+(balance/100).toFixed(2)+' USDT this partner is owed');
   q.pay.run(user,n,p.address,h,actor,now());
  });
  store.log(actor,'partner-paid',user,(cents/100).toFixed(2)+' USDT to '+address+(h?' · '+h:''));
 }
 const adminView=()=>({program:program(),
  partners:q.list.all().map(p=>({user:p.user,name:p.name??null,status:p.status,channels:JSON.parse(p.channels),contact:p.contact,rate:p.rate,address:p.address,note:p.note,applied:p.applied,...money(p.user)})),
  videos:q.videosAdmin.all().map(v=>({...videoRow(v),user:v.user,name:v.name??null}))});

 return {apply,addVideo,removeVideo,setAddress,view,decide,count,declineVideo,pay,adminView,waiting:()=>q.waiting.get().n,status:user=>q.get.get(user)?.status??null};
}
