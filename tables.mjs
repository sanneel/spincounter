// Many tables at once. Each table has a kind (spin = wheel multiplies the pot,
// classic = winners split the pot), a format (1v1, 2v2, 5v5, 1v1 AWP) and a
// stake in test points. Stakes are held when a player sits down and returned
// on leave, cancel or a failed start.
//
// Spin Counter 1v1 and 1v1 AWP are 4-player brackets: two semifinals, then a
// final between the winners. Every other table is one match.
//
// Game servers are a small pool of slots. Each match waits in a queue until a
// slot is free, so with one server the semifinals play one after the other and
// with two servers they play at the same time.
import {randomBytes,randomInt} from 'node:crypto';

const random=()=>randomBytes(18).toString('base64url');
export const FORMATS=Object.freeze({
 '1v1':{size:1,label:'1v1'},
 '2v2':{size:2,label:'2v2'},
 '5v5':{size:5,label:'5v5'},
 '1v1awp':{size:1,label:'1v1 AWP'},
});
export const KINDS=Object.freeze({
 spin:{label:'Spin Counter',formats:['1v1','2v2','1v1awp'],bracket:['1v1','1v1awp']},
 classic:{label:'მაგიდა',formats:['1v1','2v2','5v5','1v1awp'],bracket:[]},
});
export const MULTIPLIERS=Object.freeze([1,1.5,2,3,5,10]);
export const STAKE_MIN=1, STAKE_MAX=1000, START_BALANCE=1000;
const OFFICIAL_MAP=/^(?:de|cs|aim|awp|fy|ar|dz|gd)_[a-z0-9_]{1,24}$/, WORKSHOP_ID=/^\d{6,20}$/;
// Map list from maps.json: [{name, map, formats}]. map is an official map name or a workshop ID.
export function parseMapPool(raw){
 const list=Array.isArray(raw?.maps)?raw.maps:[];
 return list.map(m=>{
  const name=String(m?.name||'').trim().slice(0,40),map=String(m?.map||'').trim(),formats=Array.isArray(m?.formats)?m.formats.filter(f=>FORMATS[f]):[];
  if(!name||!(OFFICIAL_MAP.test(map)||WORKSHOP_ID.test(map))||!formats.length)throw new Error('maps.json: bad entry '+JSON.stringify(m).slice(0,80));
  return {name,map,formats};
 });
}
// A pasted workshop link or bare ID -> the numeric ID, else null.
export function workshopId(text){
 const s=String(text||'').trim(),m=s.match(/[?&]id=(\d{6,20})/);
 return m?m[1]:WORKSHOP_ID.test(s)?s:null;
}
const isBracket=(kind,format)=>KINDS[kind]?.bracket.includes(format);
// Seats per group: a bracket has 2 groups of 2 (semifinal A and B); a plain table has 2 teams of size.
const groupSize=(kind,format)=>isBracket(kind,format)?2:FORMATS[format].size;
const ACTIVE=['waiting','playing'];
const STAGE_INDEX={semi_a:0,semi_b:1,final:2};
const fail=(code,message)=>Object.assign(new Error(message),{code});

// Tell the players why the server did not start. Provider messages hold no secrets (HTTP status, state checks only).
export function startFailure(e){
 const msg=String(e?.message||''),code=e?.httpStatus,tail=' შენატანები დაბრუნდა.';
 if(code===401||code===403)return 'DatHost-მა email ან პაროლი არ მიიღო (HTTP '+code+'). შეამოწმე DATHOST_EMAIL და DATHOST_PASSWORD Render-ზე.'+tail;
 if(code===404)return 'DatHost-ზე სერვერი ამ ID-ით ვერ მოიძებნა (HTTP 404). შეამოწმე DATHOST_SERVER_1_ID.'+tail;
 if(/must be stopped|unmanaged/.test(msg))return 'DatHost სერვერი უკვე ჩართულია სხვა რამისთვის. გააჩერე ის DatHost-ის პანელში და სცადე თავიდან.'+tail;
 if(e?.uncertain)return 'არ ვიცით, ჩაირთო თუ არა DatHost სერვერი. შეამოწმე პანელში და საჭიროებისას გააჩერე.'+tail;
 if(code)return 'DatHost-მა მოთხოვნა უარყო (HTTP '+code+').'+tail;
 return 'სერვერი ვერ ჩაირთო: '+msg.slice(0,140)+tail;
}

export function makeLobby({provider,mapPool=[],allowCustomMap=true,slotCount=1,balances,profiles,admin=()=>null,timeoutMin=60,prewarm=true,idleStopMin=10,log=console,now=()=>Date.now()}){
 const tables=new Map(), byUser=new Map();
 const slots=Array.from({length:slotCount},(_,i)=>({n:i+1,busy:null,warm:false,blocked:false,idleSince:now()}));
 let queueSeq=0;
 // One-server brackets: the SpinBracket plugin plays both semifinals and the final on one server, back to back.
 const oneServerBracket=Boolean(provider.bracketOnOneServer);
 const name=id=>profiles.get(id)?.name||null;
 const seats=t=>t.teams.flat();
 const isFull=t=>t.teams.every(x=>x.length===t.size);
 const pot=t=>t.stake*t.size*2;
 const balance=id=>balances.get(id)??START_BALANCE;
 const pay=(id,n)=>balances.set(id,balance(id)+n);
 const live=m=>m.state==='starting'||m.state==='live';

 function check(kind,format,stake){
  if(!KINDS[kind])throw fail(400,'უცნობი მაგიდის ტიპი');
  if(!KINDS[kind].formats.includes(format))throw fail(400,'ეს ფორმატი ამ მაგიდისთვის არ არის');
  if(!Number.isInteger(stake)||stake<STAKE_MIN||stake>STAKE_MAX)throw fail(400,`შენატანი უნდა იყოს ${STAKE_MIN}-დან ${STAKE_MAX}-მდე`);
 }
 function sit(t,uid,team){
  if(byUser.has(uid))throw fail(409,'უკვე სხვა მაგიდასთან ზიხარ');
  if(balance(uid)<t.stake)throw fail(409,'სატესტო ბალანსი არ კმარა');
  const free=[0,1].filter(i=>t.teams[i].length<t.size);
  if(!free.length)throw fail(409,'მაგიდა სავსეა');
  const side=free.includes(team)?team:free.sort((a,b)=>t.teams[a].length-t.teams[b].length)[0];
  t.teams[side].push({id:uid,ready:false});
  pay(uid,-t.stake);byUser.set(uid,t.id);
 }
 function chooseMap(format,name,custom){
  if(custom!==undefined&&custom!==null&&String(custom).trim()){
   if(!allowCustomMap)throw fail(400,'საკუთარი workshop რუკა ამ სერვერზე გამორთულია');
   const id=workshopId(custom);if(!id)throw fail(400,'workshop ლინკი ვერ წავიკითხე. ჩასვი ლინკი ან რუკის ნომერი.');
   return {name:'Workshop '+id,map:id,custom:true};
  }
  const options=mapPool.filter(m=>m.formats.includes(format));
  if(name){const m=options.find(x=>x.name===name);if(!m)throw fail(400,'ეს რუკა ამ ფორმატისთვის არ არის');return {name:m.name,map:m.map};}
  return options[0]?{name:options[0].name,map:options[0].map}:null;
 }
 function create(uid,{kind,format,stake,map,customMap}){
  stake=Number(stake);check(kind,format,stake);
  const chosen=chooseMap(format,map,customMap);
  if(byUser.has(uid))throw fail(409,'უკვე სხვა მაგიდასთან ზიხარ');
  if([...tables.values()].filter(t=>t.phase==='open').length>=40)throw fail(429,'ძალიან ბევრი ღია მაგიდაა');
  const size=groupSize(kind,format);
  const t={id:random(),kind,format,size,bracket:isBracket(kind,format),stake,map:chosen,creator:uid,createdAt:now(),teams:[[],[]],phase:'open',
   wheel:kind==='spin'?MULTIPLIERS.map(m=>Math.round(stake*size*2*m)):null,prizeIndex:null,prize:null,
   matches:[],error:null,result:null,finishedAt:0};
  sit(t,uid,0);tables.set(t.id,t);warmUp();return t;
 }
 function join(uid,tableId,team){
  const t=tables.get(tableId);
  if(!t)throw fail(404,'მაგიდა აღარ არსებობს');
  if(t.phase!=='open')throw fail(409,'მატჩი ამ მაგიდასთან უკვე დაიწყო');
  sit(t,uid,team);warmUp();return t;
 }
 function leave(uid){
  const t=tables.get(byUser.get(uid));
  if(!t)throw fail(409,'მაგიდასთან არ ზიხარ');
  if(t.phase!=='open')throw fail(409,'მატჩი უკვე დაიწყო');
  t.teams=t.teams.map(x=>x.filter(s=>s.id!==uid));byUser.delete(uid);pay(uid,t.stake);
  for(const s of seats(t))s.ready=false;
  if(!seats(t).length)tables.delete(t.id);
 }
 function addMatch(t,label,teams){
  const m={id:random(),token:random(),label,teams,state:'queued',queuedAt:++queueSeq,slot:null,providerId:null,address:null,
   launchedAt:0,uncertain:false,winnerTeam:null,score:null,work:null};
  t.matches.push(m);return m;
 }
 function ready(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||t.phase!=='open')throw fail(409,'ჯერ მაგიდას შეუერთდი');
  seats(t).find(s=>s.id===uid).ready=true;
  if(isFull(t)&&seats(t).every(s=>s.ready)){
   t.phase='waiting';
   if(t.wheel){t.prizeIndex=randomInt(t.wheel.length);t.prize=t.wheel[t.prizeIndex];}else t.prize=pot(t);
   const ids=t.teams.map(x=>x.map(s=>s.id));
   if(t.bracket){
    addMatch(t,'ნახევარფინალი A',[[ids[0][0]],[ids[0][1]]]);
    addMatch(t,'ნახევარფინალი B',[[ids[1][0]],[ids[1][1]]]);
    if(oneServerBracket){
     t.run={id:random(),token:random(),state:'queued',queuedAt:++queueSeq,slot:null,providerId:null,address:null,launchedAt:0,uncertain:false,work:null,
      players:[ids[0][0],ids[0][1],ids[1][0],ids[1][1]]};
     for(const m of t.matches)m.state='waiting';
    }
   }else addMatch(t,'მატჩი',ids);
   schedule();
  }
 }
 // Players leave a finished table by going back to the list; the table goes away with its last viewer.
 function dismiss(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||!['complete','error'].includes(t.phase))throw fail(409,'მატჩი ჯერ არ დასრულებულა');
  byUser.delete(uid);
  if(!seats(t).some(s=>byUser.get(s.id)===t.id))tables.delete(t.id);
 }
 function cancel(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||!ACTIVE.includes(t.phase))throw fail(409,'გასაუქმებელი მატჩი არ არის');
  if(uid!==t.creator&&uid!==admin())throw fail(403,'მატჩის გაუქმება შეუძლია მაგიდის შემქმნელს');
  abort(t,'მატჩი გაუქმდა. შენატანები დაბრუნდა.');
 }

 // Oldest queued match first, across all tables.
 function schedule(){
  const queued=[];
  for(const t of tables.values())if(ACTIVE.includes(t.phase)){
   if(t.run){if(t.run.state==='queued')queued.push([t,t.run]);continue;}
   for(const m of t.matches)if(m.state==='queued')queued.push([t,m]);
  }
  queued.sort((a,b)=>a[1].queuedAt-b[1].queuedAt);
  for(const [t,m] of queued){
   const slot=slots.find(s=>!s.busy&&!s.blocked);
   if(!slot)return;
   if(m===t.run)launchRun(t,m,slot);else launch(t,m,slot);
  }
 }
 function launch(t,m,slot){
  slot.busy=m.id;m.slot=slot.n;m.state='starting';m.launchedAt=now();t.phase='playing';
  m.work=Promise.resolve().then(()=>provider.start({slot:slot.n,matchId:m.id,teams:m.teams,format:t.format,kind:t.kind,map:t.map?.map,webhookToken:m.token}))
   .then(out=>{
    if(m.state!=='starting')return;
    m.providerId=String(out.providerId);m.address=out.address??null;slot.warm=true;
    if(out.ready&&m.address)m.state='live';
   })
   .catch(e=>{if(e?.uncertain)m.uncertain=true;log.error('[match] start failed:',String(e?.message||e).slice(0,200));abort(t,startFailure(e));});
 }
 function launchRun(t,r,slot){
  slot.busy=r.id;r.slot=slot.n;r.state='starting';r.launchedAt=now();t.phase='playing';
  r.work=Promise.resolve().then(()=>provider.start({slot:slot.n,matchId:r.id,players:r.players,bracket:true,format:t.format,kind:t.kind,map:t.map?.map,webhookToken:r.token}))
   .then(out=>{
    if(r.state!=='starting')return;
    r.providerId=String(out.providerId);r.address=out.address??null;slot.warm=true;
    if(out.ready&&r.address)r.state='live';
   })
   .catch(e=>{if(e?.uncertain)r.uncertain=true;log.error('[bracket] start failed:',String(e?.message||e).slice(0,200));abort(t,startFailure(e));});
 }
 // Reports from the SpinBracket plugin: a match started or ended; the site keeps the bracket and pays out.
 function bracketEvent(t,ev){
  if(!t.run||t.phase!=='playing'||!ev)return;
  if(ev.type==='error'){abort(t,'სერვერზე ტურნირი შეწყდა. შენატანები დაბრუნდა.');return;}
  const m=t.matches[STAGE_INDEX[ev.match]];
  if(!m)return;
  if(ev.type==='match_start'){m.state='live';m.launchedAt=now();return;}
  if(ev.type==='match_end'){
   if(m.state!=='live')m.state='live';
   const team=m.teams.findIndex(side=>side.includes(ev.winner));
   finishMatch(t,m,team,ev.score);
   if(t.phase==='complete')releaseRun(t);
  }
 }
 function releaseRun(t){
  const r=t.run;if(!r||r.state==='done')return;
  const was=r.state;r.state='done';
  if(was==='starting'||was==='live')release(r);
 }
 function abort(t,why){
  if(!ACTIVE.includes(t.phase))return;
  t.phase='error';t.error=why;t.finishedAt=now();
  for(const s of seats(t))pay(s.id,t.stake);
  for(const m of t.matches){const was=m.state;m.state='done';if(!t.run&&(was==='starting'||was==='live')){m.failed=true;release(m);}}
  if(t.run){t.run.failed=true;releaseRun(t);}
 }
 function finishMatch(t,m,team,score){
  if(!live(m)||t.phase!=='playing'||![0,1].includes(team))return false;
  m.state='done';m.winnerTeam=team;m.score=typeof score==='string'&&/^\d{1,3}\s*:\s*\d{1,3}$/.test(score)?score:null;
  release(m);
  const final=t.matches.find(x=>x.label==='ფინალი');
  if(t.bracket&&!final){
   if(t.matches.every(x=>x.state==='done')){const f=addMatch(t,'ფინალი',t.matches.map(x=>x.teams[x.winnerTeam]));if(t.run)f.state='waiting';}
   schedule();return true;
  }
  // last match decided: pay the prize
  const winners=m.teams[team],each=Math.floor(t.prize/winners.length);
  for(const id of winners)pay(id,each);
  t.phase='complete';t.finishedAt=now();t.result={winners,each,score:m.score};
  return true;
 }
 // Free the slot. Keep the server running when tables still want it, so the next match starts at once.
 // The slot stays busy until a start call still in flight has settled, so two starts never overlap on one server.
 // A failed or canceled match always stops the server: it may still be running the old match, and the slot must be clean.
 function release(m){
  const slot=slots.find(s=>s.busy===m.id);if(!slot)return;
  Promise.resolve(m.work).catch(()=>{}).then(async()=>{
   if(slot.busy!==m.id)return;
   if(m.uncertain){slot.blocked=true;log.error('[match] slot',slot.n,'blocked: boot outcome unknown, check the DatHost panel');}
   else if(m.failed||!(prewarm&&demand()))await stopSlot(slot);
   slot.busy=null;slot.idleSince=now();
   schedule();
  });
 }
 function stopSlot(slot){
  if(!provider.stop)return;
  return Promise.resolve().then(()=>provider.stop({slot:slot.n})).then(()=>{slot.warm=false;},e=>{slot.blocked=true;log.error('[match] stop failed on slot',slot.n+':',String(e?.message||e).slice(0,200));});
 }
 const demand=()=>[...tables.values()].some(t=>t.phase==='open'||t.run?.state==='queued'||t.matches.some(m=>m.state==='queued'));
 // Boot an idle server as soon as someone opens or joins a table: the ~2 minute CS2 boot then overlaps with players getting ready.
 function warmUp(){
  if(!prewarm||typeof provider.warm!=='function')return;
  const slot=slots.find(s=>!s.busy&&!s.blocked&&!s.warm&&!s.warming);if(!slot)return;
  slot.warming=true;
  Promise.resolve().then(()=>provider.warm({slot:slot.n})).then(()=>{slot.warm=true;slot.idleSince=now();},e=>log.error('[match] warm-up failed on slot',slot.n+':',String(e?.message||e).slice(0,200))).finally(()=>{slot.warming=false;});
 }

 async function keep(t,m){
  if(!live(m)||!m.providerId||t.phase!=='playing'||typeof provider.poll!=='function')return;
  const d=await provider.poll({slot:m.slot,providerId:m.providerId});
  if(!live(m)||t.phase!=='playing')return;
  if(d.ready&&d.address){m.state='live';m.address=d.address;}
  if(d.status==='review'){log.error('[match] needs review: server not ready in time or result did not match');abort(t,m.state==='live'?'MatchZy-ს შედეგი არ დაემთხვა მაგიდას. შენატანები დაბრუნდა.':'სერვერი დროზე არ გამზადდა ან MatchZy-მ მატჩი ვერ ჩატვირთა. შენატანები დაბრუნდა.');return;}
  if(d.status==='canceled'){abort(t,'მატჩი გაუქმდა გამარჯვებულის გარეშე. შენატანები დაბრუნდა.');return;}
  if(d.status==='finished'&&[0,1].includes(d.winnerTeam))finishMatch(t,m,d.winnerTeam,Array.isArray(d.scores)?d.scores.join(' : '):null);
 }
 async function keepRun(t){
  const r=t.run;
  if(!r||!(r.state==='starting'||r.state==='live')||!r.providerId||t.phase!=='playing'||typeof provider.poll!=='function')return;
  const d=await provider.poll({slot:r.slot,providerId:r.providerId});
  if(t.run!==r||t.phase!=='playing')return;
  if(d.ready&&d.address){r.state='live';r.address=d.address;}
  if(d.status==='review'){log.error('[bracket] needs review: server not ready in time or the plugin reported an error');abort(t,'სერვერი დროზე არ გამზადდა ან ტურნირის პლაგინმა ვერ ჩატვირთა. შენატანები დაბრუნდა.');}
 }
 async function tick(){
  const at=now();
  for(const t of tables.values()){
   if(t.matches.some(m=>live(m)&&at-m.launchedAt>timeoutMin*60e3))abort(t,'მატჩმა დროის ლიმიტს გადააჭარბა. შენატანები დაბრუნდა.');
   if(t.run&&(t.run.state==='starting'||t.run.state==='live')&&at-t.run.launchedAt>timeoutMin*3*60e3)abort(t,'ტურნირმა დროის ლიმიტს გადააჭარბა. შენატანები დაბრუნდა.');
   if(['complete','error'].includes(t.phase)&&at-t.finishedAt>30*60e3){for(const s of seats(t))if(byUser.get(s.id)===t.id)byUser.delete(s.id);tables.delete(t.id);}
  }
  for(const slot of slots)if(slot.warm&&!slot.busy&&!demand()&&at-slot.idleSince>idleStopMin*60e3){slot.idleSince=at;stopSlot(slot);}
  const jobs=[];for(const t of tables.values()){if(t.run){jobs.push(keepRun(t));continue;}for(const m of t.matches)jobs.push(keep(t,m));}
  for(const r of await Promise.allSettled(jobs))if(r.status==='rejected')log.error('[match] poll failed:',String(r.reason?.message||r.reason).slice(0,200));
 }
 async function event(providerId,bracketEv){
  for(const t of tables.values()){
   if(t.run&&t.run.providerId===String(providerId)){if(bracketEv)bracketEvent(t,bracketEv);else await keepRun(t);return;}
   for(const m of t.matches)if(m.providerId===String(providerId)){await keep(t,m);return;}
  }
 }
 // Simulation only: the viewer's own running match is won by side `team` (0 = first listed side).
 function mockResult(uid,team){
  const t=tables.get(byUser.get(uid));
  const m=t?.matches.find(x=>x.state==='live'&&x.teams.flat().includes(uid));
  if(!m||!finishMatch(t,m,team,team===0?'3 : 1':'1 : 3'))throw fail(409,'ეს შედეგი ვერ ჩაითვლება');
 }

 const seatView=(s,viewer)=>({label:name(s.id)||'მოთამაშე',avatar:profiles.get(s.id)?.avatar||null,ready:s.ready,me:s.id===viewer});
 function summary(t,viewer){
  const taken=seats(t).length;
  return {id:t.id,kind:t.kind,format:t.format,bracket:t.bracket,label:(t.kind==='spin'?'Spin Counter ':'')+FORMATS[t.format].label,size:t.size,stake:t.stake,pot:pot(t),map:t.map?.name||null,
   wheel:t.wheel,phase:t.phase,taken,total:t.size*2,mine:byUser.get(viewer)===t.id,
   teams:viewer?t.teams.map(x=>x.map(s=>seatView(s,viewer))):null};
 }
 function matchView(t,m,viewer,queue){
  const mine=m.teams.flat().includes(viewer);
  return {label:m.label,state:m.state,mine,
   teams:m.teams.map(side=>side.map(id=>({label:name(id)||'მოთამაშე',me:id===viewer}))),
   winnerTeam:m.winnerTeam,score:m.score,
   queuePos:m.state==='queued'?queue.indexOf(m)+1:null,
   address:mine&&m.state==='live'?(t.run?t.run.address:m.address):null};
 }
 function view(viewer){
  const mine=tables.get(byUser.get(viewer));
  const queue=[];for(const t of tables.values())if(ACTIVE.includes(t.phase))for(const m of t.matches)if(m.state==='queued')queue.push(m);
  for(const t of tables.values())if(t.run?.state==='queued')queue.push(t.run);
  queue.sort((a,b)=>a.queuedAt-b.queuedAt);
  let table=null;
  if(mine){
   const matches=mine.matches.map(m=>matchView(mine,m,viewer,queue));
   const current=matches.find(m=>m.mine&&m.state!=='done')||null;
   table={...summary(mine,viewer),creator:mine.creator===viewer,prizeIndex:mine.prizeIndex,prize:mine.prize,error:mine.error,
    canCancel:ACTIVE.includes(mine.phase)&&(mine.creator===viewer||admin()===viewer),
    matches,current,
    server:mine.run?{state:mine.run.state,queuePos:mine.run.state==='queued'?queue.indexOf(mine.run)+1:null,address:mine.run.state==='live'&&mine.teams.flat().some(s=>s.id===viewer)?mine.run.address:null}:null,
    out:mine.bracket&&mine.matches.some(m=>m.state==='done'&&m.winnerTeam!==null&&m.teams.flat().includes(viewer)&&!m.teams[m.winnerTeam].includes(viewer)),
    result:mine.result?{won:mine.result.winners.includes(viewer),each:mine.result.each,score:mine.result.score,
     winners:mine.result.winners.map(id=>name(id)||'მოთამაშე')}:null};
  }
  return {
   tables:[...tables.values()].filter(t=>t.phase==='open').sort((a,b)=>b.createdAt-a.createdAt).map(t=>summary(t,viewer)),
   table,
   servers:{total:slots.length,busy:slots.filter(s=>s.busy).length,warm:slots.filter(s=>s.warm&&!s.busy).length},
  };
 }
 return {create,join,leave,ready,dismiss,cancel,tick,event,mockResult,view,tableOf:uid=>byUser.get(uid)??null};
}
