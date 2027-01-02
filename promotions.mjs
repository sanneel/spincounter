// Promotions: the creator code (a little extra on the first deposit; the codes are in partners.mjs), the
// daily bonus (every 24 hours the player picks one of three packs; the pick is only for show: the server
// draws the prize, and the two other packs show other draws from the same odds; the prize, in cents, goes
// straight to bonus S$) and the referral program. Their prizes are bonus S$ with wagering.
// Weekly missions and ranks give free cases instead: progress.mjs. Their settings are here with the others.
//
// Money rules:
// - Bonus S$ sit apart from cash (store.mjs: bonus). They pay only for wheel
//   (SpinCounter) entries, because only the wheel earns the house anything:
//   1v1 and 5v5 pay the whole pot to the winners. Bonus money allowed in 1v1 could be
//   passed to a second account by losing on purpose.
// - A grant is booked as a cost to the house ('#house' line, kind 'promo') the
//   moment it is given. Bonus S$ that expire or are voided come back to the house ('promo_void').
// - Wagering: every finished wheel entry (cash or bonus) counts toward the offer.
//   When it is done the bonus S$ become cash, up to cashCap × the bonus.
// - Referrals: the referrer earns a share of what the house expects to keep from the
//   friend's wheel entries (entry × house edge), for a set number of days. Earnings wait
//   for the host to pay them from the back office (with an authenticator code).
//
// Linked accounts: a salted hash of the sign-in IP, the withdrawal address and the KYC
// document. Two accounts that share one are "linked": no referral rewards between them,
// one creator-code bonus between them, never on opposite sides of a 1v1 or 5v5, and
// never at one wheel table when either has bonus S$.
import {createHash,randomInt} from 'node:crypto';

const DAY=24*3600e3;
const fail=(code,message)=>Object.assign(new Error(message),{code});

export const DEFAULT_PROMO=Object.freeze({
 // three missions a week for a free case. spend: dollars of entries to play; smaller entries than minEntry do not count
 missions:Object.freeze({on:true,spend:50,minEntry:2}),
 // share: how much of what the house earns from a player comes back to them as free cases, in percent
 ranks:Object.freeze({on:true,share:20}),
 referral:Object.freeze({on:false,share:20,days:90,friendBonus:5,monthlyCap:50}),
 // a player's first deposit with a creator's code. wager 20 × 5% = the deposit played once
 creator:Object.freeze({on:true,percent:5,cap:50,wager:20,days:30,cashCap:50}),
 // a pack every 24 hours; one pack a day between linked accounts. Prizes are in cents
 // (5 = $0.05) and go straight to bonus S$.
 // depositedOnly: only accounts that made a deposit, so new accounts can't farm free bonus
 daily:Object.freeze({on:true,depositedOnly:true,wager:3,days:7,cashCap:5,prizes:'1:600,2:250,5:120,10:25,50:5'}),
});
// "1:40,2:25" → [{amount:1,weight:40},{amount:2,weight:25}]
export function parsePrizes(text){
 const parts=String(text||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(parts.length<2||parts.length>12)throw fail(400,'The daily bonus needs 2 to 12 prizes, written as amount:weight, e.g. 1:40,5:10');
 return parts.map(p=>{const m=p.match(/^(\d+)\s*:\s*(\d+)$/);if(!m)throw fail(400,'Write each prize as amount:weight, e.g. 5:10');
  return {amount:int(m[1],1,1000,'Prize'),weight:int(m[2],1,1000,'Prize weight')};});
}

// A random prize by weight: [{amount,weight}] -> one entry's index.
function draw(prizes){
 let r=randomInt(prizes.reduce((a,p)=>a+p.weight,0)),i=0;
 while(r>=prizes[i].weight){r-=prizes[i].weight;i++;}
 return i;
}
const chances=prizes=>{const total=prizes.reduce((a,p)=>a+p.weight,0);return prizes.map(p=>({amount:p.amount,chance:p.weight/total}));};

function int(v,lo,hi,name){const n=Number(v);if(!Number.isInteger(n)||n<lo||n>hi)throw fail(400,`${name} must be a whole number from ${lo} to ${hi}`);return n;}
export function parsePromo(raw){
 const m=raw?.missions??{},k=raw?.ranks??{},c=raw?.creator??{},r=raw?.referral??{},dy=raw?.daily??{},d=DEFAULT_PROMO;
 return {
  missions:{on:Boolean(m.on??d.missions.on),spend:int(m.spend??d.missions.spend,10,10000,'Missions: entries to play'),minEntry:int(m.minEntry??d.missions.minEntry,1,1000,'Missions: smallest entry')},
  ranks:{on:Boolean(k.on??d.ranks.on),share:int(k.share??d.ranks.share,1,50,'Ranks: share given back')},
  creator:{on:Boolean(c.on??d.creator.on),percent:int(c.percent??d.creator.percent,1,100,'Code bonus percent'),cap:int(c.cap??d.creator.cap,1,10000,'Code bonus cap'),
   wager:int(c.wager??d.creator.wager,1,50,'Code bonus: wagering'),days:int(c.days??d.creator.days,1,90,'Code bonus: days'),cashCap:int(c.cashCap??d.creator.cashCap,1,100,'Code bonus: cash-out cap')},
  referral:{on:Boolean(r.on??d.referral.on),share:int(r.share??d.referral.share,0,50,'Referral share'),days:int(r.days??d.referral.days,1,365,'Referral days'),
   friendBonus:int(r.friendBonus??d.referral.friendBonus,0,100,'Friend bonus'),monthlyCap:int(r.monthlyCap??d.referral.monthlyCap,1,1000,'Monthly referral cap')},
  daily:(()=>{const dd=d.daily,prizes=String(dy.prizes??dd.prizes).replace(/\s+/g,'');parsePrizes(prizes);
   return {on:Boolean(dy.on??dd.on),depositedOnly:Boolean(dy.depositedOnly??dd.depositedOnly),wager:int(dy.wager??dd.wager,1,50,'Daily bonus: wagering'),
    days:int(dy.days??dd.days,1,90,'Daily bonus: days'),cashCap:int(dy.cashCap??dd.cashCap,1,100,'Daily bonus: cash-out cap'),prizes};})(),
 };
}
// Settings from before missions whose wheel prizes were dollars (no cap in them) belong to a set of offers that was replaced as a whole.
export const savedPromo=raw=>parsePromo(raw&&!raw.missions&&raw.depositWheel?.cap===undefined?{}:raw);
const CODE_CHARS='ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// creator(user) → {partner,code}: the partner whose code this player used, or null.
export function makePromotions({store,salt,config=()=>DEFAULT_PROMO,now=()=>Date.now(),creator=()=>null}){
 if(!salt||String(salt).length<16)throw new Error('promotions need a salt of at least 16 characters');
 const {db,tx,credit,bonusCredit,bonusOf,journal}=store.money;
 db.exec(`
  CREATE TABLE IF NOT EXISTS links(user TEXT NOT NULL,kind TEXT NOT NULL,hash TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(user,kind,hash));
  CREATE INDEX IF NOT EXISTS links_hash ON links(kind,hash);
  -- One running bonus per player; a new grant while one runs is added to it.
  CREATE TABLE IF NOT EXISTS offers(id INTEGER PRIMARY KEY,user TEXT NOT NULL,kinds TEXT NOT NULL,granted NUMERIC NOT NULL,wager_total NUMERIC NOT NULL,wager_left NUMERIC NOT NULL,cash_cap NUMERIC NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,note TEXT,at INTEGER NOT NULL,done_at INTEGER);
  CREATE INDEX IF NOT EXISTS offers_user ON offers(user,status);
  -- who already had the creator-code bonus (it is given once per person, linked accounts included)
  CREATE TABLE IF NOT EXISTS first_bonus(user TEXT PRIMARY KEY,at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ref_codes(user TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE);
  CREATE TABLE IF NOT EXISTS referrals(friend TEXT PRIMARY KEY,referrer TEXT NOT NULL,status TEXT NOT NULL,friend_bonus INTEGER NOT NULL DEFAULT 0,at INTEGER NOT NULL,note TEXT);
  CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer,at);
  -- referral earnings in thousandths of an S$, so small shares add up exactly
  CREATE TABLE IF NOT EXISTS ref_earnings(id INTEGER PRIMARY KEY,referrer TEXT NOT NULL,friend TEXT NOT NULL,milli INTEGER NOT NULL,ref TEXT,at INTEGER NOT NULL,paid_at INTEGER);
  CREATE INDEX IF NOT EXISTS ref_earnings_open ON ref_earnings(referrer,paid_at);
  -- daily packs: what each pick paid (cents); granted is unused (kept for older rows)
  CREATE TABLE IF NOT EXISTS daily_drops(id INTEGER PRIMARY KEY,user TEXT NOT NULL,at INTEGER NOT NULL,cents INTEGER NOT NULL,granted INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS daily_drops_user ON daily_drops(user,at);
  -- the expiry sweep and the back office's newest-first lists
  CREATE INDEX IF NOT EXISTS offers_expiry ON offers(status,expires);
  CREATE INDEX IF NOT EXISTS daily_drops_at ON daily_drops(at);`);
 // what the two other packs showed (cents, comma separated), added after the table first shipped
 if(!db.columns('daily_drops').has('others'))db.exec('ALTER TABLE daily_drops ADD COLUMN others TEXT');
 // bonus S$ the player already had, with its wagering done, when the offer began: the offer's cap and end do not touch it
 if(!db.columns('offers').has('carried'))db.exec('ALTER TABLE offers ADD COLUMN carried NUMERIC NOT NULL DEFAULT 0');
 const q={
  addPack:db.prepare('INSERT INTO daily_drops(user,at,cents,granted,others) VALUES(?,?,?,?,?)'),
  lastPack:db.prepare('SELECT at,cents FROM daily_drops WHERE user=? ORDER BY at DESC LIMIT 1'),
  packsRecent:db.prepare('SELECT d.*,p.name FROM daily_drops d LEFT JOIN profiles p ON p.user=d.user ORDER BY d.at DESC LIMIT ?'),
  link:db.prepare('INSERT INTO links(user,kind,hash,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING'),
  linked:db.prepare('SELECT 1 FROM links a JOIN links b ON a.kind=b.kind AND a.hash=b.hash WHERE a.user=? AND b.user=? LIMIT 1'),
  linkedTo:db.prepare('SELECT DISTINCT b.user,b.kind FROM links a JOIN links b ON a.kind=b.kind AND a.hash=b.hash AND b.user<>a.user WHERE a.user=? LIMIT 50'),
  deposits:db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE user=? AND kind='deposit'"),
  offer:db.prepare("SELECT * FROM offers WHERE user=? AND status='active'"),
  addOffer:db.prepare("INSERT INTO offers(user,kinds,granted,wager_total,wager_left,cash_cap,expires,status,at,carried) VALUES(?,?,?,?,?,?,?,'active',?,?)"),
  growOffer:db.prepare('UPDATE offers SET kinds=?,granted=ROUND(granted+?,2),wager_total=ROUND(wager_total+?,2),wager_left=ROUND(wager_left+?,2),cash_cap=ROUND(cash_cap+?,2),expires=GREATEST(expires,?) WHERE id=?'),
  wager:db.prepare('UPDATE offers SET wager_left=GREATEST(0,ROUND(wager_left-?,2)) WHERE id=?'),
  closeOffer:db.prepare('UPDATE offers SET status=?,note=?,done_at=? WHERE id=?'),
  expired:db.prepare("SELECT * FROM offers WHERE status='active' AND expires<?"),
  offersRecent:db.prepare("SELECT o.*,p.name FROM offers o LEFT JOIN profiles p ON p.user=o.user ORDER BY (o.status='active') DESC,o.at DESC LIMIT ?"),
  hadFirst:db.prepare('SELECT 1 FROM first_bonus WHERE user=?'),
  markFirst:db.prepare('INSERT INTO first_bonus(user,at) VALUES(?,?) ON CONFLICT DO NOTHING'),
  code:db.prepare('SELECT code FROM ref_codes WHERE user=?'),
  byCode:db.prepare('SELECT user FROM ref_codes WHERE code=?'),
  addCode:db.prepare('INSERT INTO ref_codes(user,code) VALUES(?,?) ON CONFLICT DO NOTHING'),
  referral:db.prepare('SELECT * FROM referrals WHERE friend=?'),
  addReferral:db.prepare('INSERT INTO referrals(friend,referrer,status,at,note) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING'),
  setReferral:db.prepare('UPDATE referrals SET status=?,note=? WHERE friend=?'),
  friendBonusGiven:db.prepare('UPDATE referrals SET friend_bonus=1 WHERE friend=?'),
  recentRefs:db.prepare('SELECT COUNT(*) AS n FROM referrals WHERE referrer=? AND at>=?'),
  friends:db.prepare('SELECT r.friend,r.status,r.at,p.name FROM referrals r LEFT JOIN profiles p ON p.user=r.friend WHERE r.referrer=? ORDER BY r.at DESC LIMIT 100'),
  earn:db.prepare('INSERT INTO ref_earnings(referrer,friend,milli,ref,at) VALUES(?,?,?,?,?)'),
  open:db.prepare('SELECT COALESCE(SUM(milli),0) AS n FROM ref_earnings WHERE referrer=? AND paid_at IS NULL'),
  paidSum:db.prepare('SELECT COALESCE(SUM(milli),0) AS n FROM ref_earnings WHERE referrer=? AND paid_at IS NOT NULL'),
  openAll:db.prepare('SELECT referrer,SUM(milli) AS milli FROM ref_earnings WHERE paid_at IS NULL GROUP BY referrer HAVING SUM(milli)>0'),
  markPaid:db.prepare('UPDATE ref_earnings SET paid_at=? WHERE referrer=? AND paid_at IS NULL'),
  refsAdmin:db.prepare(`SELECT r.*,pf.name AS friendName,pr.name AS referrerName,
    (SELECT COALESCE(SUM(milli),0) FROM ref_earnings e WHERE e.friend=r.friend AND e.paid_at IS NULL) AS openMilli
   FROM referrals r LEFT JOIN profiles pf ON pf.user=r.friend LEFT JOIN profiles pr ON pr.user=r.referrer ORDER BY r.at DESC LIMIT ?`),
 };
 const hash=(kind,value)=>createHash('sha256').update(salt+'|'+kind+'|'+String(value).trim().toLowerCase()).digest('hex');
 const linked=(a,b)=>a!==b&&Boolean(q.linked.get(a,b));
 const isBot=id=>!/^\d{17}$/.test(String(id));

 const since=ms=>now()-ms;

 // ---- linked accounts ----
 function note(user,kind,value){if(!value||isBot(user))return;q.link.run(user,kind,hash(kind,value),now());}

 // ---- may this player sit down? (the lobby asks before every seat) ----
 function canPlay(user,ctx={}){
  const opp=(ctx.opponents||[]).filter(x=>!isBot(x)),mates=(ctx.mates||[]).filter(x=>!isBot(x));
  if(ctx.kind==='spin'){
   const all=[...mates,...opp],bonusAtTable=bonusOf(user)>0||all.some(x=>bonusOf(x)>0);
   if(bonusAtTable&&all.some(x=>linked(user,x)))return 'An account linked to yours is at this table. Choose another match.';
  }
  else if(opp.some(x=>linked(user,x)))return 'An account linked to yours is on the other side. Join their team or another match.';
  return null;
 }

 // ---- bonus offers ----
 function activeOffer(user){
  const o=q.offer.get(user);
  if(o&&o.expires<now()){expireOne(o);return null;}
  return o||null;
 }
 // Adds bonus S$ with wagering. Inside a tx.
 // amount can hold cents (a daily pack); the offer's totals are kept to the cent.
 function grant(user,kind,amount,{wager:wx,days,cashCap:cx}){
  const r2=x=>Math.round(x*100)/100;amount=r2(amount);
  if(amount<=0)return null;
  const wager=r2(amount*wx)/amount,cashCap=r2(amount*cx)/amount;
  const o=q.offer.get(user),expires=now()+days*DAY;
  if(o){q.growOffer.run([...new Set([...o.kinds.split(','),kind])].join(','),amount,amount*wager,amount*wager,amount*cashCap,expires,o.id);}
  else q.addOffer.run(user,kind,amount,amount*wager,amount*wager,amount*cashCap,expires,now(),bonusOf(user));
  const id=q.offer.get(user).id;
  bonusCredit(user,amount,'bonus_grant','offer:'+id);
  journal('#house',-amount,'promo','offer:'+id);
  return id;
 }
 // Ends an offer: what is left of its bonus S$ goes back to the house (voided by the host: all of it).
 function closeOffer(o,status,why){
  const left=Math.max(0,Math.round((bonusOf(o.user)-(status==='void'?0:o.carried))*100)/100);
  if(left){bonusCredit(o.user,-left,'bonus_'+status,'offer:'+o.id);journal('#house',left,'promo_void','offer:'+o.id);}
  q.closeOffer.run(status,why,now(),o.id);
  return left;
 }
 function expireOne(o){tx(()=>{const cur=q.offer.get(o.user);if(cur?.id===o.id)closeOffer(o,'expired','not wagered in time');});store.log('auto','bonus-expired',o.user,'offer '+o.id);}
 function expire(){for(const o of q.expired.all(now()))expireOne(o);}
 function voidOffer(user,why,actor){
  const o=q.offer.get(user);if(!o)return 0;
  const left=tx(()=>closeOffer(o,'void',String(why||'').slice(0,200)||null));
  store.log(actor,'bonus-void',user,'offer '+o.id+(why?' · '+why:'')+' · S$'+left+' removed');
  return left;
 }
 // Wagering done: bonus S$ become cash, up to the cap; the rest goes back to the house.
 // Cash is whole dollars: cents under $1 stay as bonus S$ for later wheel entries.
 function complete(o){
  const left=bonusOf(o.user),conv=Math.min(left,Math.round((o.cash_cap+o.carried)*100)/100),cash=Math.floor(conv),over=Math.round((left-conv)*100)/100;
  if(cash){bonusCredit(o.user,-cash,'bonus_convert','offer:'+o.id);credit(o.user,cash,'bonus_convert','offer:'+o.id);}
  if(over>0){bonusCredit(o.user,-over,'bonus_capped','offer:'+o.id);journal('#house',over,'promo_void','offer:'+o.id);}
  q.closeOffer.run('done',over>0?'cash-out capped at S$'+o.cash_cap:null,now(),o.id);
  store.log('auto','bonus-done',o.user,'offer '+o.id+' · S$'+cash+' to cash');
 }

 // ---- referrals ----
 function codeFor(user){
  let c=q.code.get(user)?.code;
  for(let i=0;!c&&i<20;i++){const next=Array.from({length:6},()=>CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');if(q.addCode.run(user,next).changes)c=next;}
  return c;
 }
 const cleanCode=code=>String(code||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);
 // A new account that arrived through a code. Old accounts cannot be claimed.
 function attach(friend,code,{isNew}){
  const cfg=config().referral;
  if(!isNew||!cfg.on||isBot(friend))return null;
  const referrer=q.byCode.get(cleanCode(code))?.user;
  if(!referrer||referrer===friend||q.referral.get(friend)||creator(friend))return null;
  const over=q.recentRefs.get(referrer,since(30*DAY)).n>=cfg.monthlyCap;
  const status=linked(friend,referrer)?'linked':over?'over-cap':'active';
  q.addReferral.run(friend,referrer,status,now(),status==='active'?null:status);
  store.log('auto','referral',friend,'from '+referrer+(status==='active'?'':' · '+status));
  return status;
 }
 // Checked again when it matters: a link found later stops the rewards.
 function referralLive(friend){
  const r=q.referral.get(friend);
  if(!r||r.status!=='active')return null;
  if(linked(friend,r.referrer)){q.setReferral.run('linked','linked account found later',friend);store.log('auto','referral-linked',friend,'referrer '+r.referrer);return null;}
  if(r.at+config().referral.days*DAY<now())return null;
  return r;
 }
 function setReferralStatus(actor,friend,status,note_){
  if(!['active','blocked'].includes(status))throw fail(400,'status: active or blocked');
  if(!q.referral.get(friend))throw fail(404,'No referral for this player');
  q.setReferral.run(status,String(note_||'').slice(0,200)||null,friend);
  store.log(actor,'referral-'+status,friend,note_||null);
 }
 // The host pays what referrers have earned: whole S$ only, the rest stays for next time.
 function payReferrals(actor){
  let total=0,people=0;
  tx(()=>{
   for(const {referrer,milli} of q.openAll.all()){
    const units=Math.floor(milli/1000);if(!units)continue;
    q.markPaid.run(now(),referrer);
    if(milli-units*1000)q.earn.run(referrer,referrer,milli-units*1000,'carry',now());
    credit(referrer,units,'referral',null);journal('#house',-units,'promo','referral');
    total+=units;people++;
   }
  });
  store.log(actor,'referrals-paid',null,'S$'+total+' to '+people+' player(s)');
  return {total,people};
 }

 // ---- daily bonus pack ----
 // When the next pack opens for this account: 24 hours after the last one opened by it or by a linked account.
 function nextPackAt(user){
  let last=q.lastPack.get(user)?.at??0;
  for(const x of q.linkedTo.all(user)){const l=q.lastPack.get(x.user);if(l&&l.at>last)last=l.at;}
  return last?last+DAY:0;
 }
 function dailyView(user){
  const d=config().daily;
  // amounts in cents
  const out={on:d.on,depositedOnly:d.depositedOnly,wager:d.wager,days:d.days,cashCap:d.cashCap,
   prizes:chances(parsePrizes(d.prizes)).map(p=>({cents:p.amount,chance:p.chance})),nextAt:0,needsDeposit:false,last:null};
  if(!user)return out;
  out.needsDeposit=d.depositedOnly&&q.deposits.get(user).n===0;
  const next=nextPackAt(user);out.nextAt=next>now()?next:0;
  out.last=q.lastPack.get(user)??null;
  return out;
 }
 // The pick is only for show: the server draws the prize, and the two other packs show
 // two more draws from the same odds. The page only plays the opening.
 function openPack(user,choice=0){
  choice=Number(choice);if(![0,1,2].includes(choice))throw fail(400,'Pick pack 1, 2 or 3');
  const d=config().daily;
  if(!d.on)throw fail(409,'The daily bonus is off');
  if(isBot(user))throw fail(403,'Not for this account');
  let cents=0,packs=[];
  tx(()=>{
   if(d.depositedOnly&&q.deposits.get(user).n===0)throw fail(409,'Top up first to open daily packs');
   const next=nextPackAt(user);
   if(next>now())throw fail(409,'Your next pack opens in '+Math.ceil((next-now())/3600e3)+' h');
   const prizes=parsePrizes(d.prizes),pull=()=>prizes[draw(prizes)].amount;
   cents=pull();
   packs=[0,1,2].map(i=>i===choice?cents:pull());
   q.addPack.run(user,now(),cents,0,packs.filter((_,i)=>i!==choice).join(','));
   grant(user,'daily',cents/100,d);
  });
  store.log('auto','daily-pack',user,'pack '+(choice+1)+' of ['+packs.join(', ')+']¢: $'+(cents/100).toFixed(2)+' bonus');
  return {choice,packs,cents,view:view(user)};
 }

 function onDeposit(user,units){
  if(units<=0)return;
  if(q.deposits.get(user).n!==1)return;
  const c=config().creator,rcfg=config().referral;
  tx(()=>{
   // a creator's code: once per person, linked accounts included
   const code=c.on?creator(user):null,twin=code?q.linkedTo.all(user).find(x=>q.hadFirst.get(x.user)):null;
   if(twin)store.log('auto','bonus-refused',user,'linked account '+twin.user+' already had a code bonus');
   if(code&&!twin){
    const amount=Math.min(c.cap,units*c.percent/100);
    if(grant(user,'creator-code',amount,c)){q.markFirst.run(user,now());store.log('auto','bonus',user,'code '+code.code+', first deposit S$'+units+' → bonus S$'+amount.toFixed(2));}
   }
   // a referred friend's first deposit: their own small wheel bonus (wagered once)
   const r=referralLive(user);
   if(r&&rcfg.on&&rcfg.friendBonus>0&&!r.friend_bonus){grant(user,'referral',rcfg.friendBonus,{wager:1,days:30,cashCap:10});q.friendBonusGiven.run(user);store.log('auto','bonus',user,'referral friend bonus S$'+rcfg.friendBonus);}
  });
 }
 // After a match is paid. edge: the wheel's house edge (0.1 = 10%).
 function onResult(r,edge){
  if(r.kind!=='spin'||String(r.tableId).startsWith('demo-'))return;
  const share=config().referral.on?config().referral.share:0;
  for(const user of r.players){
   if(isBot(user))continue;
   tx(()=>{
    const o=q.offer.get(user);
    if(o&&o.expires>=now()){q.wager.run(r.stake,o.id);const after=q.offer.get(user);if(after.wager_left<=0)complete(after);}
    const ref=share>0&&edge>0?referralLive(user):null;
    if(ref){const milli=Math.round(r.stake*edge*share*10);if(milli>0)q.earn.run(ref.referrer,user,milli,r.tableId,now());}
   });
  }
 }

 const canUseCode=user=>config().creator.on&&q.deposits.get(user).n===0&&!q.hadFirst.get(user)&&!q.referral.get(user);
 // ---- views ----
 const codeView=c=>({on:c.on,percent:c.percent,cap:c.cap,wager:c.wager,days:c.days,cashCap:c.cashCap});
 function offerView(o){return o?{kinds:o.kinds.split(','),granted:o.granted,wagerTotal:o.wager_total,wagerLeft:o.wager_left,cashCap:Math.round((o.cash_cap+o.carried)*100)/100,expires:o.expires}:null;}
 function view(user){
  const cfg=config(),refs=q.friends.all(user);
  return {
   bonus:{balance:bonusOf(user),offer:offerView(activeOffer(user))},
   daily:dailyView(user),
   creator:{...codeView(cfg.creator),code:creator(user)?.code??null,available:canUseCode(user)},
   referral:cfg.referral.on?{code:codeFor(user),share:cfg.referral.share,days:cfg.referral.days,friendBonus:cfg.referral.friendBonus,
    friends:refs.length,active:refs.filter(x=>x.status==='active').length,open:Math.floor(q.open.get(user).n/1000),paid:Math.floor(q.paidSum.get(user).n/1000)}:null,
  };
 }
 // what a signed-out visitor sees: the offers as they stand, nothing personal
 function publicView(){
  const cfg=config(),r=cfg.referral;
  return {signedIn:false,bonus:{balance:0,offer:null},daily:dailyView(null),
   creator:{...codeView(cfg.creator),code:null,available:cfg.creator.on},
   referral:r.on?{code:null,share:r.share,days:r.days,friendBonus:r.friendBonus,friends:0,active:0,open:0,paid:0}:null};
 }
 function adminView(){
  return {config:config(),
   packs:q.packsRecent.all(100).map(x=>({user:x.user,name:x.name??null,at:x.at,cents:x.cents,others:x.others??null})),
   offers:q.offersRecent.all(100).map(o=>({id:o.id,user:o.user,name:o.name??null,kinds:o.kinds,granted:o.granted,wagerTotal:o.wager_total,wagerLeft:o.wager_left,cashCap:o.cash_cap,expires:o.expires,status:o.status,note:o.note,at:o.at,balance:o.status==='active'?bonusOf(o.user):null})),
   referrals:q.refsAdmin.all(200).map(r=>({friend:r.friend,friendName:r.friendName,referrer:r.referrer,referrerName:r.referrerName,status:r.status,note:r.note,at:r.at,open:r.openMilli/1000,linked:linked(r.friend,r.referrer)})),
   toPay:q.openAll.all().map(x=>({referrer:x.referrer,amount:Math.floor(x.milli/1000)})).filter(x=>x.amount>0),
  };
 }
 const playerAdmin=user=>({bonus:bonusOf(user),offer:offerView(q.offer.get(user)),
  referral:q.referral.get(user)||null,linked:q.linkedTo.all(user)});

 return {note,linked,linkedTo:user=>q.linkedTo.all(user).map(x=>x.user),canPlay,publicView,openPack,codeFor,attach,cleanCode,
  canUseCode,setReferralStatus,payReferrals,voidOffer,expire,onDeposit,onResult,view,adminView,playerAdmin};
}
