// Top-ups with CS2 skins. CSBoard (csboard.mjs) buys the skins from the player: its bot sends a Steam trade
// offer, and about a week after the player accepts, when Steam can no longer reverse the trade, the price
// reaches our CSBoard balance. Only then does the player get the SD. Nothing is credited during the hold.
//
// Every status comes from asking CSBoard about the sale. A webhook only says when to ask.
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {MAX_USD,PER_DAY} from './nowpayments.mjs';
import {parseTradeUrl} from './packs.mjs';

export const MAX_ITEMS=50;
const MIN_USD=1; // CSBoard's own smallest price for a skin, and one whole SD. Crypto starts higher (nowpayments.mjs)
const MINUTE=60e3,HOUR=60*MINUTE,DAY=24*HOUR;
// Quotes: CSBoard allows 10 a minute for the whole site. A quote with little time left is not shown again.
const QUOTES_PER_MIN=9,QUOTE_LEFT=20e3;
// One player gets a small part of them, so nobody can use them up for the others.
const QUOTES_EACH=6,EACH_MS=10*MINUTE;
const CHECK_MS=10e3,FOLLOW_MS=30*DAY,FOLLOW_MAX=20,LATE_MS=3*DAY,LOST_MS=HOUR,SIGN_SEC=300,STATUS_MS=5*MINUTE,AFTER_MS=3*DAY;
const OPEN=['creating','pending','offer_sent'],RANK={creating:0,pending:1,offer_sent:2,received:3,completed:4,cancelled:4,failed:4};
const fail=(code,message)=>Object.assign(new Error(message),{code});
const SAY={
 private_inventory:'Your Steam inventory is private. Make it public in your Steam privacy settings and try again',
 invalid_trade_url:'Steam does not accept this trade link. Copy a new one from Steam',
 inventory_unavailable:'Steam is not showing your inventory right now. Try again in a few minutes',
 rate_limited:'Many players are loading their skins. Try again in a minute',
 rate_limit_exceeded:'Many players are loading their skins. Try again in a minute',
 no_eligible_items:'None of these skins can be taken right now',
 item_not_in_inventory:'One of these skins is no longer in your inventory. Load your skins again',
 item_not_tradable:'One of these skins cannot be traded right now. Load your skins again',
 price_drift:'The prices have just changed. Load your skins again',
 active_order_exists:'You already have a trade offer waiting in Steam. Accept or decline it first',
 sale_refused:'Nobody is buying these skins right now. Choose others or try later',
 not_cancellable:'This trade offer can no longer be cancelled',
};
const BUSY=new Set(['rate_limited','rate_limit_exceeded']);

// null = off. Test NOWPayments goes with made-up skins, so a real skin can never turn into test SD.
export function parseSkinDeposits(env,npConfig){
 const on=env.SKIN_DEPOSITS||'no';
 if(!['yes','no'].includes(on))throw new Error('SKIN_DEPOSITS must be yes or no');
 if(on==='no')return null;
 if(!npConfig)throw new Error('SKIN_DEPOSITS=yes needs the NOWPayments settings: skins are a second way to pay in the same window');
 const key=String(env.CSBOARD_API_KEY||'').trim(),secret=String(env.CSBOARD_WEBHOOK_SECRET||'').trim();
 if(!npConfig.sandbox&&!key)throw new Error('SKIN_DEPOSITS=yes needs CSBOARD_API_KEY, with instant sell turned on by CSBoard');
 return {test:npConfig.sandbox,key:key||null,secret:secret||null};
}

// "t=<seconds>,v1=<hex>": HMAC-SHA256 of "<t>.<body as it arrived>"
export const signHook=(raw,secret,t)=>createHmac('sha256',secret).update(t+'.').update(raw).digest('hex');
export function hookSigned(raw,header,secret,at=Date.now()){
 const m=/^t=(\d{1,12}),\s*v1=([0-9a-f]{64})$/i.exec(typeof header==='string'?header:'');
 if(!secret||!m||Math.abs(at/1000-Number(m[1]))>SIGN_SEC)return false;
 return timingSafeEqual(Buffer.from(signHook(raw,secret,m[1]),'hex'),Buffer.from(m[2],'hex'));
}

// Picture and rarity colour of the player's skins, by market name: a quote has neither. First from their public Steam
// inventory, which Steam often refuses to a server, then from what is for sale on CSBoard. What was seen once is kept for everybody.
const looks=new Map(),blank=new Map(); // blank: when CSBoard had no picture of it
const PICTURES=200,PICTURES_AT_ONCE=20,PICTURES_MS=5000;
async function look(user,fetcher){
 try{
  const r=await fetcher(`https://steamcommunity.com/inventory/${user}/730/2?l=english&count=1000`,{redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok)return;
  if(looks.size>5000)looks.clear();
  for(const d of (await r.json())?.descriptions||[]){
   const color=d.tags?.find?.(t=>t.category==='Rarity')?.color;
   if(typeof d.market_hash_name==='string'&&/^[\w-]{20,600}$/.test(d.icon_url||''))looks.set(d.market_hash_name.slice(0,200),{image:'https://community.fastly.steamstatic.com/economy/image/'+d.icon_url+'/256fx192f',color:/^[0-9a-f]{6}$/i.test(color||'')?color:null});
  }
 }catch{}
}

// The dearest skins first. A player waits a few seconds at most; what comes later is there the next time.
async function fill(items,seller,at,log){
 const left=[...new Set([...items].sort((a,b)=>b.cents-a.cents).map(i=>i.name))].filter(n=>!looks.has(n)&&!(at-blank.get(n)<HOUR)).slice(0,PICTURES);
 if(!left.length||!seller.picture)return;
 if(blank.size>5000)blank.clear();
 let failed=null,timer;
 const all=Promise.all(Array.from({length:PICTURES_AT_ONCE},async()=>{
  for(let n;!failed&&(n=left.shift())!==undefined;)try{const p=await seller.picture(n);if(p)looks.set(n,p);else blank.set(n,at);}catch(e){failed??=e;}
 })).then(()=>{if(failed)log.error('[skins] pictures',String(failed?.message||failed).slice(0,120));});
 await Promise.race([all,new Promise(r=>{timer=setTimeout(r,PICTURES_MS);})]);clearTimeout(timer);
}

export function makeSkinDeposits({store,config,seller,fetcher=fetch,notify=async()=>{},onDeposit=()=>{},log=console,now=()=>Date.now()}){
 const {db,tx,credit,bonusOf}=store.money;
 // cents: what CSBoard pays for the skins. skin_change: cents not yet worth a whole SD, kept for the next time.
 // trade_urls is shared with packs.mjs.
 db.exec(`CREATE TABLE IF NOT EXISTS skin_deposits(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,items TEXT NOT NULL,cents INTEGER NOT NULL,status TEXT NOT NULL,order_id TEXT UNIQUE,offer TEXT,hold_until INTEGER,
   credited INTEGER NOT NULL DEFAULT 0,units INTEGER,bonus REAL,reason TEXT,review TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS skin_deposits_user ON skin_deposits(user_id,created_at DESC);
  CREATE TABLE IF NOT EXISTS skin_change(user_id TEXT PRIMARY KEY,cents INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS trade_urls(user TEXT PRIMARY KEY,url TEXT NOT NULL);`);
 const q={
  url:db.prepare('SELECT url FROM trade_urls WHERE user=?'),
  setUrl:db.prepare('INSERT INTO trade_urls(user,url) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET url=excluded.url'),
  add:db.prepare("INSERT INTO skin_deposits(id,user_id,items,cents,status,created_at,updated_at) VALUES(?,?,?,?,'creating',?,?)"),
  get:db.prepare('SELECT * FROM skin_deposits WHERE id=?'),
  count:db.prepare("SELECT COUNT(*) AS n FROM skin_deposits WHERE user_id=? AND created_at>? AND (order_id IS NOT NULL OR status='creating')"),
  busy:db.prepare("SELECT COUNT(*) AS n FROM skin_deposits WHERE user_id=? AND status IN ('creating','pending','offer_sent') AND created_at>?"),
  move:db.prepare('UPDATE skin_deposits SET status=?,order_id=?,cents=?,offer=?,hold_until=?,reason=?,updated_at=? WHERE id=? AND credited=0'),
  end:db.prepare("UPDATE skin_deposits SET status='failed',reason=?,updated_at=? WHERE id=? AND status='creating'"),
  credit:db.prepare("UPDATE skin_deposits SET credited=1,status='completed',order_id=?,units=?,updated_at=? WHERE id=? AND credited=0"),
  bonus:db.prepare('UPDATE skin_deposits SET bonus=? WHERE id=?'),
  change:db.prepare('SELECT cents FROM skin_change WHERE user_id=?'),
  setChange:db.prepare('INSERT INTO skin_change(user_id,cents) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET cents=excluded.cents'),
  review:db.prepare('UPDATE skin_deposits SET review=?,updated_at=? WHERE id=?'),
  recent:db.prepare('SELECT * FROM skin_deposits WHERE credited=1 AND updated_at>?'),
  open:db.prepare("SELECT * FROM skin_deposits WHERE status IN ('creating','pending','offer_sent','received') AND created_at>?"),
  mine:db.prepare("SELECT * FROM skin_deposits WHERE user_id=? AND (order_id IS NOT NULL OR status='creating') ORDER BY created_at DESC LIMIT 20"),
  all:db.prepare("SELECT * FROM skin_deposits WHERE order_id IS NOT NULL OR review IS NOT NULL OR status='creating' ORDER BY review IS NOT NULL DESC,created_at DESC LIMIT 200"),
 };
 const view=d=>({id:d.id,kind:'skins',currency:'skins',symbol:'CS2 skins',network:'Steam',usd:d.cents/100,status:d.status,credited:Boolean(d.credited),units:d.units??Math.floor(d.cents/100),bonus:d.bonus||0,
  items:JSON.parse(d.items),offer:d.offer?JSON.parse(d.offer):null,holdUntil:d.hold_until,reason:d.reason,at:d.created_at,left:0});

 // What a refusal means to the player. One that is about our account or CSBoard itself is for the log.
 function refusal(e,where){
  if(e.refused&&Object.hasOwn(SAY,e.reason))return fail(BUSY.has(e.reason)?429:409,SAY[e.reason]);
  log.error('[skins]',where,String(e?.message||e).slice(0,120));
  return fail(503,'Skins cannot be taken right now. Try again later or pay with crypto');
 }

 /* ---------- may we sell at all ---------- */
 let state={open:false,why:'CSBoard has not answered yet',maxItems:null,holdDays:null},askedAt=-Infinity;
 // Players see the choice only while CSBoard lets this key sell. When it does not answer, what it said last stands.
 async function refresh(){
  askedAt=now();
  try{
   const s=await seller.sellStatus();
   if(s.open!==state.open||s.why!==state.why)log.log('[skins]',s.open?'open':'closed: '+s.why);
   state=s;
  }catch(e){
   log.error('[skins] status',String(e?.message||e).slice(0,120));
   askedAt-=STATUS_MS-MINUTE; // no answer: ask again in a minute
   if(e.refused)state={...state,open:false,why:'CSBoard refused the key: '+e.reason};
  }
 }
 const mustBeOpen=()=>{if(!state.open)throw fail(503,'Skins cannot be taken right now. Try again later or pay with crypto');};
 const most=()=>Math.min(MAX_ITEMS,state.maxItems||MAX_ITEMS);

 /* ---------- the player's skins and their prices ---------- */
 const quotes=new Map(),loading=new Map(),tries=new Map();let asked=[];
 async function quote(user,link){
  mustBeOpen();
  const url=link?parseTradeUrl(link,user):q.url.get(user)?.url;
  if(!url)throw fail(400,'Paste your Steam trade link');
  const hit=quotes.get(user);
  if(hit?.url===url&&hit.expires-now()>QUOTE_LEFT)return shown(hit);
  const key=user+' '+url;
  if(!loading.has(key))loading.set(key,load(user,url).finally(()=>loading.delete(key)));
  return shown(await loading.get(key));
 }
 const shown=x=>({items:x.items,left:Math.max(0,x.expires-now())});
 async function load(user,url){
  const at=now();asked=asked.filter(t=>at-t<MINUTE);
  for(const [k,v] of tries)if(at-v.at(-1)>=EACH_MS)tries.delete(k);
  const mine=(tries.get(user)||[]).filter(t=>at-t<EACH_MS);
  if(mine.length>=QUOTES_EACH)throw fail(429,'You have loaded your skins many times. Try again in a few minutes');
  if(asked.length>=QUOTES_PER_MIN)throw fail(429,SAY.rate_limited);
  asked.push(at);tries.set(user,[...mine,at]);
  let got;
  try{[got]=await Promise.all([seller.quote(url),config.test?null:look(user,fetcher)]);}catch(e){throw refusal(e,'quote');}
  q.setUrl.run(user,url);
  if(!config.test)await fill(got.items,seller,at,log);
  const x={url,expires:got.expires,items:got.items.map(i=>({image:null,color:null,...looks.get(i.name),...i})).sort((a,b)=>b.cents-a.cents)};
  for(const [k,v] of quotes)if(v.expires<at)quotes.delete(k);
  quotes.set(user,x);return x;
 }

 /* ---------- a sale ---------- */
 async function create(user,ids){
  mustBeOpen();
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw fail(400,'Choose your skins');
  if(ids.length>most())throw fail(400,`Choose up to ${most()} skins at a time`);
  // the prices are the ones the server gave this player, never the page's
  const seen=quotes.get(user);
  if(!seen||seen.expires<=now())throw fail(409,'These prices are too old. Load your skins again');
  const items=ids.map(id=>seen.items.find(i=>i.id===id));
  if(items.includes(undefined))throw fail(409,SAY.item_not_in_inventory);
  const total=items.reduce((n,i)=>n+i.cents,0),id=randomBytes(16).toString('hex'),at=now();
  if(total<MIN_USD*100||total>MAX_USD*100)throw fail(400,`Choose skins worth ${MIN_USD} to ${MAX_USD} USD`);
  tx(()=>{
   if(q.busy.get(user,at-DAY).n)throw fail(409,SAY.active_order_exists);
   if(q.count.get(user,at-DAY).n>=PER_DAY)throw fail(429,'Too many top-ups with skins today. Try again tomorrow');
   q.add.run(id,user,JSON.stringify(items.map(i=>({name:i.name,cents:i.cents,image:i.image,color:i.color}))),total,at,at);
  });
  quotes.delete(user);
  let o;
  try{o=await seller.sell({ref:id,tradeUrl:seen.url,items:ids,minCents:total});}
  catch(e){
   if(e.refused){q.end.run(e.reason||'refused',now(),id);throw refusal(e,'sale '+id);}
   // The trade offer may be on its way. The top-up stays, and follow() finds out by our id.
   log.error('[skins] sale',id,'no clear answer:',String(e?.message||e).slice(0,120));
   return view(q.get.get(id));
  }
  apply(q.get.get(id),o);
  return view(q.get.get(id));
 }
 async function cancel(user,id){
  const d=q.get.get(String(id||''));
  if(d?.user_id!==user)throw fail(404,'No such top-up');
  if(!d.order_id||!OPEN.includes(d.status))throw fail(409,SAY.not_cancellable);
  let o;try{o=await seller.cancelSale(d.order_id);}
  catch(e){if(e.reason==='not_cancellable')await check(d);throw refusal(e,'cancel '+d.id);}
  apply(q.get.get(d.id),o);
  return view(q.get.get(d.id));
 }

 function flag(id,reason){
  const d=q.get.get(id);if(d.review?.includes(reason))return;
  q.review.run(d.review?d.review+'; '+reason:reason,now(),id);
  Promise.resolve(notify(`Skin deposit ${id} by ${d.user_id} (${(d.cents/100).toFixed(2)} USD) needs a manual review: ${reason}`)).catch(()=>{});
 }

 // o is CSBoard's own answer about this sale
 function apply(d,o){
  if(o.ref!==d.id||(d.order_id&&d.order_id!==o.id))return flag(d.id,'CSBoard answered with another sale');
  if(d.credited){
   if(o.status==='failed'||o.status==='cancelled')flag(d.id,(o.reason||o.status)+' after it was credited');
   return;
  }
  if(o.status==='completed')return settle(d,o);
  // an answer that was overtaken by a newer one; a sale we had given up on may still turn up
  if(RANK[o.status]<RANK[d.status]&&d.status!=='failed')return;
  // the price the player was shown stays: settle() tells the host when less than that is paid
  q.move.run(o.status,o.id,Math.max(o.cents,d.cents),o.offer?JSON.stringify(o.offer):null,o.holdUntil??d.hold_until,o.reason,now(),d.id);
  if(o.credited>0&&RANK[o.status]===4)flag(d.id,o.status+', but CSBoard paid '+(o.credited/100).toFixed(2)+' USD');
 }
 // Never more than CSBoard paid us, and never more than the player was promised.
 function settle(d,o){
  const paid=Math.min(o.credited,o.cents);
  if(paid<=0){
   // the skins are gone, so it waits like one on hold and is asked about again
   q.move.run('received',o.id,d.cents,d.offer,d.hold_until??now(),null,now(),d.id);
   return flag(d.id,'completed, but CSBoard paid nothing');
  }
  const units=tx(()=>{
   const total=(q.change.get(d.user_id)?.cents??0)+paid,whole=Math.floor(total/100);
   if(!q.credit.run(o.id,whole,now(),d.id).changes)return null;
   q.setChange.run(d.user_id,total%100);
   if(whole)credit(d.user_id,whole,'deposit','csboard:'+o.id);
   return whole;
  });
  if(units===null)return;
  log.log('[skins] credited',d.id,units,'S$');
  if(paid<d.cents)flag(d.id,`CSBoard paid ${(paid/100).toFixed(2)} USD, the player was shown ${(d.cents/100).toFixed(2)}`);
  if(!units)return;
  const before=bonusOf(d.user_id);
  try{onDeposit(d.user_id,units);q.bonus.run(Math.round((bonusOf(d.user_id)-before)*100)/100,d.id);}catch(e){log.error('[skins] onDeposit',String(e?.message||e).slice(0,200));}
 }

 /* ---------- following a sale ---------- */
 const checked=new Map();
 // false = CSBoard cannot be reached
 async function check(d){
  checked.set(d.id,now());
  try{
   const o=d.order_id?await seller.sale(d.order_id):await seller.saleBy(d.id),fresh=q.get.get(d.id);
   if(o)apply(fresh,o);
   // CSBoard never got it. An hour is far longer than any request can still be under way.
   else if(now()-d.created_at>LOST_MS)q.end.run('not_sent',now(),d.id);
   return true;
  }catch(e){log.error('[skins] check',d.id,String(e?.message||e).slice(0,120));return Boolean(e.refused);}
 }
 // the player is looking at it
 async function watch(user,id){
  const d=q.get.get(String(id));
  if(d?.user_id===user&&!d.credited&&RANK[d.status]<4&&now()-(checked.get(d.id)||0)>=(d.status==='received'?MINUTE:CHECK_MS))await check(d);
 }
 // On a timer, for everyone. A trade offer every minute; skins on hold every hour, and more often when the hold is over.
 // For three days after we were paid it is asked about once a day, in case the money is taken back.
 let following=false;
 async function follow(){
  if(following)return;following=true;
  try{
   if(now()-askedAt>=STATUS_MS)await refresh();
   const at=now(),last=d=>checked.get(d.id)||(d.credited?d.updated_at:0),open=[...q.open.all(at-FOLLOW_MS),...q.recent.all(at-AFTER_MS-HOUR)],ids=new Set(open.map(d=>d.id));
   for(const id of checked.keys())if(!ids.has(id))checked.delete(id);
   const gap=d=>d.credited?DAY:d.status!=='received'||config.test?MINUTE:d.hold_until&&d.hold_until<at?10*MINUTE:HOUR;
   for(const d of open.filter(d=>at-last(d)>=gap(d)).sort((a,b)=>last(a)-last(b)).slice(0,FOLLOW_MAX))if(!await check(d))break;
   for(const d of q.open.all(at-FOLLOW_MS))if(d.status==='received'&&d.hold_until&&at-d.hold_until>LATE_MS)flag(d.id,'the hold is over, but CSBoard has not paid');
  }finally{following=false;}
 }
 async function webhook(raw,header){
  if(!hookSigned(raw,header,config.secret,now())){log.error('[skins] webhook refused: bad signature');throw fail(401,'invalid signature');}
  let b;try{b=JSON.parse(raw.toString('utf8'));}catch{throw fail(400,'invalid JSON');}
  const d=b?.type==='sell.updated'?q.get.get(String(b.data?.external_id??'')):null;
  // CSBoard sends it again when we could not ask
  if(d&&!await check(d))throw fail(503,'Could not check the sale');
 }

 return {refresh,quote,create,cancel,webhook,watch,follow,
  // null while nothing can be sold: the window then has crypto only
  info:user=>state.open?{min:MIN_USD,max:MAX_USD,maxItems:most(),holdDays:state.holdDays||7,link:Boolean(q.url.get(user))}:null,
  state:()=>({open:state.open,why:state.why,webhook:Boolean(config.secret||config.test)}),
  mine:user=>q.mine.all(user).map(view),
  admin:()=>q.all.all().map(d=>({...view(d),user:d.user_id,paymentId:d.order_id,review:d.review})),
  reviewed:id=>{const d=q.get.get(String(id));if(!d?.review)return null;q.review.run(null,now(),d.id);return d;},
 };
}
