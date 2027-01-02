// Many tables at once. Each table has a kind (spin = the wheel sets the prize
// when every seat is ready, classic = winners split the pot), a format (1v1, 2v2, 5v5, 1v1 AWP) and a
// stake in SD (SpinDollar). Stakes are held when a player sits down and returned
// on leave, cancel or a failed start.
//
// Spin Counter 1v1 and 1v1 AWP are 4-player brackets: two semifinals, then a
// final between the winners. Every other table is one match.
//
// Game servers are a small pool of slots. Each match waits in a queue until a
// slot is free, so with one server the semifinals play one after the other and
// with two servers they play at the same time.
import {randomBytes,randomInt} from 'node:crypto';
import {DEFAULT_WHEEL,newSeed,seedHash,spin as spinWheel,wheelMath} from './wheel.mjs';

const random=()=>randomBytes(18).toString('base64url');
export const FORMATS=Object.freeze({
 '1v1':{size:1,label:'1v1'},
 '2v2':{size:2,label:'2v2'},
 '5v5':{size:5,label:'5v5'},
 '1v1awp':{size:1,label:'1v1 AWP'},
});
export const KINDS=Object.freeze({
 spin:{label:'Spin Counter',formats:['1v1','2v2','1v1awp'],bracket:['1v1','1v1awp']},
 classic:{label:'Table',formats:['1v1','2v2','5v5','1v1awp'],bracket:[]},
});
// A Spin Counter table's prize is decided by the wheel (wheel.mjs) the moment every seat is ready.
export const STAKE_MIN=1, STAKE_MAX=1000, START_BALANCE=1000;
// The house's share of a 1v1 or 5v5 pot, in percent: set in the back office, 10 until then.
export const COMMISSION_DEFAULT=10, COMMISSION_MAX=30;
// A party is at most one 5v5 team.
export const PARTY_MAX=FORMATS['5v5'].size;
const OFFICIAL_MAP=/^(?:de|cs|aim|awp|fy|ar|dz|gd)_[a-z0-9_]{1,24}$/, WORKSHOP_ID=/^\d{6,20}$/;
// Map list from maps.json: [{name, map, formats, kinds}]. map is an official map name or a workshop ID.
// kinds is optional: ["spin"] keeps a map for SpinCounter only, and SpinCounter then plays on it.
export function parseMapPool(raw){
 const list=Array.isArray(raw?.maps)?raw.maps:[];
 return list.map(m=>{
  const name=String(m?.name||'').trim().slice(0,40),map=String(m?.map||'').trim(),formats=Array.isArray(m?.formats)?m.formats.filter(f=>FORMATS[f]):[];
  const kinds=m?.kinds===undefined?null:Array.isArray(m.kinds)&&m.kinds.length&&m.kinds.every(k=>Object.hasOwn(KINDS,k))?[...m.kinds]:undefined;
  if(!name||!(OFFICIAL_MAP.test(map)||WORKSHOP_ID.test(map))||!formats.length||kinds===undefined)throw new Error('maps.json: bad entry '+JSON.stringify(m).slice(0,80));
  return {name,map,formats,kinds};
 });
}
// The maps a table can use, first one the default: a map kept for this kind of table comes before the shared ones.
export const mapsFor=(pool,kind,format)=>pool.filter(m=>m.formats.includes(format)&&(!m.kinds||m.kinds.includes(kind)))
 .sort((a,b)=>Number(Boolean(b.kinds))-Number(Boolean(a.kinds)));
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
// Test bots: the host can fill empty seats with them. A bot pays no entry, and a prize a bot wins is not paid.
// Their IDs are outside the Steam range, so they can never be a real account: 9 followed by 14 zeros and the seat number.
export const isBotId=id=>/^90{14}\d{2}$/.test(String(id));
const botId=n=>'9'+'0'.repeat(14)+String(n).padStart(2,'0');
// The real players among a list of seats.
const humanSeats=list=>list.map(x=>x.id).filter(x=>!isBotId(x));
// "4–7", or "5" for a single level.
const rangeText=l=>l.min===l.max?String(l.min):l.min+'–'+l.max;

// Tell the players why the server did not start. Provider messages hold no secrets (HTTP status, state checks only).
export function startFailure(e){
 const msg=String(e?.message||''),code=e?.httpStatus,tail=' Entries were refunded.';
 if(code===401||code===403)return 'DatHost rejected the email or password (HTTP '+code+'). Check DATHOST_EMAIL and DATHOST_PASSWORD on Render.'+tail;
 if(code===404)return 'DatHost has no server with this ID (HTTP 404). Check GAME_SERVERS / DATHOST_SERVER_1_ID.'+tail;
 if(/must be stopped|unmanaged/.test(msg))return 'The DatHost server is already running for something else. Stop it in the DatHost panel and try again.'+tail;
 if(e?.uncertain)return 'We do not know whether the DatHost server started. Check the panel and stop it if needed.'+tail;
 if(code)return 'DatHost rejected the request (HTTP '+code+').'+tail;
 return 'The server could not start: '+msg.slice(0,140)+tail;
}

// Money in memory, for a lobby without a database. store.mjs has the same moves on disk.
export function memoryLedger(balances){
 const held=new Map();
 const balance=id=>balances.get(id)??START_BALANCE;
 const add=(id,n)=>balances.set(id,balance(id)+n);
 return {balance,
  hold(id,table,amount){add(id,-amount);held.set(table+' '+id,amount);},
  release(id,table){const key=table+' '+id;if(held.has(key)){add(id,held.get(key));held.delete(key);}},
  shrink(id,table,amount){const key=table+' '+id;add(id,held.get(key)-amount);held.set(key,amount);},
  settle(table,payouts){for(const key of held.keys())if(key.startsWith(table+' '))held.delete(key);for(const [id,n] of payouts)add(id,n);},
 };
}

// bots: 'any' = any table (simulation), 'bracket' = Spin brackets run by the SpinBracket plugin, null = off.
export function makeLobby({provider,mapPool=[],allowCustomMap=true,slotCount=1,faceit=null,bots=null,balances,ledger=memoryLedger(balances),profiles,admin=()=>null,timeoutMin=60,prewarm=true,idleStopMin=10,log=console,now=()=>Date.now(),maxOpen=5000,onResult=()=>{},wheel=()=>DEFAULT_WHEEL,canPlay=()=>null,tag=()=>null,cupsPlay=()=>false,readySeconds=90,openExpireMin=45,commission=()=>0,playerKey=()=>null}){
 const tables=new Map(), byUser=new Map();
 // Challenges: private tables a player was invited to, and who turned whom down lately.
 const invites=new Map(), declined=new Map();
 // Cup matches (cups.mjs). Not tables: nobody sits, nothing is staked or saved as a result. They share the servers and
 // the queue, and every outcome goes back to the cup through t.on(type, match number, details).
 const cupRuns=new Map();
 const everyRun=()=>[...tables.values(),...cupRuns.values()];
 // The open-table list is the same for every viewer, so it is built once and
 // reused until a table changes (or for a second, so names and levels catch up).
 // When building it gets slow, changes are batched so it costs at most ~5% of the time.
 let listCache=null, listDirty=false;
 const changed=()=>{listDirty=true;};
 // How many tables of one game and format a viewer is sent.
 const LIST_PER_FORMAT=10, QUICK_STAKES=new Set([5,10,25,50,100]);
 // One slot per game server. region null = unnamed; players null = no known player limit.
 const pool=provider.servers?.length?provider.servers:Array.from({length:slotCount},()=>({}));
 const slots=pool.map((s,i)=>({n:i+1,region:s.region??null,players:s.slots??Infinity,busy:null,warm:false,blocked:false,idleSince:now()}));
 const regions=[...new Set(slots.map(s=>s.region).filter(Boolean))];
 let queueSeq=0;
 // A short match number for people ("#1024"); the id stays the real key.
 let tableSeq=1000;
 // One-server brackets: the SpinBracket plugin plays both semifinals and the final on one server, back to back.
 const oneServerBracket=Boolean(provider.bracketOnOneServer);
 const name=id=>isBotId(id)?'BOT '+Number(id.slice(-2)):profiles.get(id)?.name||null;
 const humans=list=>list.filter(id=>!isBotId(id));
 const botsAllowed=t=>bots==='any'||(bots==='bracket'&&t.bracket&&oneServerBracket);
 const seats=t=>t.teams.flat();
 const isFull=t=>t.teams.every(x=>x.length===t.size);
 const pot=t=>t.stake*t.size*2;
 const captainFirst=(t,ids)=>ids.includes(t.creator)?[t.creator,...ids.filter(id=>id!==t.creator)]:ids;
 // 1v1 and 5v5: the house keeps this share of the pot (whole SD, rounded down); the winners split the rest.
 // The rate is fixed when the table opens. SpinCounter has none: the wheel's odds are its edge.
 const commissionRate=kind=>{if(kind==='spin')return 0;const r=Number(commission());return Number.isFinite(r)?Math.min(Math.max(r,0),COMMISSION_MAX):0;};
 const rakeOf=t=>Math.floor(pot(t)*(t.commission||0)/100);
 const live=m=>m.state==='starting'||m.state==='live';
 // Player slots a game needs on the server: everyone at once for a one-server bracket, else one match.
 const needs=t=>t.bracket?(oneServerBracket?4:2):t.size*2;
 const fits=(slot,t)=>slot.players>=needs(t)&&(!t.region||slot.region===t.region);

 // Parties: friends who sit on one 5v5 team. The leader picks the table; every member pays their own entry.
 // Kept in memory like the tables: a restart ends every party.
 const parties=new Map(), byParty=new Map(), partyCodes=new Map();
 const CODE_CHARS='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
 const partyOf=uid=>parties.get(byParty.get(uid))||null;
 function newCode(){for(;;){let c='';for(let i=0;i<6;i++)c+=CODE_CHARS[randomInt(CODE_CHARS.length)];if(!partyCodes.has(c))return c;}}
 const memberKey=()=>randomBytes(6).toString('base64url');
 function partyCreate(uid){
  if(byParty.has(uid))throw fail(409,'You are already in a party');
  const p={id:random(),code:newCode(),leader:uid,members:[uid],keys:new Map([[uid,memberKey()]]),createdAt:now()};
  parties.set(p.id,p);partyCodes.set(p.code,p.id);byParty.set(uid,p.id);return p;
 }
 const partyByCode=code=>parties.get(partyCodes.get(String(code||'').trim().toUpperCase()))||null;
 function partyJoin(uid,code){
  const p=partyByCode(code);
  if(!p)throw fail(404,'No party with that code');
  if(byParty.get(uid)===p.id)return p;
  if(byParty.has(uid))throw fail(409,'Leave your party first');
  if(p.members.length>=PARTY_MAX)throw fail(409,'This party is full');
  p.members.push(uid);p.keys.set(uid,memberKey());byParty.set(uid,p.id);return p;
 }
 // Out of the party; the next member leads when the leader goes, and an empty party ends.
 function dropMember(p,uid){
  p.members=p.members.filter(x=>x!==uid);p.keys.delete(uid);byParty.delete(uid);
  if(!p.members.length){parties.delete(p.id);partyCodes.delete(p.code);return;}
  if(p.leader===uid)p.leader=p.members[0];
 }
 function partyLeave(uid){const p=partyOf(uid);if(!p)throw fail(409,'You are not in a party');dropMember(p,uid);}
 function partyKick(uid,key){
  const p=partyOf(uid);if(!p)throw fail(409,'You are not in a party');
  if(p.leader!==uid)throw fail(403,'Only the party leader can remove players');
  const target=[...p.keys].find(([,k])=>k===String(key||''))?.[0];
  if(!target||target===uid)throw fail(404,'That player is not in your party');
  dropMember(p,target);
 }
 // Who sits down with uid: the whole party when its leader takes a 5v5 seat, else null (uid plays alone).
 function squadOf(uid,kind,format){
  const p=partyOf(uid);
  if(!p||p.members.length<2||kind!=='classic'||format!=='5v5')return null;
  if(p.leader!==uid)throw fail(409,'Your party leader picks the 5v5 table. Leave the party to play 5v5 on your own.');
  return [uid,...p.members.filter(x=>x!==uid)];
 }

 // FACEIT level limits. levels null = anyone may sit.
 function levelRange(min,max){
  const read=v=>v===undefined||v===null||v===''?null:Number(v);
  let lo=read(min),hi=read(max);
  if(lo===null&&hi===null)return null;
  lo??=1;hi??=10;
  if(!Number.isInteger(lo)||!Number.isInteger(hi)||lo<1||hi>10||lo>hi)throw fail(400,'FACEIT level must be from 1 to 10');
  return {min:lo,max:hi};
 }
 function checkLevel(levels,uid){
  if(!levels)return;
  if(!faceit)throw fail(409,'FACEIT is not set up on this site');
  const f=faceit.peek(uid),range=rangeText(levels);
  if(!f)throw fail(503,'Could not check your FACEIT level. Try again.');
  if(f.status!=='ok')throw fail(403,'This table needs FACEIT level '+range+'. No CS2 FACEIT profile is linked to your Steam account.');
  if(f.level<levels.min||f.level>levels.max)throw fail(403,'This table is for FACEIT level '+range+'. Yours is '+f.level+'.');
 }

 function check(kind,format,stake){
  if(!KINDS[kind])throw fail(400,'Unknown table type');
  if(!KINDS[kind].formats.includes(format))throw fail(400,'This format is not available for this table');
  if(!Number.isInteger(stake)||stake<STAKE_MIN||stake>STAKE_MAX)throw fail(400,`Entry must be between ${STAKE_MIN} and ${STAKE_MAX}`);
 }
 // The side a player (or party) sits on: the one asked for if it is free, else the emptier one.
 const sideFor=(t,free,team)=>free.includes(team)?team:free.sort((a,b)=>t.teams[a].length-t.teams[b].length)[0];
 function sit(t,uid,team){
  if(byUser.has(uid))throw fail(409,'You are already at another table');
  checkLevel(t.levels,uid);
  // bonus S$ can only pay for wheel (SpinCounter) entries
  const useBonus=t.kind==='spin';
  if((ledger.available?ledger.available(uid,useBonus):ledger.balance(uid))<t.stake)throw fail(409,'Not enough balance');
  const free=[0,1].filter(i=>t.teams[i].length<t.size);
  if(!free.length)throw fail(409,'The table is full');
  const side=sideFor(t,free,team);
  // who would be on each side: the promotion and limit rules look at linked accounts and the entry
  const blocked=canPlay(uid,{kind:t.kind,format:t.format,stake:t.stake,mates:humanSeats(t.teams[side]),opponents:humanSeats(t.teams[1-side])});if(blocked)throw fail(403,blocked);
  // money first: if it cannot be recorded, nobody is seated
  ledger.hold(uid,t.id,t.stake,{useBonus});
  t.teams[side].push({id:uid,ready:false});byUser.set(uid,t.id);
  touch(t);
 }
 // Why one party member cannot sit at t, in a few words, or null. cost: what this member pays (0 when the leader pays for them).
 function memberProblem(t,uid,mates,opponents,cost){
  if(byUser.has(uid))return 'already at another table';
  if(t.levels){
   const f=faceit.peek(uid),range=rangeText(t.levels);
   if(!f)return 'FACEIT level could not be checked, try again';
   if(f.status!=='ok')return 'no CS2 FACEIT profile linked, this table is for FACEIT level '+range;
   if(f.level<t.levels.min||f.level>t.levels.max)return 'FACEIT level '+f.level+', this table is for '+range;
  }
  if(cost&&ledger.balance(uid)<cost)return cost===t.stake?'not enough balance for the '+t.stake+' SD entry':'not enough balance to pay '+cost/t.stake+' entries ('+cost+' SD)';
  return canPlay(uid,{kind:t.kind,format:t.format,stake:t.stake,mates,opponents})||null;
 }
 // The account that paid for a seat: the player, or the party leader who paid for the whole party.
 const payerOf=(t,id)=>seats(t).find(s=>s.id===id)?.paidBy||id;
 // A party sits down together on one team, or nobody does. ids[0] is the leader, who is told why.
 // pay 'each': every member pays their own entry. pay 'leader': the leader pays every entry, and gets
 // back what those seats bring (refunds and winnings).
 function sitParty(t,ids,team,pay){
  const leaderPays=pay==='leader';
  const need=ids.length;
  const free=[0,1].filter(i=>t.size-t.teams[i].length>=need);
  if(!free.length)throw fail(409,'No team at this table has '+need+' free seats for your party');
  if(t.levels&&!faceit)throw fail(409,'FACEIT is not set up on this site');
  const side=sideFor(t,free,team);
  const opponents=humanSeats(t.teams[1-side]),already=humanSeats(t.teams[side]);
  const problems=[];let shortOnly=true;
  for(const id of ids){
   const cost=leaderPays?(id===ids[0]?t.stake*need:0):t.stake;
   const why=memberProblem(t,id,[...already,...ids.filter(x=>x!==id)],opponents,cost);
   if(why){problems.push((id===ids[0]?'You':name(id)||'A party member')+': '+why);if(id===ids[0]||!why.startsWith('not enough balance'))shortOnly=false;}
  }
  // only members short of money: the leader can still cover the whole party
  const cover=!leaderPays&&shortOnly&&ledger.balance(ids[0])>=t.stake*need?' You can pay for the whole party instead.':'';
  if(problems.length)throw fail(409,'Nobody sat down. '+problems.join('. ')+'.'+cover);
  // money first; if one hold cannot be recorded, the ones already made go back
  const held=[];
  try{
   if(leaderPays){ledger.hold(ids[0],t.id,t.stake*need,{useBonus:false});held.push(ids[0]);}
   else for(const id of ids){ledger.hold(id,t.id,t.stake,{useBonus:false});held.push(id);}
  }catch(e){for(const id of held)ledger.release(id,t.id);throw e;}
  for(const id of ids){t.teams[side].push({id,ready:false,...(leaderPays&&id!==ids[0]?{paidBy:ids[0]}:{})});byUser.set(id,t.id);}
  touch(t);
 }
 // Take seats away from an open table and give the entries back to whoever paid them.
 // A leader who paid for the party takes those seats along: nobody plays on a refunded entry.
 function removeSeats(t,ids){
  const out=new Set(ids),all=seats(t);
  for(const s of all)if(s.paidBy&&out.has(s.paidBy))out.add(s.id);
  t.teams=t.teams.map(x=>x.filter(s=>!out.has(s.id)));
  if(out.has(t.invited))t.invited=null;
  const payers=new Set();
  for(const s of all){
   if(!out.has(s.id))continue;
   if(byUser.get(s.id)===t.id)byUser.delete(s.id);
   if(isBotId(s.id))continue;
   if(s.paidBy)payers.add(s.paidBy);else ledger.release(s.id,t.id);
  }
  // a leader who stays: their hold shrinks to the seats they still pay for
  for(const p of payers){
   if(out.has(p))continue;
   const n=seats(t).filter(s=>(s.paidBy||s.id)===p).length;
   if(n)ledger.shrink(p,t.id,t.stake*n);else ledger.release(p,t.id);
  }
  return out;
 }
 // Last change of seats; a full table starts its ready check.
 function touch(t){t.touchedAt=now();t.fullAt=isFull(t)?(t.fullAt||now()):0;}
 function chooseMap(kind,format,name,custom){
  if(custom!==undefined&&custom!==null&&String(custom).trim()){
   if(!allowCustomMap)throw fail(400,'Custom workshop maps are disabled on this server');
   const id=workshopId(custom);if(!id)throw fail(400,'Could not read the workshop link. Paste a link or a map ID.');
   return {name:'Workshop '+id,map:id,custom:true};
  }
  const options=mapsFor(mapPool,kind,format);
  if(name){const m=options.find(x=>x.name===name);if(!m)throw fail(400,'This map is not available for this format');return {name:m.name,map:m.map};}
  return options[0]?{name:options[0].name,map:options[0].map}:null;
 }
 function create(uid,{kind,format,stake,map,customMap,minLevel,maxLevel,region,pay,challenge=false,invited=null}){
  stake=Number(stake);check(kind,format,stake);
  const blocked=canPlay(uid,{kind,format,stake,mates:[],opponents:[]});if(blocked)throw fail(403,blocked);
  const levels=levelRange(minLevel,maxLevel);
  if(region&&!regions.includes(region))throw fail(400,'There is no server in that region');
  // One region in the pool: every table is there, nothing to choose.
  const where=region||(regions.length===1?regions[0]:null);
  // SpinCounter and 1v1 always play on their format's default map: a map or workshop link sent in is ignored.
  const fixedMap=kind==='spin'||format==='1v1';
  const chosen=fixedMap?chooseMap(kind,format):chooseMap(kind,format,map,customMap);
  leaveFinished(uid);
  if(byUser.has(uid))throw fail(409,'You are already at another table');
  let openCount=0;for(const x of tables.values())if(x.phase==='open')openCount++;
  if(openCount>=maxOpen)throw fail(429,'Too many open tables');
  const size=groupSize(kind,format);
  const t={id:random(),no:++tableSeq,kind,format,size,bracket:isBracket(kind,format),stake,map:chosen,levels,region:where,creator:uid,createdAt:now(),teams:[[],[]],phase:'open',
   prize:null,commission:commissionRate(kind),private:challenge,invited,
   // the wheel as it was when the match opened, and the committed seed
   ...(kind==='spin'?(()=>{const seed=newSeed();return {wheel:wheel(),seed,seedHash:seedHash(seed),spin:null};})():{}),
   touchedAt:now(),fullAt:0,notice:null,
   matches:[],error:null,result:null,finishedAt:0};
  if(!slots.some(s=>fits(s,t)))throw fail(409,'No server '+(t.region?'in this region ':'')+'is big enough for '+FORMATS[format].label);
  const squad=squadOf(uid,kind,format);
  if(squad)sitParty(t,squad,0,pay);else sit(t,uid,0);
  tables.set(t.id,t);changed();warmUp(t);return t;
 }
 // Sitting down again closes the result of the last match.
 function leaveFinished(uid){if(['complete','error'].includes(tables.get(byUser.get(uid))?.phase))dismiss(uid);}
 function join(uid,tableId,team,pay){
  const t=tables.get(tableId);
  if(!t)throw fail(404,'That table no longer exists');
  if(t.phase!=='open')throw fail(409,'The match at this table has already started');
  if(t.invited&&uid!==t.invited&&byUser.get(uid)!==t.id)throw fail(403,'This challenge is for another player');
  leaveFinished(uid);
  const squad=squadOf(uid,t.kind,t.format);
  if(squad)sitParty(t,squad,team,pay);else sit(t,uid,team);
  // who declined before is not the new player's business
  if(t.private)t.notice=null;
  changed();warmUp(t);return t;
 }
 // A private 1v1. invited: only that player can join; null: whoever opens the link first.
 // revenge: against the player who knocked uid out of a cup; cup matches get a server before it.
 const DECLINE_MS=2*60e3, asked=(uid,friend)=>uid+' '+friend;
 function challenge(uid,{stake,invited=null,revenge=false}){
  if(invited){
   const at=tables.get(byUser.get(invited)),who=name(invited)||'This player';
   if(at&&!['complete','error'].includes(at.phase))throw fail(409,who+' is at another table');
   if(now()-(declined.get(asked(uid,invited))??-Infinity)<DECLINE_MS)throw fail(429,who+' declined a moment ago. Wait a little before you ask again.');
  }
  const t=create(uid,{kind:'classic',format:'1v1',stake,challenge:true,invited});
  if(revenge)t.revenge=true;
  if(invited)invites.set(invited,new Set([...invites.get(invited)||[]].filter(id=>tables.has(id)).concat(t.id)));
  return t;
 }
 function decline(uid,tableId){
  const t=tables.get(tableId);
  if(!t||t.phase!=='open'||t.invited!==uid||byUser.get(uid)===t.id)throw fail(404,'That challenge is over');
  t.invited=null;t.notice=(name(uid)||'Your friend')+' declined. You can send the link to someone else or leave.';
  if(declined.size>10000)declined.clear();
  declined.set(asked(t.creator,uid),now());changed();
 }
 // Open challenges waiting for uid.
 function challengesFor(uid){
  const ids=invites.get(uid);if(!ids)return [];
  for(const id of ids){const t=tables.get(id);if(t?.phase!=='open'||t.invited!==uid)ids.delete(id);}
  if(!ids.size)invites.delete(uid);
  return byUser.has(uid)&&!['complete','error'].includes(tables.get(byUser.get(uid))?.phase)?[]:[...ids].map(id=>tables.get(id));
 }
 // Quick play: take a seat at the fullest matching table, or open one. Decided
 // here, so two players cannot be sent after the same last seat.
 function play(uid,{kind,format,stake,region}){
  stake=Number(stake);check(kind,format,stake);
  leaveFinished(uid);
  if(byUser.has(uid))throw fail(409,'You are already at another table');
  const allowed=x=>{try{checkLevel(x.levels,uid);return true;}catch{return false;}};
  // a party needs one team with a seat for every member
  const need=squadOf(uid,kind,format)?.length||1,room=x=>x.teams.some(team=>x.size-team.length>=need);
  let best=null;
  for(const x of tables.values()){
   if(x.phase!=='open'||x.private||x.kind!==kind||x.format!==format||x.stake!==stake||!room(x)||(region&&x.region!==region))continue;
   if((!best||seats(x).length>seats(best).length)&&allowed(x))best=x;
  }
  return best?join(uid,best.id):create(uid,{kind,format,stake,region});
 }
 // A table goes away: whoever still sits at it is free again.
 function drop(t){for(const s of seats(t))if(byUser.get(s.id)===t.id)byUser.delete(s.id);tables.delete(t.id);}
 // Seats leave an open table: entries come back, everyone left must press Ready again,
 // and bots alone do not keep a table.
 function dropSeats(t,ids){
  removeSeats(t,ids);
  for(const s of seats(t))if(!s.bot)s.ready=false;
  touch(t);
  if(!seats(t).some(s=>!s.bot))drop(t);
  changed();
 }
 function leave(uid){
  const t=tables.get(byUser.get(uid));
  if(!t)throw fail(409,'You are not at a table');
  if(t.phase!=='open')throw fail(409,'The match has already started');
  if(t.private&&uid===t.creator){close(t,null);return;}
  if(t.private)t.notice=(name(uid)||'Your friend')+' left.';
  dropSeats(t,[uid]);
 }
 // Take players out of an open table (ready check, ban, operator); their entries come back.
 function unseat(t,ids,notice){
  if(t.phase!=='open'||!ids.length)return;
  // a challenge ends with the player who made it
  if(t.private&&ids.includes(t.creator))ids=seats(t).map(s=>s.id);
  t.notice=notice||null;
  dropSeats(t,ids);
 }
 // Close an open table and give everyone their entry back.
 function close(t,notice){unseat(t,seats(t).map(s=>s.id),notice);}
 function hostTable(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||t.phase!=='open')throw fail(409,'Join a table first');
  if(uid!==admin())throw fail(403,'Only the host can add or remove bots');
  return t;
 }
 function addBot(uid){
  const t=hostTable(uid);
  if(!botsAllowed(t))throw fail(409,bots==='bracket'?'Bots can only play Spin Counter 1v1 and 1v1 AWP brackets':'Bots are off on this site');
  const free=[0,1].filter(i=>t.teams[i].length<t.size);
  if(!free.length)throw fail(409,'The table is full');
  const used=new Set(seats(t).map(s=>s.id));
  let n=1;while(used.has(botId(n)))n++;
  t.teams[sideFor(t,free)].push({id:botId(n),ready:true,bot:true});
  touch(t);changed();startIfReady(t);
 }
 function removeBot(uid,botId){
  const t=hostTable(uid);
  if(!isBotId(botId)||!seats(t).some(s=>s.id===botId))throw fail(404,'No such bot at this table');
  t.teams=t.teams.map(x=>x.filter(s=>s.id!==botId));touch(t);changed();
 }
 function addMatch(t,label,teams){
  const m={id:random(),token:random(),label,teams,state:'queued',queuedAt:++queueSeq,slot:null,providerId:null,address:null,
   launchedAt:0,uncertain:false,winnerTeam:null,score:null,work:null};
  t.matches.push(m);return m;
 }
 function ready(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||t.phase!=='open')throw fail(409,'Join a table first');
  seats(t).find(s=>s.id===uid).ready=true;t.notice=null;changed();startIfReady(t);
 }
 function startIfReady(t){
  if(isFull(t)&&seats(t).every(s=>s.ready)){
   t.phase='waiting';
   if(t.kind==='spin'){t.spin={...spinWheel(t.wheel,t.seed,t.id),at:now()};t.prize=t.stake*t.spin.times;}
   else t.prize=pot(t)-rakeOf(t);
   const ids=t.teams.map(x=>x.map(s=>s.id));
   if(t.bracket){
    addMatch(t,'Semifinal A',[[ids[0][0]],[ids[0][1]]]);
    addMatch(t,'Semifinal B',[[ids[1][0]],[ids[1][1]]]);
    if(oneServerBracket){
     t.run={id:random(),token:random(),state:'queued',queuedAt:++queueSeq,slot:null,providerId:null,address:null,launchedAt:0,uncertain:false,work:null,
      players:[ids[0][0],ids[0][1],ids[1][0],ids[1][1]]};
     for(const m of t.matches)m.state='waiting';
    }
   }else addMatch(t,'Match',ids);
   schedule();
  }
 }
 // Players leave a finished table by going back to the list; the table goes away with its last viewer.
 function dismiss(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||!['complete','error'].includes(t.phase))throw fail(409,'The match has not finished yet');
  byUser.delete(uid);
  if(!seats(t).some(s=>byUser.get(s.id)===t.id))tables.delete(t.id);
 }
 // A refund after the wheel has spun, or once rounds are played, would let the creator undo a bad result.
 const mayCancel=(t,uid)=>ACTIVE.includes(t.phase)&&(uid===admin()||(uid===t.creator&&t.kind!=='spin'&&!t.matches.some(m=>m.begun)));
 function cancel(uid){
  const t=tables.get(byUser.get(uid));
  if(!t||!ACTIVE.includes(t.phase))throw fail(409,'There is no match to cancel');
  if(uid!==t.creator&&uid!==admin())throw fail(403,'Only the table creator can cancel the match');
  if(!mayCancel(t,uid))throw fail(409,t.kind==='spin'?'The wheel has already set the prize, so only the operator can cancel this match':'The match is being played, so only the operator can cancel it');
  abort(t,'Match canceled. Entries were refunded.');
 }

 // Every match (or one-server bracket run) waiting for a server, oldest first: [table, match].
 function queue(){
  const out=[];
  for(const t of everyRun())if(ACTIVE.includes(t.phase)){
   if(t.run?.state==='queued')out.push([t,t.run]);
   for(const m of t.matches)if(m.state==='queued')out.push([t,m]);
  }
  const cup=out.some(([t])=>t.cup),last=t=>Number(cup&&Boolean(t.revenge));
  return out.sort((a,b)=>last(a[0])-last(b[0])||a[1].queuedAt-b[1].queuedAt);
 }
 const queuedMatches=()=>queue().map(([,m])=>m);
 function schedule(){
  for(const [t,m] of queue()){
   // Smallest server that fits, so big ones stay free for 5v5; among equals, one already running.
   const slot=slots.filter(s=>!s.busy&&!s.blocked&&fits(s,t)).sort((a,b)=>(a.players===b.players?0:a.players-b.players)||Number(b.warm)-Number(a.warm)||a.n-b.n)[0];
   if(!slot)continue;
   launch(t,m,slot);
  }
 }
 // Start a match on a server; m is one match, or a one-server bracket run (t.run) that plays all three.
 function launch(t,m,slot){
  const run=m===t.run;
  slot.busy=m.id;m.slot=slot.n;m.state='starting';m.launchedAt=now();t.phase='playing';
  m.work=Promise.resolve().then(()=>provider.start({slot:slot.n,matchId:m.id,...(run?{players:m.players,bracket:true}:{teams:m.teams}),format:t.format,kind:t.kind,map:t.map?.map,webhookToken:m.token,...(t.cup?{firstTo:t.firstTo}:{})}))
   .then(out=>{
    if(m.state!=='starting')return;
    m.providerId=String(out.providerId);m.address=out.address??null;slot.warm=true;
    if(out.ready&&m.address)m.state='live';
   })
   .catch(e=>{if(e?.uncertain)m.uncertain=true;log.error(run?'[bracket] start failed:':'[match] start failed:',String(e?.message||e).slice(0,200));abort(t,startFailure(e));});
 }
 // Rounds won so far. Reports can arrive out of order, so an older one is skipped.
 const setLive=(m,now)=>{if(!m.liveScore||now[0]+now[1]>=m.liveScore[0]+m.liveScore[1])m.liveScore=now;};
 // Reports from the SpinBracket plugin: a match started or ended; the site keeps the bracket and pays out.
 function bracketEvent(t,ev){
  if(!t.run||t.phase!=='playing'||!ev)return;
  if(ev.type==='error'){abort(t,'The tournament stopped on the server. Entries were refunded.');return;}
  const m=t.matches[STAGE_INDEX[ev.match]];
  if(!m)return;
  if(ev.type==='wait'){m.joinBy=now()+ev.seconds*1000;return;}
  if(ev.type==='score'){if(m.state==='live')setLive(m,ev.score);return;}
  if(ev.type==='match_start'){m.state='live';m.launchedAt=now();m.joinBy=null;m.begun=true;t.on?.('start',t.matches.indexOf(m));return;}
  if(ev.type==='match_end'){
   m.state='live';
   const team=m.teams.findIndex(side=>side.includes(ev.winner));
   finishMatch(t,m,team,ev.score,ev.forfeit);
  }
  if(ev.type==='void')nobodyCame(t,m);
  if(t.phase==='complete')releaseRun(t);
 }
 function releaseRun(t){
  const r=t.run;if(!r||r.state==='done')return;
  const was=r.state;r.state='done';
  if(was==='starting'||was==='live')release(r);
 }
 function abort(t,why){
  if(!ACTIVE.includes(t.phase))return;
  t.phase='error';t.error=why;t.finishedAt=now();
  if(t.cup)cupRuns.delete(t.id);
  else ledger.settle(t.id,seats(t).filter(s=>!s.bot).map(s=>[s.paidBy||s.id,t.stake]));
  stopMatches(t);
  t.on?.('fail',null,{why});
 }
 function stopMatches(t){
  for(const m of t.matches){const was=m.state;m.state='done';if(!t.run&&(was==='starting'||was==='live')){m.failed=true;release(m);}}
  if(t.run){t.run.failed=true;releaseRun(t);}
 }
 function finishMatch(t,m,team,score,forfeit=false){
  if(!live(m)||t.phase!=='playing'||![0,1].includes(team))return false;
  m.state='done';m.winnerTeam=team;m.forfeit=forfeit;m.score=typeof score==='string'&&/^\d{1,3}\s*:\s*\d{1,3}$/.test(score)?score:null;
  release(m);
  // a forfeit after the start was still played
  t.on?.('end',t.matches.indexOf(m),{winner:m.teams[team][0],score:m.score,forfeit,played:!forfeit||Boolean(m.begun)});
  if(t.bracket&&m.label!=='Final')semisDone(t);
  else pay(t,m.teams[team],m.score);
  return true;
 }
 // Neither player joined. A refund would let friends skip a bad spin by staying away, so in a SpinCounter match the
 // other semifinal goes on for the whole prize, and with nobody left the prize is split.
 function nobodyCame(t,m){
  if(t.phase!=='playing'||m.state==='done')return;
  if(t.kind!=='spin'&&!t.cup){abort(t,'Nobody joined the server. Entries were refunded.');return;}
  m.state='done';m.nobody=true;release(m);
  t.on?.('nobody',t.matches.indexOf(m));
  if(m.label==='Final'||!t.bracket)pay(t,m.teams.flat(),null,true);
  else semisDone(t);
 }
 function semisDone(t){
  if(t.matches.every(x=>x.state==='done')){
   const through=t.matches.filter(x=>x.winnerTeam!==null).map(x=>x.teams[x.winnerTeam]);
   if(through.length===2){const f=addMatch(t,'Final',through);if(t.run)f.state='waiting';}
   else if(through.length===1)pay(t,through[0],null);
   else pay(t,seats(t).map(s=>s.id),null,true);
  }
  schedule();
 }
 // The last match is decided. split: nobody won, the prize goes back in equal parts.
 function pay(t,winners,score,split=false){
  if(t.cup){t.phase='complete';cupRuns.delete(t.id);return;}
  const each=Math.floor(t.prize/winners.length);
  // the winning team's captain leads the list (the lobby names a 5v5 team after them): the table's creator, else the first to sit
  // a seat the party leader paid for pays out to the leader
  ledger.settle(t.id,humans(winners).map(id=>[payerOf(t,id),each]));
  t.phase='complete';t.finishedAt=now();t.result={winners,each,score,split};
  try{onResult({tableId:t.id,private:t.private,kind:t.kind,format:t.format,times:t.spin?.times??null,pot:pot(t),stake:t.stake,prize:t.prize,each,winners:split?[]:captainFirst(t,humans(winners)),paid:humans(winners),players:humanSeats(seats(t)),score,finishedAt:t.finishedAt});}
  catch(e){log.error('[result] could not save:',String(e?.message||e).slice(0,200));}
 }
 // Free the slot. Keep the server running when tables still want it, so the next match starts at once.
 // The slot stays busy until a start call still in flight has settled, so two starts never overlap on one server.
 // A failed or canceled match always stops the server: it may still be running the old match, and the slot must be clean.
 function release(m){
  const slot=slots.find(s=>s.busy===m.id);if(!slot)return;
  Promise.resolve(m.work).catch(()=>{}).then(async()=>{
   if(slot.busy!==m.id)return;
   if(m.uncertain){slot.blocked=true;log.error('[match] slot',slot.n,'blocked: boot outcome unknown, check the DatHost panel');}
   else if(m.failed||!(prewarm&&demand(slot)))await stopSlot(slot);
   slot.busy=null;slot.idleSince=now();
   schedule();
  });
 }
 function stopSlot(slot){
  if(!provider.stop)return;
  return Promise.resolve().then(()=>provider.stop({slot:slot.n})).then(()=>{slot.warm=false;},e=>{slot.blocked=true;log.error('[match] stop failed on slot',slot.n+':',String(e?.message||e).slice(0,200));});
 }
 // Is there a table or a cup this server could still serve?
 const demand=slot=>cupsPlay()||everyRun().some(t=>fits(slot,t)&&(t.phase==='open'||t.run?.state==='queued'||t.matches.some(m=>m.state==='queued')));
 // Boot an idle server as soon as someone opens or joins a table: the ~2 minute CS2 boot then overlaps with players getting ready.
 // One warm server per need: nothing is booted if a free one that fits is already up or coming up.
 function warmUp(t){
  if(!prewarm||typeof provider.warm!=='function')return;
  const free=slots.filter(s=>!s.busy&&!s.blocked&&fits(s,t));
  if(free.some(s=>s.warm||s.warming))return;
  const slot=free.sort((a,b)=>(a.players===b.players?0:a.players-b.players)||a.n-b.n)[0];if(!slot)return;
  slot.warming=true;
  Promise.resolve().then(()=>provider.warm({slot:slot.n})).then(()=>{slot.warm=true;slot.idleSince=now();},e=>log.error('[match] warm-up failed on slot',slot.n+':',String(e?.message||e).slice(0,200))).finally(()=>{slot.warming=false;});
 }

 async function keep(t,m){
  if(!live(m)||!m.providerId||t.phase!=='playing'||typeof provider.poll!=='function')return;
  const d=await provider.poll({slot:m.slot,providerId:m.providerId});
  if(!live(m)||t.phase!=='playing')return;
  if(d.ready&&d.address){m.state='live';m.address=d.address;}
  if(d.status==='running'&&!m.begun){m.begun=true;t.on?.('start',t.matches.indexOf(m));}
  m.joinBy=d.joinBy??null;
  if(d.liveScore)setLive(m,d.liveScore);
  if(d.status==='review'){log.error('[match] needs review: server not ready in time or result did not match');abort(t,m.state==='live'?'The MatchZy result did not match the table. Entries were refunded.':'The server was not ready in time or MatchZy could not load the match. Entries were refunded.');return;}
  if(d.status==='canceled'){abort(t,'Match canceled without a winner. Entries were refunded.');return;}
  // after a no-show MatchZy still has the match loaded, so the server has to restart
  if(d.status==='noshow'){m.failed=true;nobodyCame(t,m);return;}
  if(d.status==='finished'&&[0,1].includes(d.winnerTeam)){m.failed=d.forfeit;finishMatch(t,m,d.winnerTeam,Array.isArray(d.scores)?d.scores.join(' : '):null,d.forfeit);}
 }
 async function keepRun(t){
  const r=t.run;
  if(!r||!live(r)||!r.providerId||t.phase!=='playing'||typeof provider.poll!=='function')return;
  const d=await provider.poll({slot:r.slot,providerId:r.providerId});
  if(t.run!==r||t.phase!=='playing')return;
  if(d.ready&&d.address){r.state='live';r.address=d.address;}
  if(d.status==='review'){log.error('[bracket] needs review: server not ready in time or the plugin reported an error');abort(t,'The server was not ready in time or the tournament plugin could not load. Entries were refunded.');}
 }
 async function tick(){
  const at=now();
  for(const t of everyRun()){
   if(t.matches.some(m=>live(m)&&at-m.launchedAt>timeoutMin*60e3))abort(t,'The match exceeded the time limit. Entries were refunded.');
   if(t.run&&live(t.run)&&at-t.run.launchedAt>timeoutMin*3*60e3)abort(t,'The tournament exceeded the time limit. Entries were refunded.');
   if(t.phase==='open'&&t.fullAt&&at-t.fullAt>readySeconds*1000){
    const late=seats(t).filter(s=>!s.ready).map(s=>s.id);
    unseat(t,late,(late.length===1?'1 player was':late.length+' players were')+' removed for not pressing Ready in time.');
    continue;
   }
   if(t.phase==='open'&&!t.fullAt&&at-t.touchedAt>openExpireMin*60e3){close(t,null);continue;}
   if(['complete','error'].includes(t.phase)&&at-t.finishedAt>30*60e3)drop(t);
  }
  // Simulation: a match with only bots in it is decided by itself after a few seconds.
  if(bots==='any')for(const t of tables.values())for(const m of t.matches)
   if(m.state==='live'&&m.teams.flat().every(isBotId)&&at-m.launchedAt>3000){const w=randomInt(2);finishMatch(t,m,w,w===0?'3 : 1':'1 : 3');}
  for(const slot of slots)if(slot.warm&&!slot.busy&&!demand(slot)&&at-slot.idleSince>idleStopMin*60e3){slot.idleSince=at;stopSlot(slot);}
  const jobs=[];for(const t of everyRun()){if(t.run){jobs.push(keepRun(t));continue;}for(const m of t.matches)jobs.push(keep(t,m));}
  for(const r of await Promise.allSettled(jobs))if(r.status==='rejected')log.error('[match] poll failed:',String(r.reason?.message||r.reason).slice(0,200));
 }
 async function event(providerId,bracketEv){
  for(const t of everyRun()){
   if(t.run&&t.run.providerId===String(providerId)){if(bracketEv)bracketEvent(t,bracketEv);else await keepRun(t);return;}
   for(const m of t.matches)if(m.providerId===String(providerId)){await keep(t,m);return;}
  }
 }
 // Simulation only: the viewer's own running match is won by side `team` (0 = first listed side).
 function mockResult(uid,team){
  const on=x=>x.state==='live'&&x.teams.flat().includes(uid);
  const t=[...cupRuns.values()].find(x=>x.matches.some(on))||tables.get(byUser.get(uid));
  const m=t?.matches.find(on);
  if(!m||!finishMatch(t,m,team,t.cup?(team===0?t.firstTo+' : 0':'0 : '+t.firstTo):team===0?'3 : 1':'1 : 3'))throw fail(409,'That result cannot be counted');
 }

 const readyLeft=t=>t.phase==='open'&&t.fullAt?Math.max(0,Math.ceil((t.fullAt+readySeconds*1000-now())/1000)):null;
 const tagOf=id=>{try{return tag(id)||null;}catch{return null;}};
 const levelOf=id=>{if(isBotId(id))return null;const f=faceit?.peek(id);return f?.status==='ok'?f.level:null;};
 // keyed: the viewer sits at the same table and may open the player's profile
 const seatView=(s,viewer,keyed)=>({...(keyed?{key:playerKey(s.id)}:{}),...(s.bot?{bot:s.id}:{}),level:levelOf(s.id),tag:isBotId(s.id)?null:tagOf(s.id),label:name(s.id)||'Player',avatar:profiles.get(s.id)?.avatar||null,ready:s.ready,me:s.id===viewer});
 function summary(t,viewer){
  const taken=seats(t).length;
  return {id:t.id,no:t.no,kind:t.kind,format:t.format,bracket:t.bracket,label:(t.kind==='spin'?'Spin Counter ':'')+FORMATS[t.format].label,size:t.size,stake:t.stake,pot:pot(t),commission:t.commission||0,map:t.map?.name||null,levels:t.levels,region:t.region,
   top:t.wheel?wheelMath(t.wheel).top:null,phase:t.phase,taken,total:t.size*2,mine:byUser.get(viewer)===t.id,
   ...(t.private?{private:true,from:{name:name(t.creator)||'Player',avatar:profiles.get(t.creator)?.avatar||null,level:levelOf(t.creator)},
    invited:viewer===t.creator&&t.invited?name(t.invited)||'Player':null,reserved:Boolean(viewer&&t.invited&&viewer!==t.invited&&viewer!==t.creator)}:{}),
   teams:viewer?t.teams.map(x=>x.map(s=>seatView(s,viewer,byUser.get(viewer)===t.id))):null};
 }
 function matchView(t,m,viewer,queue){
  const mine=m.teams.flat().includes(viewer);
  return {label:m.label,state:m.state,mine,
   teams:m.teams.map(side=>side.map(id=>({key:playerKey(id),label:name(id)||'Player',me:id===viewer}))),
   winnerTeam:m.winnerTeam,score:m.score,live:m.state==='live'&&m.liveScore?m.liveScore:null,
   // the match is being played, so nobody has to join any more
   on:m.state==='live'&&Boolean(t.run||m.begun||m.liveScore),forfeit:Boolean(m.forfeit),nobody:Boolean(m.nobody),
   joinLeft:m.state!=='done'&&m.joinBy?Math.max(0,Math.ceil((m.joinBy-now())/1000)):null,
   queuePos:m.state==='queued'?queue.indexOf(m)+1:null,
   address:mine&&m.state==='live'?(t.run?t.run.address:m.address):null};
 }
 // Every open table counts in the totals; only the ones closest to starting are sent.
 function openList(){
  const started=performance.now(),age=listCache?started-listCache.at:0;
  if(listCache&&age<1000&&!(listDirty&&age>=(listCache.cost<2?0:listCache.cost*20)))return listCache;
  listDirty=false;
  const open=[...tables.values()].filter(x=>x.phase==='open'&&!x.private).sort((a,b)=>b.createdAt-a.createdAt);
  const free=x=>x.size*2-seats(x).length||99;
  const shown=new Set(),perFormat=new Map(),quick={};let waiting=0;
  for(const x of [...open].sort((a,b)=>free(a)-free(b))){
   waiting+=seats(x).length;
   const key=x.kind+'|'+x.format,count=perFormat.get(key)||0;
   if(count<LIST_PER_FORMAT){shown.add(x);perFormat.set(key,count+1);}
   if(!x.levels&&!isFull(x)&&QUICK_STAKES.has(x.stake))quick[key+'|'+x.stake]??={taken:seats(x).length,total:x.size*2,map:x.map?.name||null};
  }
  return listCache={at:started,cost:performance.now()-started,shown:open.filter(x=>shown.has(x)),anon:null,member:null,stats:{tables:open.length,waiting,quick}};
 }
 function view(viewer){
  const mine=tables.get(byUser.get(viewer));
  // Queue positions only matter to a viewer whose match is waiting or running.
  const queue=mine&&ACTIVE.includes(mine.phase)?queuedMatches():[];
  let table=null;
  if(mine){
   const matches=mine.matches.map(m=>matchView(mine,m,viewer,queue));
   const current=matches.find(m=>m.mine&&m.state!=='done')||null;
   table={...summary(mine,viewer),creator:mine.creator===viewer,prize:mine.prize,error:mine.error,notice:mine.notice,
    readyLeft:readyLeft(mine),
    wheel:wheelView(mine),
    canCancel:mayCancel(mine,viewer),
    canAddBot:mine.phase==='open'&&admin()===viewer&&botsAllowed(mine)&&!isFull(mine),
    canRemoveBot:mine.phase==='open'&&admin()===viewer,
    matches,current,
    server:mine.run?{state:mine.run.state,queuePos:mine.run.state==='queued'?queue.indexOf(mine.run)+1:null,address:mine.run.state==='live'&&mine.teams.flat().some(s=>s.id===viewer)?mine.run.address:null}:null,
    out:mine.bracket&&mine.matches.some(m=>m.teams.flat().includes(viewer)&&(m.nobody||(m.state==='done'&&m.winnerTeam!==null&&!m.teams[m.winnerTeam].includes(viewer)))),
    result:mine.result?{won:!mine.result.split&&mine.result.winners.includes(viewer),paid:mine.result.winners.includes(viewer),each:mine.result.each,score:mine.result.score,split:mine.result.split,
     winners:mine.result.winners.map(id=>name(id)||'Player')}:null};
  }
  const cache=openList(),audience=viewer?'member':'anon';
  // ' ' stands for "some signed-in player who sits nowhere".
  let list=cache[audience]??=cache.shown.map(x=>summary(x,viewer?' ':null));
  if(mine?.phase==='open')list=list.map(x=>x.id===mine.id?summary(mine,viewer):x);
  return {
   tables:list,
   lobby:cache.stats,
   challenges:viewer?challengesFor(viewer).map(t=>summary(t,viewer)):[],
   table,
   party:viewer?partyView(viewer):null,
   regions,
   servers:{total:slots.length,busy:slots.filter(s=>s.busy).length,warm:slots.filter(s=>s.warm&&!s.busy).length},
  };
 }
 // The viewer's party: its code, who is in it and who leads. key names a member for the leader's Remove.
 function partyView(viewer){
  const p=partyOf(viewer);if(!p)return null;
  // the leader is told the largest entry every member can pay on their own (not anyone's balance by name)
  const eachUpTo=p.leader===viewer?Math.min(...p.members.map(id=>ledger.balance(id))):null;
  return {code:p.code,leader:p.leader===viewer,max:PARTY_MAX,leaderName:name(p.leader)||'Player',eachUpTo,
   members:p.members.map(id=>({key:p.keys.get(id),label:name(id)||'Player',avatar:profiles.get(id)?.avatar||null,level:levelOf(id),leader:id===p.leader,me:id===viewer,atTable:byUser.has(id)}))};
 }
 // A party invite link: who is in it, before joining.
 function partyPeek(code){
  const p=partyByCode(code);if(!p)return null;
  return {code:p.code,leaderName:name(p.leader)||'Player',size:p.members.length,max:PARTY_MAX,
   members:p.members.map(id=>({label:name(id)||'Player',avatar:profiles.get(id)?.avatar||null,level:levelOf(id),leader:id===p.leader}))};
 }
 // The wheel a player sees: its segments, the committed hash, and after the spin the result and the seed.
 function wheelView(t){
  if(!t.wheel)return null;
  return {segments:t.wheel.segments.map(x=>({times:x.times,chance:x.weight/100})),seedHash:t.seedHash,
   result:t.spin?{index:t.spin.index,times:t.spin.times,at:t.spin.at,seed:t.seed}:null};
 }
 // Operator view: every table, its players and where its matches are.
 function adminView(){
  const queue=queuedMatches();
  return {tables:[...tables.values()].sort((a,b)=>b.createdAt-a.createdAt).map(t=>({id:t.id,no:t.no,kind:t.kind,format:t.format,label:(t.kind==='spin'?'SpinCounter ':'')+FORMATS[t.format].label+(t.private?' challenge':''),stake:t.stake,pot:pot(t),commission:t.commission||0,prize:t.prize,
    times:t.spin?.times??null,phase:t.phase,map:t.map?.name||null,levels:t.levels,region:t.region,createdAt:t.createdAt,finishedAt:t.finishedAt,error:t.error,
    readyLeft:readyLeft(t),
    players:seats(t).map(s=>({id:s.bot?null:s.id,label:name(s.id)||'Player',level:levelOf(s.id),ready:s.ready,bot:Boolean(s.bot)})),
    matches:(t.run?[{label:'Server',state:t.run.state,slot:t.run.slot,queuePos:t.run.state==='queued'?queue.indexOf(t.run)+1:null,address:t.run.address}]:[])
     .concat(t.matches.map(m=>({label:m.label,state:m.state,slot:m.slot,score:m.score,queuePos:m.state==='queued'?queue.indexOf(m)+1:null,address:m.address})))})),
   queue:queue.length,
   slots:slots.map(x=>({n:x.n,region:x.region,busy:Boolean(x.busy),warm:x.warm,blocked:x.blocked}))};
 }
 // Operator: stop any table. Open ones close; running ones are canceled. Entries come back either way.
 function adminCancel(tableId){
  const t=tables.get(tableId);if(!t)throw fail(404,'That table no longer exists');
  if(t.phase==='open')close(t,'The operator closed this match.');
  else if(ACTIVE.includes(t.phase))abort(t,'The operator canceled this match. Entries were refunded.');
  else throw fail(409,'This match has already finished');
 }
 // A banned player leaves the open table they sit at.
 function eject(uid,notice){const t=tables.get(byUser.get(uid));if(t?.phase==='open')unseat(t,[uid],notice);}
 // Operator: free a blocked server slot after checking it by hand.
 function unblock(n){const slot=slots.find(x=>x.n===Number(n));if(!slot)throw fail(404,'No such server');slot.blocked=false;schedule();}
 // One open table for a shared link: what the lobby list shows, for this viewer.
 function peek(tableId,viewer){const t=tables.get(tableId);return t&&t.phase==='open'?summary(t,viewer||null):null;}
 const partyMembers=uid=>partyOf(uid)?.members.slice()||[];
 // ---- cups ----
 // Servers a cup in this region could use: for single matches, and for groups of four (two semifinals and a final in one run).
 const cupServers=region=>{const at=slots.filter(s=>!s.blocked&&(!region||s.region===region));return {all:at.filter(s=>s.players>=2).length,groups:oneServerBracket?at.filter(s=>s.players>=4).length:0};};
 // pairs: one pair of players for a single match, two for a group of four. map: {name,map}.
 function cupStart({id,pairs,map,region=null,firstTo,on}){
  const group=pairs.length===2;
  const t={id,cup:true,revenge:false,kind:'cup',format:'1v1',size:1,bracket:group,region,map,firstTo,on,teams:[[],[]],phase:'waiting',matches:[]};
  if(group){
   addMatch(t,'Semifinal A',pairs[0].map(x=>[x]));addMatch(t,'Semifinal B',pairs[1].map(x=>[x]));
   for(const m of t.matches)m.state='waiting';
   t.run={id:random(),token:random(),state:'queued',queuedAt:++queueSeq,slot:null,providerId:null,address:null,launchedAt:0,uncertain:false,work:null,players:pairs.flat()};
  }else addMatch(t,'Match',pairs[0].map(x=>[x]));
  cupRuns.set(id,t);schedule();
 }
 // The cup no longer needs this run: the server stops and nothing is reported back.
 function cupStop(id){const t=cupRuns.get(id);if(!t)return;cupRuns.delete(id);t.on=null;t.phase='error';stopMatches(t);schedule();}
 // Where a run is, match by match, for the cup page.
 function cupRun(id){
  const t=cupRuns.get(id);if(!t)return null;
  const at=t.run||t.matches[0],wait=at.state==='queued'?queuedMatches().indexOf(at)+1:null;
  return {slot:at.slot,queuePos:wait,address:at.state==='live'?at.address:null,state:at.state,
   matches:t.matches.map(m=>({state:m.state,on:Boolean(m.begun||m.liveScore),live:m.state==='live'&&m.liveScore?m.liveScore:null,joinLeft:m.state!=='done'&&m.joinBy?Math.max(0,Math.ceil((m.joinBy-now())/1000)):null}))};
 }
 // Boot a server a few minutes before the cup starts.
 const cupWarm=region=>warmUp({cup:true,bracket:cupServers(region).groups>0,size:1,region});
 return {cupServers,cupStart,cupStop,cupRun,cupWarm,regions,partyCreate,partyJoin,partyLeave,partyKick,partyPeek,partyMembers,adminView,adminCancel,eject,unblock,peek,addBot,removeBot,create,challenge,decline,join,play,leave,ready,dismiss,cancel,tick,event,mockResult,view,tableOf:uid=>byUser.get(uid)??null,
  playing:uid=>{const t=tables.get(byUser.get(uid));return Boolean(t&&!['complete','error'].includes(t.phase));}};
}
