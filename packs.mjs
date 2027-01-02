// Cases ("packs" in the code and the database): pay SD, get a real CS2 skin, then sell it back for SD or have it
// sent to Steam. The supplier (csboard.mjs) says what each skin costs; the chances follow from that, so a case
// always gives back the same share of its price on average.
import {createHmac,createHash,randomUUID} from 'node:crypto';
import {newSeed,seedHash} from './wheel.mjs';

export const CHANCE_TOTAL=100000, PACK_RETURN=0.9, PRICE_DRIFT=1.05, MAX_OPEN=5;
// where a lasting case stands on the page; limited ones stand under their season
export const CATEGORIES=['budget','weapons','knives','classic'];
const round=n=>Math.round(n*100)/100;
const PRICES_MS=10*60e3, STALE_MS=6*3600e3;
// The most we pay for a skin worth this much: a little over, since prices move after it is won. 5% of a cheap skin is
// less than a cent, so a few cents are always allowed.
export const mostCents=value=>{const c=Math.round(value*100);return Math.max(c+3,Math.floor(c*PRICE_DRIFT));};
const fail=(code,message)=>Object.assign(new Error(message),{code});

export function parsePacks(raw){
 const names=new Set();
 return raw.map(p=>{
  if(!/^[a-z]{2,20}$/.test(p.id||'')||names.has(p.id))throw new Error('Every pack needs its own id');
  names.add(p.id);
  if(typeof p.price!=='number'||round(p.price)!==p.price||p.price<0.1||p.price>1000)throw new Error(p.id+': price must be 0.10 to 1000, in whole cents');
  if(!CATEGORIES.includes(p.category??'classic'))throw new Error(p.id+': unknown category');
  if(!Array.isArray(p.skins)||p.skins.length<3||new Set(p.skins.map(s=>s.name)).size!==p.skins.length)throw new Error(p.id+': needs at least 3 different skins');
  const until=p.until===undefined?null:Date.parse(p.until);
  if(Number.isNaN(until))throw new Error(p.id+': until must be a date');
  return {id:p.id,name:p.name,price:p.price,category:p.category??'classic',season:p.season||null,until,skins:p.skins.map(s=>({name:s.name,image:s.image,rarity:s.rarity}))};
 });
}

// Chances in 1/100000 for these values: dearer skins are rarer, and the average is `share` of the price.
// null when no chances can do that (every skin too cheap or too dear).
export function chancesFor(values,price,share=PACK_RETURN){
 const target=price*share,low=Math.min(...values);
 if(low>=target||Math.max(...values)<=target)return null;
 const weigh=a=>{const w=values.map(v=>(v/low)**-a),sum=w.reduce((x,y)=>x+y,0);return w.map(x=>x/sum);};
 const mean=a=>weigh(a).reduce((n,x,i)=>n+x*values[i],0);
 let lo=-20,hi=20;
 for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(mean(mid)>target)lo=mid;else hi=mid;}
 const parts=weigh(hi).map(x=>Math.floor(x*CHANCE_TOTAL));
 parts[values.indexOf(low)]+=CHANCE_TOTAL-parts.reduce((x,y)=>x+y,0);
 return parts.every(x=>x>0)?parts:null;
}

// The chances of a case at today's prices, the dearest skin first. A skin that has become so dear that its chance
// would be under 1 in 100000 leaves until its price is back. null when the rest cannot give back `share` either.
export function fitCase(skins,price){
 for(let list=[...skins].sort((a,b)=>b.value-a.value);list.length>=3;list=list.slice(1)){
  const chances=chancesFor(list.map(s=>s.value),price);
  if(chances)return list.map((s,i)=>({...s,chance:chances[i]}));
 }
 return null;
}

export function draw(skins,seed,packId){
 const roll=createHmac('sha256',seed).update(packId).digest().readUIntBE(0,6)%CHANCE_TOTAL;
 let at=0;
 for(const s of skins){at+=s.chance;if(roll<at)return {skin:s,roll};}
 throw new Error('chances do not cover the roll');
}

// Several cases opened at once share one seed: the first is drawn for "tiger", the next for "tiger:2", and so on.
export const drawName=(id,i)=>i?id+':'+(i+1):id;

// The link must belong to the signed-in account, so a skin cannot be sent to somebody else.
export function parseTradeUrl(url,user){
 const m=String(url||'').trim().match(/^https:\/\/steamcommunity\.com\/tradeoffer\/new\/\?partner=(\d{1,10})&token=([\w-]{8})$/);
 if(!m)throw fail(400,'Paste your full Steam trade link');
 if(BigInt(m[1])+76561197960265728n!==BigInt(user))throw fail(400,'That trade link belongs to another Steam account');
 return m[0];
}

export function makePacks({store,supplier,packs,delivery=false,canOpen=()=>null,playerKey=()=>null,free=null,now:clock=Date.now,log=console}){
 const {db,tx,credit,journal}=store.money;
 db.exec(`
  CREATE TABLE IF NOT EXISTS skins(id TEXT PRIMARY KEY,user TEXT NOT NULL,pack TEXT NOT NULL,name TEXT NOT NULL,image TEXT NOT NULL,rarity TEXT NOT NULL,price NUMERIC NOT NULL,value NUMERIC NOT NULL,
   status TEXT NOT NULL,proof TEXT NOT NULL,trade_url TEXT,order_id TEXT,cost INTEGER,note TEXT,at INTEGER NOT NULL,updated INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS skins_user ON skins(user,at DESC);
  CREATE INDEX IF NOT EXISTS skins_status ON skins(status);
  CREATE INDEX IF NOT EXISTS skins_at ON skins(at);
  CREATE TABLE IF NOT EXISTS pack_seeds(user TEXT PRIMARY KEY,seed TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS trade_urls(user TEXT PRIMARY KEY,url TEXT NOT NULL);`);
 db.widen?.('skins',['price','value']);
 const q={
  seed:db.prepare('SELECT seed FROM pack_seeds WHERE user=?'),
  setSeed:db.prepare('INSERT INTO pack_seeds(user,seed) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET seed=excluded.seed'),
  add:db.prepare("INSERT INTO skins(id,user,pack,name,image,rarity,price,value,status,proof,at,updated) VALUES(?,?,?,?,?,?,?,?,'owned',?,?,?)"),
  mine:db.prepare("SELECT * FROM skins WHERE user=? AND status NOT IN ('sold','sent') ORDER BY at DESC,id LIMIT 200"),
  drops:db.prepare('SELECT s.id,s.user,s.pack,s.name,s.image,s.rarity,s.value,s.at,p.name AS player FROM skins s LEFT JOIN profiles p ON p.user=s.user ORDER BY s.at DESC,s.id LIMIT 20'),
  one:db.prepare('SELECT * FROM skins WHERE id=?'),
  by:db.prepare('SELECT s.*,p.name AS player FROM skins s LEFT JOIN profiles p ON p.user=s.user WHERE s.status=? ORDER BY s.updated LIMIT 200'),
  move:db.prepare('UPDATE skins SET status=?,note=?,updated=? WHERE id=? AND status=?'),
  ask:db.prepare('UPDATE skins SET trade_url=? WHERE id=?'),
  order:db.prepare('UPDATE skins SET order_id=?,cost=? WHERE id=?'),
  url:db.prepare('SELECT url FROM trade_urls WHERE user=?'),
  setUrl:db.prepare('INSERT INTO trade_urls(user,url) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET url=excluded.url'),
 };
 let offers=[],pricedAt=0,loading=null;
 // a limited case ends at `until`; the skins won from it stay with their owners
 const onSale=p=>!p.until||clock()<p.until;
 // a skin won earlier shows the picture packs.json has for it today, so picture files can be replaced
 const pictures=new Map(packs.flatMap(p=>p.skins.map(s=>[s.name,s.image]))),picture=r=>pictures.get(r.name)??r.image;

 async function refresh(){
  if(loading)return loading;
  loading=(async()=>{
   const open=packs.filter(onSale),cents=await supplier.prices([...new Set(open.flatMap(p=>p.skins.map(s=>s.name)))]);
   offers=open.map(p=>{
    // a skin CSBoard has no price for is not in the case
    const list=fitCase(p.skins.filter(s=>cents.get(s.name)>0).map(s=>({...s,value:Math.round(cents.get(s.name))/100})),p.price);
    if(!list)return null;
    return {id:p.id,name:p.name,price:p.price,category:p.category??'classic',season:p.season??null,until:p.until??null,skins:list,average:list.reduce((n,s)=>n+s.value*s.chance,0)/CHANCE_TOTAL,
     rev:createHash('sha256').update(JSON.stringify(list.map(s=>[s.name,s.value,s.chance]))).digest('hex').slice(0,16)};
   }).filter(Boolean);
   pricedAt=Date.now();
  })().finally(()=>{loading=null;});
  return loading;
 }
 const fresh=()=>Date.now()-pricedAt<STALE_MS?offers.filter(onSale):[];
 const card=r=>({id:r.id,pack:r.pack,name:r.name,image:picture(r),rarity:r.rarity,value:r.value,status:r.status,note:r.note,at:r.at});
 function nextHash(user){
  let seed=q.seed.get(user)?.seed;
  if(!seed)q.setSeed.run(user,seed=newSeed());
  return seedHash(seed);
 }
 function own(user,id){const r=q.one.get(String(id||''));if(!r||r.user!==user)throw fail(404,'No such skin');return r;}
 function move(r,to,note=null){if(!q.move.run(to,note,Date.now(),r.id,r.status).changes)throw fail(409,'That skin has just changed. Reload the page.');}
 // what everyone won lately; kept in memory, since every visitor asks for it
 let drops=null;
 const live=()=>drops??=q.drops.all().map(d=>({id:createHash('sha256').update(d.id).digest('hex').slice(0,12),pack:d.pack,name:d.name,image:picture(d),rarity:d.rarity,value:d.value,at:d.at,player:d.player||'Player',key:playerKey(d.user)}));

 return {
  refresh,
  tick:async()=>{
   if(Date.now()-pricedAt>PRICES_MS)await refresh();
   for(const r of q.by.all('sending')){
    try{
     const o=await supplier.order(r.id,r.order_id);
     if(o.status==='sent')tx(()=>{move(r,'sent');journal('#house',-Math.round(o.cents??r.cost??r.value*100)/100,'skin_sent',r.id);});
     else if(o.status==='failed')move(r,'owned','Steam delivery failed. Your skin is back.');
    }catch(e){log.error('[packs] order',r.id.slice(0,8),String(e?.message||e).slice(0,120));}
   }
  },
  drops:live,
  view:user=>({delivery,now:clock(),packs:fresh(),max:MAX_OPEN,drops:live(),...(user?{free:free?.left(user)??{},next:nextHash(user),skins:q.mine.all(user).map(card),tradeUrl:q.url.get(user)?.url??null}:{})}),
  // rev and next: what the player was looking at. If the chances moved, or this is the same click twice, nothing is taken.
  // gift: the case is one the player earned (progress.mjs), so nothing is paid.
  open(user,{pack,rev,next,count=1,gift=false}){
   const no=canOpen(user);if(no)throw fail(403,no);
   if(!Number.isInteger(count)||count<1||count>MAX_OPEN)throw fail(400,'Open 1 to '+MAX_OPEN+' cases at a time');
   if(gift&&(!free||count!==1))throw fail(400,'Free cases are opened one at a time');
   const p=fresh().find(x=>x.id===pack);
   if(!p)throw fail(409,packs.some(x=>x.id===pack&&!onSale(x))?'That case was limited and has ended':'That case is not on sale right now');
   if(p.rev!==rev)throw fail(409,'Skin prices have just changed. Look at the new chances first.');
   if(nextHash(user)!==next)throw fail(409,'You just opened a case in another window. Try again.');
   const price=gift?0:p.price;
   if(store.ledger.balance(user)<round(price*count))throw fail(409,'Not enough SD');
   const seed=q.seed.get(user).seed,now=Date.now(),won=Array.from({length:count},(_,i)=>({id:randomUUID(),...draw(p.skins,seed,drawName(p.id,i))}));
   tx(()=>{
    if(gift)free.use(user,p.id);
    for(const {id,skin,roll} of won){
     if(price){credit(user,-price,'pack',id);journal('#house',price,'pack',id);}
     q.add.run(id,user,p.id,skin.name,skin.image,skin.rarity,price,skin.value,JSON.stringify({seed,roll,chances:p.skins.map(s=>[s.name,s.chance])}),now,now);
    }
    q.setSeed.run(user,newSeed());
   });
   drops=null;
   return {skins:won.map(w=>card(q.one.get(w.id))),proof:{seed,hash:next,rolls:won.map(w=>w.roll)},next:nextHash(user)};
  },
  // ids: one skin or a list; all of them are sold, or none
  sell(user,ids){
   const list=[...new Set([ids].flat())];if(!list.length||list.length>200)throw fail(400,'Choose the skins to sell');
   const rows=list.map(id=>own(user,id));
   for(const r of rows)if(r.status!=='owned')throw fail(409,r.status==='sold'?'You already sold that skin':'That skin is on its way to Steam');
   tx(()=>{for(const r of rows){move(r,'sold');credit(user,r.value,'skin_sold',r.id);journal('#house',-r.value,'skin_sold',r.id);}});
   return {value:round(rows.reduce((n,r)=>n+r.value,0))};
  },
  send(user,id,url){
   if(!delivery)throw fail(409,'Sending skins to Steam is not open yet');
   const no=canOpen(user);if(no)throw fail(403,no);
   const r=own(user,id);if(r.status!=='owned')throw fail(409,'That skin cannot be sent');
   const link=parseTradeUrl(url||q.url.get(user)?.url,user);
   tx(()=>{q.setUrl.run(user,link);q.ask.run(link,r.id);move(r,'asked');});
  },
  cancelSend(user,id){const r=own(user,id);if(r.status!=='asked')throw fail(409,'Too late to stop it');move(r,'owned');},
  owner:id=>q.one.get(String(id||''))?.user??null,
  funds:async()=>supplier.balance?supplier.balance().then(b=>b.settled_balance_usd,()=>null):null,
  requests:()=>['asked','sending'].flatMap(s=>q.by.all(s)).map(r=>({...card(r),user:r.user,player:r.player,updated:r.updated})),
  // The operator says yes with a fresh code. The skin is marked before the supplier is called, and the
  // supplier gets our id, so asking again cannot buy it twice. An unclear answer stays "sending".
  async approve(id){
   const r=q.one.get(String(id||''));if(!r||r.status!=='asked')throw fail(409,'Nobody is waiting for that skin');
   move(r,'sending');
   try{const o=await supplier.buy({ref:r.id,name:r.name,maxCents:mostCents(r.value),tradeUrl:r.trade_url});q.order.run(o.id,o.cents??null,r.id);}
   catch(e){
    if(!e?.refused)throw fail(502,'The supplier did not answer clearly. The order is being checked.');
    q.move.run('owned','Not available from the supplier right now. Sell it or try again later.',Date.now(),r.id,'sending');
    throw fail(409,'The supplier refused: '+String(e.message).slice(0,120));
   }
  },
  // An order the supplier never heard of, an hour after we sent it: the skin goes back.
  async release(id){
   const r=q.one.get(String(id||''));if(!r||r.status!=='sending')throw fail(409,'That skin is not on its way');
   if(Date.now()-r.updated<3600e3)throw fail(409,'Wait an hour after the order before giving the skin back');
   if((await supplier.order(r.id,r.order_id)).found!==false)throw fail(409,'The supplier has this order. It will finish by itself.');
   move(r,'owned','The order did not go through. Your skin is back.');
  },
  reject(id,note){const r=q.one.get(String(id||''));if(!r||r.status!=='asked')throw fail(409,'Nobody is waiting for that skin');move(r,'owned',String(note||'').slice(0,200)||'The operator said no');},
 };
}
