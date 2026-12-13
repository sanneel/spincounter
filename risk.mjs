// Smurf checks. Three steps, each looser than a ban on its own:
//  1. warning: FACEIT stats far above the average for the player's FACEIT level
//     (a strong player sitting on a low level);
//  2. tag "new account": few matches on FACEIT and on Leetify (a fresh account);
//  3. ban: a warned or tagged account that keeps winning here.
// The operator sets every threshold in the back office and can clear or lift any of them.

// Starting averages per FACEIT level (K/D, win rate %, headshot %, ADR). They are estimates:
// once enough players of a level have been checked, the measured average replaces them.
export const BASELINE=Object.freeze({
 1:{kd:0.90,winRate:47,hs:40,adr:66}, 2:{kd:0.93,winRate:48,hs:42,adr:69}, 3:{kd:0.96,winRate:49,hs:43,adr:71},
 4:{kd:0.98,winRate:49,hs:44,adr:73}, 5:{kd:1.00,winRate:50,hs:45,adr:75}, 6:{kd:1.01,winRate:50,hs:46,adr:76},
 7:{kd:1.03,winRate:51,hs:47,adr:78}, 8:{kd:1.05,winRate:51,hs:48,adr:80}, 9:{kd:1.08,winRate:52,hs:49,adr:82},
 10:{kd:1.15,winRate:53,hs:51,adr:86},
});
export const DEFAULT_RISK=Object.freeze({
 minMatches:20,      // FACEIT matches before stats count at all
 kdMargin:0.30,      // K/D this far above the level average is a warning
 winRateMargin:12,   // win rate points above average
 hsMargin:12,        // headshot points above average
 adrMargin:18,       // ADR above average
 lowMatches:50,      // fewer matches than this on FACEIT and on Leetify: "new account" tag
 banMatches:10,      // matches on this site a flagged account may play before the win check
 banWinRate:70,      // flagged and winning at least this share of them: banned
 autoBan:true,
 sampleSize:10,      // checked players a level needs before its measured average is used
});
const LIMITS={minMatches:[0,1000],kdMargin:[0.05,3],winRateMargin:[1,50],hsMargin:[1,50],adrMargin:[1,100],lowMatches:[0,5000],banMatches:[1,500],banWinRate:[40,100],sampleSize:[3,1000]};
export function parseRisk(raw){
 const out={...DEFAULT_RISK};
 for(const [k,[lo,hi]] of Object.entries(LIMITS)){
  if(raw?.[k]===undefined)continue;
  const v=Number(raw[k]);
  if(!Number.isFinite(v)||v<lo||v>hi)throw Object.assign(new Error(k+' must be from '+lo+' to '+hi),{code:400});
  out[k]=v;
 }
 if(raw?.autoBan!==undefined)out.autoBan=Boolean(raw.autoBan);
 return out;
}
// Average per level: measured where there are enough checked players, else the baseline.
// rows: [{level, n, kd, winRate, hs, adr}] from the store.
export function levelAverages(rows=[],sampleSize=DEFAULT_RISK.sampleSize){
 const out={};
 for(let level=1;level<=10;level++){
  const m=rows.find(r=>r.level===level),base=BASELINE[level];
  out[level]=m&&m.n>=sampleSize?{kd:round(m.kd??base.kd,2),winRate:round(m.winRate??base.winRate,1),hs:round(m.hs??base.hs,1),adr:round(m.adr??base.adr,1),n:m.n,measured:true}:{...base,n:m?.n||0,measured:false};
 }
 return out;
}
const round=(n,d)=>Math.round(n*10**d)/10**d;

// faceit / leetify: what faceit.mjs and leetify.mjs return. site: {played, wins} of finished matches on this site.
export function assess({faceit,leetify,site,avg,config=DEFAULT_RISK,reviewed=false}){
 const reasons=[];
 const f=faceit?.status==='ok'?faceit:null,st=f?.stats;
 if(f&&st&&st.matches>=config.minMatches){
  const a=avg[f.level];
  if(st.kd!==null&&st.kd>=a.kd+config.kdMargin)reasons.push({key:'kd',text:'K/D '+st.kd.toFixed(2)+' vs '+a.kd.toFixed(2)+' average at level '+f.level});
  if(st.winRate!==null&&st.winRate>=a.winRate+config.winRateMargin)reasons.push({key:'winRate',text:'Win rate '+st.winRate+'% vs '+a.winRate+'%'});
  if(st.hs!==null&&st.hs>=a.hs+config.hsMargin)reasons.push({key:'hs',text:'Headshots '+st.hs+'% vs '+a.hs+'%'});
  if(st.adr!==null&&st.adr>=a.adr+config.adrMargin)reasons.push({key:'adr',text:'ADR '+st.adr+' vs '+a.adr});
 }
 // one signal is a warning only if it is K/D; anything else needs two
 const warning=reasons.some(r=>r.key==='kd')||reasons.length>=2?reasons.map(r=>r.text):null;
 const fMatches=st?.matches??(f?null:0),lMatches=leetify?.status==='ok'?leetify.matches:leetify?.status==='none'?0:null;
 const few=n=>n===null||n<config.lowMatches;
 // unknown on one side (no answer, private profile) leaves the decision to the other
 const tag=few(fMatches)&&few(lMatches)&&(fMatches!==null||lMatches!==null)?'new':null;
 const history={faceit:fMatches,leetify:lMatches};
 let ban=null;
 if(config.autoBan&&!reviewed&&(warning||tag)&&site.played>=config.banMatches&&100*site.wins/site.played>=config.banWinRate)
  ban='Smurfing: '+(warning?'stats above FACEIT level':'new account')+', won '+site.wins+' of '+site.played+' matches here';
 return {warning,tag,ban,history};
}
