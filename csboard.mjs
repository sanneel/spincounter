// CSBoard, the skin supplier (https://api.csboard.com). Prices need no key. Buying needs a key with
// trading turned on, and sends the skin straight from the seller to the player's Steam trade link.
const BASE='https://csboard.com/v1', PRICE_GAP_MS=65e3, LIST_MS=8*60e3;
const refuse=message=>Object.assign(new Error(message),{refused:true});
const cents=usd=>Math.round(usd*100);

// where the skins' pictures are; the page's Content-Security-Policy (server.mjs) allows the same places
const PICTURE=/^https:\/\/(?:cdn\.cs2c\.app|community\.(?:(?:akamai|cloudflare|fastly)\.)?steamstatic\.com)\/[\w./%-]+$/;
const RARITY={'Consumer Grade':'b0c3d9','Base Grade':'b0c3d9','Industrial Grade':'5e98d9','Mil-Spec Grade':'4b69ff','High Grade':'4b69ff',Distinguished:'4b69ff',Restricted:'8847ff',Remarkable:'8847ff',Exceptional:'8847ff',
 Classified:'d32ce6',Exotic:'d32ce6',Superior:'d32ce6',Covert:'eb4b4b',Extraordinary:'eb4b4b',Master:'eb4b4b',Contraband:'e4ae39'};
const AVATAR=/^https:\/\/avatars\.(?:akamai\.|fastly\.|cloudflare\.)?steamstatic\.com\/[\w./-]+$/;
const SALE=['pending','offer_sent','received','completed','cancelled','failed'];
// CSBoard's answer about one sale, or an error when it does not look like one
function sale(o){
 if(typeof o?.id!=='string'||!SALE.includes(o.status)||o.currency!=='USD'||!(o.total_usd>=0)||!(o.credited_usd>=0))throw new Error('unexpected sale');
 const f=o.offers?.[0],bot=f?.bot,id=x=>/^\d{1,20}$/.test(x||'')?String(x):null;
 return {id:o.id,ref:o.external_id,status:o.status,cents:cents(o.total_usd),credited:cents(o.credited_usd),holdUntil:Date.parse(o.unhold_at)||null,
  reason:o.fail_reason?String(o.fail_reason).slice(0,60):null,offer:f?{id:id(f.trade_offer_id),ends:Date.parse(f.expires_at)||null,bot:bot?{name:String(bot.name||'').slice(0,64),steamId:id(bot.steam_id),level:Number(bot.level)||null,avatar:AVATAR.test(bot.avatar||'')?bot.avatar:null}:null}:null};
}
// the data of a good answer; a clear no has CSBoard's code as its reason
function clear({status,data}){
 if(status===200||status===201)return data;
 const code=String(data?.code||'').slice(0,60);
 if(status>=400&&status<500&&status!==408&&code&&code!=='idempotency_in_progress')throw Object.assign(refuse(code),{reason:code});
 throw new Error('HTTP '+status+' '+code);
}

export function makeCsboard({key=null,fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 let feed=null,feedAt=0;
 async function call(path,{method='GET',body}={}){
  if(!key)throw refuse('CSBOARD_API_KEY is not set');
  const r=await fetcher(BASE+path,{method,redirect:'error',signal:AbortSignal.timeout(method==='POST'?60e3:15e3),
   headers:{authorization:'Bearer '+key,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await r.json().catch(()=>null),wait:Math.min(60,Number(r.headers?.get('retry-after'))||0)*1e3};
 }
 async function instant(names){
  const out=new Map(),left=[...names],end=Date.now()+LIST_MS;
  await Promise.all(Array.from({length:5},async()=>{
   for(let name;(name=left.shift())!==undefined;){
    const {status,data,wait}=await call('/listings?'+new URLSearchParams({name,sort:'price_asc',delivery:'instant',limit:'10'}));
    // CSBoard counts requests by the minute and says how long to wait
    if(status===429&&wait&&Date.now()+wait<end){left.push(name);await sleep(wait);continue;}
    if(status!==200||!Array.isArray(data?.items)){left.length=0;throw new Error('HTTP '+status);}
    const item=data.items.find(i=>i.market_hash_name===name&&i.tradable&&i.price_usd>0);
    if(item)out.set(name,cents(item.price_usd));
   }
  }));
  return out;
 }
 return {
  // Cheapest price of each name in US cents. With a key: what can be bought and sent right now, a name with
  // no such offer is left out. The free feed also counts slow offers, so it runs a few percent lower.
  async prices(names){
   if(key)try{return await instant(names);}catch(e){console.error('[csboard] listings:',String(e?.message||e).slice(0,120));}
   if(!feed||Date.now()-feedAt>PRICE_GAP_MS){
    const r=await fetcher(BASE+'/public/prices',{redirect:'error',signal:AbortSignal.timeout(30e3)});
    const data=r.ok?await r.json():null;
    if(data?.appId!==730||data.currency!=='USD'||typeof data.items!=='object')throw new Error('CSBoard prices: HTTP '+r.status);
    feed=data.items;feedAt=Date.now();
   }
   return new Map(names.filter(n=>Object.hasOwn(feed,n)&&Number.isFinite(feed[n])&&feed[n]>0).map(n=>[n,cents(feed[n])]));
  },
  // An error with refused:true means nothing was bought. Any other error leaves the order unknown:
  // look it up with order(), never send it again.
  async buy({ref,name,maxCents,tradeUrl}){
   const found=await call('/listings?'+new URLSearchParams({name,sort:'price_asc',delivery:'instant',max_price:(maxCents/100).toFixed(2),limit:'10'}))
    .catch(e=>{throw refuse(e.refused?e.message:'CSBoard did not answer');});
   if(found.status!==200)throw refuse(found.data?.code||'HTTP '+found.status);
   const item=found.data?.items?.find(i=>i.market_hash_name===name&&i.tradable&&i.price_usd>0&&cents(i.price_usd)<=maxCents);
   if(!item)throw refuse('No '+name+' at that price');
   const link=new URL(tradeUrl).searchParams;
   const {status,data}=await call('/market/buy',{method:'POST',body:{item_ids:[item.id],partner:link.get('partner'),token:link.get('token'),max_price_usd:maxCents/100,custom_id:ref,skip_unavailable:false}});
   if(status>=400&&status<500&&status!==408&&data?.code!=='idempotency_in_progress')throw refuse(data?.code||'HTTP '+status);
   if((status!==200&&status!==201)||!data?.data?.purchase_id)throw new Error('order result unknown (HTTP '+status+')');
   return {id:data.data.purchase_id,cents:cents(data.data.skins?.[0]?.price??item.price_usd)};
  },
  // found:false when CSBoard has no order with our id. That can also be true for a moment after buying.
  async order(ref){
   const {status,data}=await call('/orders/info?'+new URLSearchParams({custom_ids:ref}));
   if(status!==200||!Array.isArray(data?.data))throw new Error('order lookup HTTP '+status);
   const o=data.data.find(x=>x.custom_id===ref);
   if(!o)return {found:false,status:'sending'};
   return {found:true,status:o.status==='completed'?'sent':['cancelled','failed'].includes(o.status)?'failed':'sending',cents:cents(o.charged_total_usd)};
  },
  // Selling a player's skins (instant sell): CSBoard's bot sends the player a trade offer, and the price goes to our
  // CSBoard balance once Steam's trade protection has ended. split:false = always one trade offer.
  // An error with refused:true and a reason is a clear no. After any other error from sell(), look with saleBy().
  // May this key sell at all? why: what is missing, for the host.
  async sellStatus(){
   const s=clear(await call('/sell/status'));
   return {open:s?.enabled===true&&s.selling_enabled_for_key===true,why:s?.enabled!==true?'CSBoard has switched instant sell off for everybody':s.selling_enabled_for_key!==true?'CSBoard has not turned on instant sell for this key':null,
    maxItems:Number(s?.max_items_per_order)||null,holdDays:Number(s?.hold_days_estimate)||null};
  },
  async quote(tradeUrl){
   const data=clear(await call('/sell/quotes',{method:'POST',body:{trade_url:tradeUrl,app_id:730,split:false}}));
   const expires=Date.parse(data?.expires_at);
   if(!Array.isArray(data?.items)||!expires)throw new Error('unexpected quote');
   return {expires,items:data.items.filter(i=>typeof i.asset_id==='string'&&i.asset_id&&typeof i.market_hash_name==='string'&&i.price_usd>0).map(i=>({id:i.asset_id,name:i.market_hash_name,cents:cents(i.price_usd),float:i.float??null}))};
  },
  // Picture and rarity colour of a skin, from what is for sale on CSBoard: a quote has neither. null = none for sale.
  async picture(name){
   const {status,data}=await call('/listings?'+new URLSearchParams({name,limit:'5'}));
   if(status!==200||!Array.isArray(data?.items))throw new Error('HTTP '+status);
   const i=data.items.find(i=>i.market_hash_name===name&&PICTURE.test(i.image||''));
   return i?{image:i.image,color:RARITY[i.rarity]||null}:null;
  },
  async sell({ref,tradeUrl,items,minCents}){
   return sale(clear(await call('/sell/orders',{method:'POST',body:{trade_url:tradeUrl,asset_ids:items,app_id:730,split:false,min_total_usd:minCents/100,external_id:ref}})));
  },
  async sale(id){return sale(clear(await call('/sell/orders/'+encodeURIComponent(id))));},
  // null when CSBoard has no sale with our id
  async saleBy(ref){
   const r=await call('/sell/orders?'+new URLSearchParams({external_id:ref}));
   return r.status===404&&r.data?.code==='order_not_found'?null:sale(clear(r));
  },
  async cancelSale(id){return sale(clear(await call('/sell/orders/'+encodeURIComponent(id)+'/cancel',{method:'POST'})));},
  async balance(){const {status,data}=await call('/balance');if(status!==200)throw new Error('balance HTTP '+status);return data;},
 };
}

// Fixed prices for local tests: no network, nothing is ever bought.
export const fixtureSupplier=raw=>{
 const usd=new Map(raw.flatMap(p=>p.skins.map(s=>[s.name,cents(s.usd)])));
 return {prices:async names=>new Map(names.filter(n=>usd.has(n)).map(n=>[n,usd.get(n)])),buy:async()=>{throw refuse('Test prices only');},order:async()=>({found:false,status:'sending'})};
};

// The same for selling: made-up skins, and a sale that goes through by itself in half a minute.
const COLOR={'Rare Special':'ffd700',Covert:'eb4b4b',Classified:'d32ce6',Restricted:'8847ff','Mil-Spec':'4b69ff'};
export function fixtureSeller(raw,{now=()=>Date.now(),offerMs=12e3,holdMs=20e3}={}){
 const items=raw.flatMap(p=>p.skins).filter((s,i,all)=>all.findIndex(x=>x.name===s.name)===i).slice(0,24).map((s,i)=>({id:String(9000+i),name:s.name,cents:cents(s.usd),float:null,image:s.image,color:COLOR[s.rarity]||null}));
 const sales=new Map();
 const see=s=>{
  if(!s)throw new Error('HTTP 404 order_not_found');
  const age=now()-s.at,status=s.cancelled?'cancelled':age<offerMs?'offer_sent':age<offerMs+holdMs?'received':'completed';
  return {id:s.id,ref:s.ref,status,cents:s.cents,credited:status==='completed'?s.cents:0,holdUntil:status==='received'?s.at+offerMs+holdMs:null,reason:s.cancelled?'cancelled_by_merchant':null,
   offer:{id:'7000000001',ends:s.at+offerMs,bot:{name:'Test bot',steamId:null,level:30,avatar:null}}};
 };
 return {
  sellStatus:async()=>({open:true,why:null,maxItems:null,holdDays:7}),
  quote:async()=>({expires:now()+120e3,items:structuredClone(items)}),
  sell:async({ref,items:ids})=>{const s={id:'test-'+ref,ref,at:now(),cents:items.filter(i=>ids.includes(i.id)).reduce((n,i)=>n+i.cents,0)};sales.set(s.id,s);return see(s);},
  sale:async id=>see(sales.get(id)),
  saleBy:async ref=>sales.has('test-'+ref)?see(sales.get('test-'+ref)):null,
  cancelSale:async id=>{const s=sales.get(id);if(see(s).status!=='offer_sent')throw Object.assign(refuse('not_cancellable'),{reason:'not_cancellable'});s.cancelled=true;return see(s);},
 };
}
