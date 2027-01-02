// The partner program (/partners): creators put a SpinCounter banner and their code in their
// TikTok, Shorts or Reels and earn a share of what the house keeps from the players who use
// the code, in USDT on TRON (TRC-20).
//
// - A creator signs in with Steam and applies with their channels and a contact.
// - The host approves with a code and a share (percent), or declines with a reason.
// - A player enters the code before their first top-up (or opens /r/CODE) and gets a little
//   more on it (promotions.mjs: creator). Before that top-up they can still change the code.
// - After each of that player's matches the partner earns share × what the house keeps from the
//   entry: entry × the wheel's edge on SpinCounter, the entry's part of the commission on 1v1 and
//   5v5. It is the average, not that match's result, so one lucky player never makes it negative.
//   Accounts linked to the partner's own (same connection, payout address or ID) earn nothing.
// - A rate per 1,000 views can be added on top; it is 0 unless the host sets it.
// - With a rate, the partner adds video links; the host opens each video, types in its views, and the
//   video earns views × rate. The views can be counted again later: earnings follow them.
// - A video keeps the rate it was first counted at; a new rate is for videos counted after it.
// - Payouts are sent by hand from the host's own wallet and written down here. Nothing in this
//   file moves money, and none of it touches the players' SD balances.
//
// All amounts are whole US cents; shares are kept in millionths of a dollar, so small ones add up.
import {isTronAddress} from './crypto/tron.mjs';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const text=(v,max)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const MAX_CHANNELS=3, MAX_IN_REVIEW=50;
export const DEFAULT_PROGRAM=Object.freeze({minViews:1000,minPayout:1000,share:10});
const SHARE_MAX=50;
export const cleanCode=v=>String(v??'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);

function int(v,lo,hi,name){const n=typeof v==='string'&&!v.trim()?NaN:Number(v);if(!Number.isInteger(n)||n<lo||n>hi)throw fail(400,`${name} must be a whole number from ${lo} to ${hi}`);return n;}
export function parseProgram(raw){
 const d=DEFAULT_PROGRAM;
 return {minViews:int(raw?.minViews??d.minViews,0,1e7,'Smallest view count'),minPayout:int(raw?.minPayout??d.minPayout,0,1e6,'Smallest payout (cents)'),share:int(raw?.share??d.share,0,SHARE_MAX,'Share for new partners (percent)')};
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

export function makePartners({store,fetcher=fetch,program=()=>DEFAULT_PROGRAM,now=()=>Date.now(),linked=()=>false}){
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
  CREATE INDEX IF NOT EXISTS partner_payouts_user ON partner_payouts(user,at);
  -- which partner's code a player used
  CREATE TABLE IF NOT EXISTS partner_players(player TEXT PRIMARY KEY,partner TEXT NOT NULL,code TEXT NOT NULL,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS partner_players_partner ON partner_players(partner);
  CREATE TABLE IF NOT EXISTS partner_shares(id INTEGER PRIMARY KEY,partner TEXT NOT NULL,player TEXT NOT NULL,micro INTEGER NOT NULL,ref TEXT,at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS partner_shares_partner ON partner_shares(partner);`);
 const cols=db.columns('partners');
 if(!cols.has('code'))db.exec('ALTER TABLE partners ADD COLUMN code TEXT');
 if(!cols.has('share'))db.exec('ALTER TABLE partners ADD COLUMN share INTEGER NOT NULL DEFAULT 0');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS partners_code ON partners(code)');
 const q={
  get:db.prepare('SELECT * FROM partners WHERE user=?'),
  apply:db.prepare("INSERT INTO partners(user,status,channels,contact,applied) VALUES(?,'pending',?,?,?) ON CONFLICT(user) DO UPDATE SET status='pending',channels=excluded.channels,contact=excluded.contact,applied=excluded.applied,note=NULL"),
  decide:db.prepare('UPDATE partners SET status=?,rate=?,note=?,decided=?,code=?,share=? WHERE user=?'),
  byCode:db.prepare('SELECT * FROM partners WHERE code=?'),
  player:db.prepare('SELECT pp.code,pp.partner,p.share,p.status FROM partner_players pp JOIN partners p ON p.user=pp.partner WHERE pp.player=?'),
  join:db.prepare('INSERT INTO partner_players(player,partner,code,at) VALUES(?,?,?,?) ON CONFLICT(player) DO UPDATE SET partner=excluded.partner,code=excluded.code,at=excluded.at'),
  earn:db.prepare('INSERT INTO partner_shares(partner,player,micro,ref,at) VALUES(?,?,?,?,?)'),
  shares:db.prepare('SELECT COALESCE(SUM(micro),0) AS n FROM partner_shares WHERE partner=?'),
  players:db.prepare("SELECT COUNT(*) AS n,COUNT(*) FILTER (WHERE EXISTS(SELECT 1 FROM ledger l WHERE l.user=pp.player AND l.kind='deposit')) AS paying FROM partner_players pp WHERE pp.partner=?"),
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
 const money=user=>{const s=q.sums.get(user),paid=q.paid.get(user).n,fromCode=Math.floor(q.shares.get(user).n/1e4),earned=s.earned+fromCode;return {videos:s.videos,views:s.views,fromCode,earned,paid,balance:earned-paid};};
 const crowd=user=>{const c=q.players.get(user);return {players:c.n,paying:c.paying};};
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
   if(!p.rate)throw fail(409,'You earn from your code, so there are no videos to add');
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
  return {...out,code:p.code,share:p.share,...crowd(user),rate:p.rate,address:p.address,...money(user),list:q.videos.all(user,500).map(videoRow),payouts:q.payouts.all(user)};
 }

 // ---- the players who use a code ----
 // The partner behind a code, if this player may use it.
 function partnerFor(player,raw){
  const p=q.byCode.get(cleanCode(raw)||'-');
  if(!p||p.status!=='approved')throw fail(404,'No such code');
  if(p.user===player)throw fail(409,'This is your own code');
  if(linked(player,p.user))throw fail(409,'An account linked to yours owns this code');
  return p;
 }
 // The caller checks that the player has not topped up yet (promotions.mjs: canUseCode).
 function useCode(player,raw){
  const p=partnerFor(player,raw);
  if(q.player.get(player)?.partner!==p.user){q.join.run(player,p.user,p.code,now());store.log('auto','partner-code',player,p.code+' · partner '+p.user);}
  return p.code;
 }
 const hasCode=raw=>q.byCode.get(cleanCode(raw)||'-')?.status==='approved';
 const creatorOf=player=>{const r=q.player.get(player);return r?.status==='approved'?{partner:r.partner,code:r.code}:null;};
 // After a match is paid. edge: the wheel's house edge (0.14 = 14%).
 function onResult(r,edge){
  if(String(r.tableId).startsWith('demo-'))return;
  const kept=r.kind==='spin'?r.stake*edge:r.pot>0?r.stake*(r.pot-r.prize)/r.pot:0;
  if(!(kept>0))return;
  for(const player of r.players){
   const c=q.player.get(player);
   if(!c||c.status!=='approved'||!c.share||linked(player,c.partner))continue;
   q.earn.run(c.partner,player,Math.round(kept*c.share*1e4),r.tableId,now());
  }
 }

 // ---- the host's side ----
 // A free code made from the channel's name: @cs.clips → CSCLIPS, then CSCLIPS2
 function newCode(p){
  const name=JSON.parse(p.channels).map(c=>cleanCode(c.name)).find(c=>c.length>=4)||'SPIN'+p.user.slice(-4);
  for(let i=1;;i++){const code=i===1?name:name.slice(0,12-String(i).length)+i;if(!q.byCode.get(code))return code;}
 }
 function pickCode(p,raw){
  if(!text(raw,40))return p.code||newCode(p);
  const code=cleanCode(raw);if(code.length<4)throw fail(400,'A code has 4 to 12 letters A-Z and digits');
  const owner=q.byCode.get(code);if(owner&&owner.user!==p.user)throw fail(409,'Another partner has the code '+code);
  return code;
 }
 function decide(actor,user,{status,rate,note,code:raw,share}){
  const p=need(user),from={approved:['pending','declined','approved','paused'],declined:['pending'],paused:['approved']}[status];
  if(!from)throw fail(400,'status: approved, declined or paused');
  if(!from.includes(p.status))throw fail(409,'This partner is '+p.status);
  const yes=status==='approved',why=text(note,300)||null;
  const cents=yes?int(rate??p.rate,0,10000,'Rate (cents per 1,000 views)'):p.rate;
  const cut=yes?int(share??(p.code?p.share:program().share),0,SHARE_MAX,'Share (percent)'):p.share,code=yes?pickCode(p,raw):p.code;
  q.decide.run(status,cents,why,now(),code,cut,user);
  store.log(actor,'partner-'+status,user,[yes&&'code '+code+' · '+cut+'%',yes&&cents>0&&cents+'¢ per 1,000 views',why].filter(Boolean).join(' · ')||null);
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
  partners:q.list.all().map(p=>({user:p.user,name:p.name??null,status:p.status,channels:JSON.parse(p.channels),contact:p.contact,code:p.code,share:p.share,...crowd(p.user),rate:p.rate,address:p.address,note:p.note,applied:p.applied,...money(p.user)})),
  videos:q.videosAdmin.all().map(v=>({...videoRow(v),user:v.user,name:v.name??null}))});

 // The code of an approved partner, for a cup that belongs to them.
 const codeOf=user=>{const p=q.get.get(user);return p?.status==='approved'&&p.code?{code:p.code}:null;};
 return {useCode,hasCode,creatorOf,codeOf,onResult,apply,addVideo,removeVideo,setAddress,view,decide,count,declineVideo,pay,adminView,waiting:()=>q.waiting.get().n,status:user=>q.get.get(user)?.status??null};
}
