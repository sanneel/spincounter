// USD prices for coins that are not dollars (BTC, LTC), from three public
// exchanges. A price is used only if at least two sources answer, agree within
// 2%, and the reading is under 3 minutes old; otherwise deposits wait and the
// host cannot approve a payout in that coin until the feed is back.
//
// On test networks CRYPTO_TEST_PRICES (e.g. "BTC=50000,LTC=80") fixes them instead.
const SOURCES={
 coinbase:{url:c=>`https://api.coinbase.com/v2/prices/${c}-USD/spot`,read:j=>j?.data?.amount},
 kraken:{url:c=>`https://api.kraken.com/0/public/Ticker?pair=${c==='BTC'?'XBT':c}USD`,read:j=>Object.values(j?.result??{})[0]?.c?.[0]},
 bitstamp:{url:c=>`https://www.bitstamp.net/api/v2/ticker/${c.toLowerCase()}usd/`,read:j=>j?.last},
};
const MAX_AGE=180e3,REFRESH=60e3,SPREAD=0.02;

export function parseFixedPrices(text){
 if(!text)return null;
 const out={};
 for(const part of String(text).split(/[ ,]+/).filter(Boolean)){
  const m=part.match(/^([A-Z]{2,6})=(\d+(?:\.\d{1,2})?)$/);
  if(!m||Number(m[2])<=0)throw new Error('CRYPTO_TEST_PRICES: write it like BTC=50000,LTC=80');
  out[m[1]]=BigInt(Math.round(Number(m[2])*100));
 }
 return out;
}

export function makePrices({coins,fixed=null,fetcher=fetch,now=()=>Date.now(),log=console}){
 const seen=new Map();// coin -> {cents, at}
 let last=0;
 async function one(coin){
  const got=[];
  await Promise.all(Object.entries(SOURCES).map(async([name,s])=>{
   try{
    const r=await fetcher(s.url(coin),{signal:AbortSignal.timeout(8000)});
    const v=Number(s.read(await r.json()));
    if(r.ok&&Number.isFinite(v)&&v>0)got.push(v);
   }catch(e){log.error('[prices]',name,coin,e.message);}
  }));
  if(got.length<2)throw new Error(`${coin} price: only ${got.length} source(s) answered`);
  got.sort((a,b)=>a-b);
  if(got.at(-1)/got[0]-1>SPREAD)throw new Error(`${coin} price: sources disagree (${got.join(', ')})`);
  const mid=got.length%2?got[(got.length-1)/2]:(got[got.length/2-1]+got[got.length/2])/2;
  seen.set(coin,{cents:BigInt(Math.round(mid*100)),at:now()});
 }
 return {
  coins,
  async refresh(force=false){
   if(fixed||!coins.length||(!force&&now()-last<REFRESH))return;
   last=now();
   const errors=[];
   for(const c of coins)await one(c).catch(e=>errors.push(e.message));
   if(errors.length)throw new Error(errors.join('; '));
  },
  // cents per whole coin (bigint), or null when there is no fresh, agreed price
  cents(coin){
   if(fixed)return fixed[coin]??null;
   const p=seen.get(coin);
   return p&&now()-p.at<=MAX_AGE?p.cents:null;
  },
  view(){return Object.fromEntries(coins.map(c=>[c,this.cents(c)===null?null:Number(this.cents(c))/100]));},
 };
}
