// CSBoard, the skin supplier (https://api.csboard.com). Prices need no key. Buying needs a key with
// trading turned on, and sends the skin straight from the seller to the player's Steam trade link.
const BASE='https://csboard.com/v1', PRICE_GAP_MS=65e3;
const refuse=message=>Object.assign(new Error(message),{refused:true});
const cents=usd=>Math.round(usd*100);

export function makeCsboard({key=null,fetcher=fetch}={}){
 let feed=null,feedAt=0;
 async function call(path,{method='GET',body}={}){
  if(!key)throw refuse('CSBOARD_API_KEY is not set');
  const r=await fetcher(BASE+path,{method,redirect:'error',signal:AbortSignal.timeout(method==='POST'?60e3:15e3),
   headers:{authorization:'Bearer '+key,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:await r.json().catch(()=>null)};
 }
 async function instant(names){
  const out=new Map(),left=[...names];
  await Promise.all(Array.from({length:5},async()=>{
   for(let name;(name=left.shift())!==undefined;){
    const {status,data}=await call('/listings?'+new URLSearchParams({name,sort:'price_asc',delivery:'instant',limit:'10'}));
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
  async balance(){const {status,data}=await call('/balance');if(status!==200)throw new Error('balance HTTP '+status);return data;},
 };
}

// Fixed prices for local tests: no network, nothing is ever bought.
export const fixtureSupplier=raw=>{
 const usd=new Map(raw.flatMap(p=>p.skins.map(s=>[s.name,cents(s.usd)])));
 return {prices:async names=>new Map(names.filter(n=>usd.has(n)).map(n=>[n,usd.get(n)])),buy:async()=>{throw refuse('Test prices only');},order:async()=>({found:false,status:'sending'})};
};
