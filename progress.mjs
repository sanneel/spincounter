// Weekly missions and ranks: players earn free cases by playing, not by paying in.
//
// What keeps it safe:
// - Only matches the house earned on count: no challenges between friends, no demo matches, no 1v1 without commission.
// - XP is what the house kept from the player's entry, in cents. A rank costs the price of its case / share,
//   so ranks never give back more than `share` percent, however the matches end.
// - Each week's missions include playing `spend` dollars of entries, and the three together pay one $2 case.
// - A free case is a row that opens once (packs.mjs: free). It gives the same chances as a paid one.
const DAY=24*3600e3;
const fail=(code,message)=>Object.assign(new Error(message),{code});

export const MISSION_CASE='recruit';
// rank, and the case for reaching it
export const RANKS=[['Silver I',null],['Silver II','recruit'],['Silver III','recruit'],['Silver IV','recruit'],['Silver Elite','recruit'],['Silver Elite Master','frost'],
 ['Gold Nova I','frost'],['Gold Nova II','frost'],['Gold Nova III','tiger'],['Gold Nova Master','breach'],['Master Guardian I','tiger'],['Master Guardian II','blaze'],
 ['Master Guardian Elite','blaze'],['Distinguished Master Guardian','dragon'],['Legendary Eagle','dragon'],['Legendary Eagle Master','phantom'],['Supreme Master First Class','phantom'],['The Global Elite','eagle']];

const is=(r,mode)=>mode==='spin'?r.kind==='spin':r.kind==='classic'&&r.format===mode;
const plays=(id,goal,text,mode)=>({id,goal,text,next:(n,r)=>n+(!mode||is(r,mode)?1:0)});
const wins=(id,goal,text,mode)=>({id,goal,text,next:(n,r,won)=>n+(won&&(!mode||is(r,mode))?1:0)});
// Two missions a week next to "play $50 of entries"; the pairs take turns.
export const WEEKS=[
 [plays('spin4',4,'Finish 4 SpinCounter matches','spin'),wins('win2',2,'Win 2 matches in any mode')],
 [wins('duel2',2,'Win 2 matches in 1v1','1v1'),plays('spin2',2,'Finish 2 SpinCounter matches','spin')],
 [{id:'streak2',goal:2,text:'Win 2 matches in a row',next:(n,r,won)=>won?n+1:0},plays('any6',6,'Finish 6 matches in any mode')],
 [wins('spinwin',1,'Win a SpinCounter match','spin'),plays('duel4',4,'Finish 4 matches in 1v1','1v1')],
];
// Weeks start on Monday, 00:00 UTC.
export const weekOf=at=>Math.floor((at/DAY+3)/7), weekStart=week=>(week*7-3)*DAY;

// cases: packs.json as parsed. rates() → what the house keeps of $1: {spin,duel}, for the page only.
export function makeProgress({store,cases,config,rates=()=>({spin:0,duel:0}),now=()=>Date.now()}){
 const {db,tx}=store.money,byId=new Map(cases.map(c=>[c.id,c]));
 for(const id of [MISSION_CASE,...RANKS.map(r=>r[1]).filter(Boolean)])if(!byId.has(id)||byId.get(id).until)throw new Error('packs.json has no lasting case "'+id+'", which ranks or missions give away');
 db.exec(`
  CREATE TABLE IF NOT EXISTS player_xp(user TEXT PRIMARY KEY,xp INTEGER NOT NULL,rank INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS mission_progress(user TEXT NOT NULL,week INTEGER NOT NULL,mission TEXT NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(user,week,mission));
  -- source: what it was for (rank:3, missions:2971); one case for each
  CREATE TABLE IF NOT EXISTS free_cases(id INTEGER PRIMARY KEY,user TEXT NOT NULL,pack TEXT NOT NULL,source TEXT NOT NULL,at INTEGER NOT NULL,used_at INTEGER);
  CREATE UNIQUE INDEX IF NOT EXISTS free_cases_source ON free_cases(user,source);`);
 const q={
  xp:db.prepare('SELECT xp,rank FROM player_xp WHERE user=?'),
  setXp:db.prepare('INSERT INTO player_xp(user,xp,rank) VALUES(?,?,?) ON CONFLICT(user) DO UPDATE SET xp=excluded.xp,rank=excluded.rank'),
  steps:db.prepare('SELECT mission,n FROM mission_progress WHERE user=? AND week=?'),
  step:db.prepare('INSERT INTO mission_progress(user,week,mission,n) VALUES(?,?,?,?) ON CONFLICT(user,week,mission) DO UPDATE SET n=excluded.n'),
  give:db.prepare('INSERT INTO free_cases(user,pack,source,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING'),
  left:db.prepare('SELECT pack,COUNT(*) AS n FROM free_cases WHERE user=? AND used_at IS NULL GROUP BY pack'),
  oldest:db.prepare('SELECT id FROM free_cases WHERE user=? AND pack=? AND used_at IS NULL ORDER BY id LIMIT 1'),
  use:db.prepare('UPDATE free_cases SET used_at=? WHERE id=? AND used_at IS NULL'),
 };
 const isBot=id=>!/^\d{17}$/.test(String(id));
 // XP needed for each rank at this share
 function ladder(share){let need=0;return RANKS.map(([name,id])=>({name,case:id,need:need+=id?Math.ceil(byId.get(id).price*1e4/share):0}));}
 const missions=(week,m)=>[{id:'spend',goal:m.spend,text:'Play $'+m.spend+' of entries',money:true,next:(n,r)=>n+r.stake},...WEEKS[week%WEEKS.length]];
 function give(user,id,source){if(q.give.run(user,id,source,now()).changes)store.log('auto','free-case',user,id+' for '+source);}
 // what the house kept from one entry in this match, in cents
 const kept=(r,edge)=>Math.max(0,Math.round(100*r.stake*(r.kind==='spin'?edge:r.pot>0?1-r.prize/r.pot:0)))||0;

 return {
  // After a match is paid. edge: the wheel's house edge.
  onResult(r,edge){
   const cents=kept(r,edge),{missions:m,ranks:k}=config();
   if(r.private||cents<=0||String(r.tableId).startsWith('demo-'))return;
   const week=weekOf(now()),list=missions(week,m);
   for(const user of r.players){
    if(isBot(user))continue;
    const won=r.winners.includes(user);
    tx(()=>{
     if(k.on){
      const was=q.xp.get(user)??{xp:0,rank:0},xp=was.xp+cents,steps=ladder(k.share);let rank=was.rank;
      while(rank+1<steps.length&&steps[rank+1].need<=xp){rank++;give(user,steps[rank].case,'rank:'+rank);}
      q.setXp.run(user,xp,rank);
     }
     if(m.on&&r.stake>=m.minEntry){
      const had=new Map(q.steps.all(user,week).map(x=>[x.mission,x.n]));let done=true;
      for(const x of list){
       const n=had.get(x.id)??0;if(n>=x.goal)continue;
       const next=Math.min(x.goal,x.next(n,r,won));if(next!==n)q.step.run(user,week,x.id,next);
       if(next<x.goal)done=false;
      }
      if(done)give(user,MISSION_CASE,'missions:'+week);
     }
    });
   }
  },
  // free cases waiting to be opened: {recruit:2}
  left:user=>Object.fromEntries(q.left.all(user).map(x=>[x.pack,x.n])),
  // inside the tx that opens the case
  use(user,id){const t=q.oldest.get(user,id);if(!t||!q.use.run(now(),t.id).changes)throw fail(409,'You have no free '+(byId.get(id)?.name||'')+' case');},
  view(user=null){
   const {missions:m,ranks:k}=config(),week=weekOf(now()),had=new Map(user?q.steps.all(user,week).map(x=>[x.mission,x.n]):[]),me=(user&&q.xp.get(user))||{xp:0,rank:0},c=byId.get(MISSION_CASE);
   const list=missions(week,m).map(x=>{const n=Math.min(x.goal,had.get(x.id)??0);return {text:x.text,goal:x.goal,n,money:Boolean(x.money),done:n>=x.goal};});
   return {
    missions:{on:m.on,ends:weekStart(week+1),minEntry:m.minEntry,case:{id:c.id,name:c.name,price:c.price},list,done:list.every(x=>x.done)},
    ranks:{on:k.on,xp:me.xp,rank:me.rank,perDollar:{spin:Math.round(rates().spin*1000)/10,duel:Math.round(rates().duel*1000)/10},list:ladder(k.share).map(x=>({name:x.name,need:x.need,case:x.case?{id:x.case,name:byId.get(x.case).name,price:byId.get(x.case).price}:null}))},
    free:user?this.left(user):{},
   };
  },
 };
}
