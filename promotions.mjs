// Promotions: the deposit wheel (a deposit that was played once on SpinCounter earns a spin;
// the prize is a share of that deposit), the creator code (a little extra on the first
// deposit; the codes are in partners.mjs), the first-deposit bonus (off), the daily bonus (every 24 hours the player picks one of three packs; the
// pick is only for show: the server draws the prize, and the two other packs show other
// draws from the same odds; the prize, in cents, goes straight to bonus S$) and the referral program. Prizes are bonus S$ with wagering.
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
// one first-deposit bonus between them, never on opposite sides of a 1v1 or 5v5, and
// never at one wheel table when either has bonus S$.
import {createHash,randomInt} from 'node:crypto';

const DAY=24*3600e3;
// a spin that became ready near the end of its time still waits this long
const READY_DAYS=7;
const fail=(code,message)=>Object.assign(new Error(message),{code});

export const DEFAULT_PROMO=Object.freeze({
 firstDeposit:Object.freeze({on:false,percent:20,cap:100,wager:10,days:30,cashCap:10}),
 referral:Object.freeze({on:false,share:20,days:90,friendBonus:5,monthlyCap:50}),
 // a player's first deposit with a creator's code. wager 20 × 5% = the deposit played once, as for the wheel
 creator:Object.freeze({on:true,percent:5,cap:50,wager:20,days:30,cashCap:50}),
 // prizes: "percent:weight" pairs, in the order the wheel shows them: percent of the deposit, of which cap dollars count.
 // They give back 4.5% on average; playing the deposit once leaves the house the wheel's edge (14%)
 depositWheel:Object.freeze({on:true,minDeposit:20,cap:100,maxPerDay:3,wager:1,days:30,cashCap:50,prizes:'100:5,4:280,20:25,2:500,10:60,6:130'}),
 // a pack every 24 hours; one pack a day between linked accounts. Prizes are in cents
 // (5 = $0.05) and go straight to bonus S$.
 // depositedOnly: only accounts that made a deposit, so new accounts can't farm free bonus
 daily:Object.freeze({on:true,depositedOnly:true,wager:3,days:7,cashCap:5,prizes:'1:600,2:250,5:120,10:25,50:5'}),
});
// "1:40,2:25" → [{amount:1,weight:40},{amount:2,weight:25}]
export function parsePrizes(text){
 const parts=String(text||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(parts.length<2||parts.length>12)throw fail(400,'The wheel needs 2 to 12 prizes, written as amount:weight, e.g. 1:40,5:10');
 return parts.map(p=>{const m=p.match(/^(\d+)\s*:\s*(\d+)$/);if(!m)throw fail(400,'Write each prize as amount:weight, e.g. 5:10');
  return {amount:int(m[1],1,1000,'Wheel prize'),weight:int(m[2],1,1000,'Prize weight')};});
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
 const f=raw?.firstDeposit??{},c=raw?.creator??{},r=raw?.referral??{},w=raw?.depositWheel??{},dy=raw?.daily??{},d=DEFAULT_PROMO;
 return {
  firstDeposit:{on:Boolean(f.on??d.firstDeposit.on),percent:int(f.percent??d.firstDeposit.percent,1,100,'Bonus percent'),cap:int(f.cap??d.firstDeposit.cap,1,10000,'Bonus cap'),
   wager:int(f.wager??d.firstDeposit.wager,1,50,'Wagering'),days:int(f.days??d.firstDeposit.days,1,90,'Days to wager'),cashCap:int(f.cashCap??d.firstDeposit.cashCap,1,100,'Cash-out cap')},
  creator:{on:Boolean(c.on??d.creator.on),percent:int(c.percent??d.creator.percent,1,100,'Code bonus percent'),cap:int(c.cap??d.creator.cap,1,10000,'Code bonus cap'),
   wager:int(c.wager??d.creator.wager,1,50,'Code bonus: wagering'),days:int(c.days??d.creator.days,1,90,'Code bonus: days'),cashCap:int(c.cashCap??d.creator.cashCap,1,100,'Code bonus: cash-out cap')},
  referral:{on:Boolean(r.on??d.referral.on),share:int(r.share??d.referral.share,0,50,'Referral share'),days:int(r.days??d.referral.days,1,365,'Referral days'),
   friendBonus:int(r.friendBonus??d.referral.friendBonus,0,100,'Friend bonus'),monthlyCap:int(r.monthlyCap??d.referral.monthlyCap,1,1000,'Monthly referral cap')},
  depositWheel:(()=>{const dw=d.depositWheel,prizes=String(w.prizes??dw.prizes).replace(/\s+/g,'');
   if(parsePrizes(prizes).some(p=>p.amount>100))throw fail(400,'A top-up wheel prize is a percent of the deposit, from 1 to 100');
   return {on:Boolean(w.on??dw.on),minDeposit:int(w.minDeposit??dw.minDeposit,1,10000,'Wheel: smallest deposit'),cap:int(w.cap??dw.cap,1,10000,'Wheel: largest deposit that counts'),maxPerDay:int(w.maxPerDay??dw.maxPerDay,1,50,'Wheel: spins per day'),
    wager:int(w.wager??dw.wager,1,50,'Wheel: wagering'),days:int(w.days??dw.days,1,90,'Wheel: days'),cashCap:int(w.cashCap??dw.cashCap,1,100,'Wheel: cash-out cap'),prizes};})(),
  daily:(()=>{const dd=d.daily,prizes=String(dy.prizes??dd.prizes).replace(/\s+/g,'');parsePrizes(prizes);
   return {on:Boolean(dy.on??dd.on),depositedOnly:Boolean(dy.depositedOnly??dd.depositedOnly),wager:int(dy.wager??dd.wager,1,50,'Daily bonus: wagering'),
    days:int(dy.days??dd.days,1,90,'Daily bonus: days'),cashCap:int(dy.cashCap??dd.cashCap,1,100,'Daily bonus: cash-out cap'),prizes};})(),
 };
}
// Settings saved before the wheel paid a percent (no cap in them) are from the old set of offers:
// their wheel prizes were dollars. The offers above replaced that whole set.
export const savedPromo=raw=>parsePromo(raw&&raw.depositWheel?.cap===undefined?{}:raw);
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
  CREATE TABLE IF NOT EXISTS optins(user TEXT NOT NULL,offer TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(user,offer));
  -- who already had a first-deposit bonus (it is given once per person, linked accounts included)
  CREATE TABLE IF NOT EXISTS first_bonus(user TEXT PRIMARY KEY,at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ref_codes(user TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE);
  CREATE TABLE IF NOT EXISTS referrals(friend TEXT PRIMARY KEY,referrer TEXT NOT NULL,status TEXT NOT NULL,friend_bonus INTEGER NOT NULL DEFAULT 0,at INTEGER NOT NULL,note TEXT);
  CREATE INDEX IF NOT EXISTS referrals_referrer ON referrals(referrer,at);
  -- referral earnings in thousandths of an S$, so small shares add up exactly
  CREATE TABLE IF NOT EXISTS ref_earnings(id INTEGER PRIMARY KEY,referrer TEXT NOT NULL,friend TEXT NOT NULL,milli INTEGER NOT NULL,ref TEXT,at INTEGER NOT NULL,paid_at INTEGER);
  CREATE INDEX IF NOT EXISTS ref_earnings_open ON ref_earnings(referrer,paid_at);
  -- deposit-wheel spins: earned by a deposit, used once; prize is bonus S$
  CREATE TABLE IF NOT EXISTS wheel_spins(id INTEGER PRIMARY KEY,user TEXT NOT NULL,deposit INTEGER NOT NULL,at INTEGER NOT NULL,expires INTEGER NOT NULL,spun_at INTEGER,segment INTEGER,prize INTEGER);
  CREATE INDEX IF NOT EXISTS wheel_spins_user ON wheel_spins(user,spun_at);
  -- daily packs: what each pick paid (cents); granted is unused (kept for older rows)
  CREATE TABLE IF NOT EXISTS daily_drops(id INTEGER PRIMARY KEY,user TEXT NOT NULL,at INTEGER NOT NULL,cents INTEGER NOT NULL,granted INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS daily_drops_user ON daily_drops(user,at);
  -- the expiry sweep and the back office's newest-first lists
  CREATE INDEX IF NOT EXISTS offers_expiry ON offers(status,expires);
  CREATE INDEX IF NOT EXISTS wheel_spins_at ON wheel_spins(at);
  CREATE INDEX IF NOT EXISTS daily_drops_at ON daily_drops(at);`);
 // what the two other packs showed (cents, comma separated), added after the table first shipped
 if(!db.columns('daily_drops').has('others'))db.exec('ALTER TABLE daily_drops ADD COLUMN others TEXT');
 // play_left: what is still to be played before the spin is ready; cents: the prize (prize, whole dollars, is from before)
 const spinCols=db.columns('wheel_spins');
 if(!spinCols.has('play_left'))db.exec('ALTER TABLE wheel_spins ADD COLUMN play_left INTEGER NOT NULL DEFAULT 0');
 if(!spinCols.has('cents'))db.exec('ALTER TABLE wheel_spins ADD COLUMN cents INTEGER');
 // bonus S$ the player already had, with its wagering done, when the offer began: the offer's cap and end do not touch it
 if(!db.columns('offers').has('carried'))db.exec('ALTER TABLE offers ADD COLUMN carried NUMERIC NOT NULL DEFAULT 0');
 const q={
  addSpin:db.prepare('INSERT INTO wheel_spins(user,deposit,at,expires,play_left) VALUES(?,?,?,?,?)'),
  playing:db.prepare('SELECT * FROM wheel_spins WHERE user=? AND spun_at IS NULL AND play_left>0 AND expires>? ORDER BY at,id'),
  played:db.prepare('UPDATE wheel_spins SET play_left=?,expires=? WHERE id=?'),
  spinsSince:db.prepare('SELECT COUNT(*) AS n FROM wheel_spins WHERE user=? AND at>=?'),
  nextSpin:db.prepare('SELECT * FROM wheel_spins WHERE user=? AND spun_at IS NULL AND play_left=0 AND expires>? ORDER BY at LIMIT 1'),
  spinsLeft:db.prepare('SELECT COUNT(*) AS n FROM wheel_spins WHERE user=? AND spun_at IS NULL AND play_left=0 AND expires>?'),
  useSpin:db.prepare('UPDATE wheel_spins SET spun_at=?,segment=?,cents=? WHERE id=? AND spun_at IS NULL'),
  lastSpins:db.prepare('SELECT prize,cents,spun_at FROM wheel_spins WHERE user=? AND spun_at IS NOT NULL ORDER BY spun_at DESC LIMIT 5'),
  addPack:db.prepare('INSERT INTO daily_drops(user,at,cents,granted,others) VALUES(?,?,?,?,?)'),
  lastPack:db.prepare('SELECT at,cents FROM daily_drops WHERE user=? ORDER BY at DESC LIMIT 1'),
  packsRecent:db.prepare('SELECT d.*,p.name FROM daily_drops d LEFT JOIN profiles p ON p.user=d.user ORDER BY d.at DESC LIMIT ?'),
  spinsRecent:db.prepare('SELECT w.*,p.name FROM wheel_spins w LEFT JOIN profiles p ON p.user=w.user ORDER BY w.at DESC LIMIT ?'),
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
  optin:db.prepare('INSERT INTO optins(user,offer,at) VALUES(?,?,?) ON CONFLICT DO NOTHING'),
  optout:db.prepare('DELETE FROM optins WHERE user=? AND offer=?'),
  optedIn:db.prepare('SELECT 1 FROM optins WHERE user=? AND offer=?'),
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
 function optIn(user,offer,on){
  if(offer!=='first-deposit')throw fail(400,'Unknown offer');
  if(on){
   if(q.deposits.get(user).n>0)throw fail(409,'This offer is for your first top-up only');
   q.optin.run(user,offer,now());
  }else q.optout.run(user,offer);
  return view(user);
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

 // ---- deposit wheel ----
 const wheelPrizes=()=>parsePrizes(config().depositWheel.prizes);
 function earnSpin(user,units){
  const w=config().depositWheel;
  if(!w.on||units<w.minDeposit||isBot(user))return;
  if(q.spinsSince.get(user,since(DAY)).n>=w.maxPerDay){store.log('auto','wheel-limit',user,'deposit S$'+units+': '+w.maxPerDay+' spins in 24 hours already');return;}
  q.addSpin.run(user,units,now(),now()+w.days*DAY,units);
  store.log('auto','wheel-spin-earned',user,'deposit S$'+units+', to be played once');
 }
 // A finished SpinCounter entry counts toward the oldest deposit that is still to be played, then the next one.
 function playSpins(user,stake){
  for(const s of q.playing.all(user,now())){
   const n=Math.min(stake,s.play_left),ready=n===s.play_left;
   q.played.run(s.play_left-n,ready?Math.max(s.expires,now()+READY_DAYS*DAY):s.expires,s.id);
   if(ready)store.log('auto','wheel-spin-ready',user,'deposit S$'+s.deposit);
   stake-=n;if(!stake)return;
  }
 }
 const counted=(w,deposit)=>Math.min(deposit,w.cap);
 // The server picks the prize; the page only turns the wheel to it.
 function spin(user){
  const w=config().depositWheel;
  if(!w.on)throw fail(409,'The top-up wheel is off');
  const prizes=wheelPrizes();
  let out=null;
  tx(()=>{
   const s=q.nextSpin.get(user,now());if(!s)throw fail(409,'No spins left. Top up $'+w.minDeposit+' or more and play it once on SpinCounter to get one');
   // percent of whole dollars is whole cents
   const segment=draw(prizes),cents=prizes[segment].amount*counted(w,s.deposit),prize=cents/100;
   if(!q.useSpin.run(now(),segment,cents,s.id).changes)throw fail(409,'That spin was already used');
   grant(user,'wheel',prize,w);
   out={segment,prize};
  });
  store.log('auto','wheel-spin',user,'won S$'+out.prize.toFixed(2)+' bonus');
  return {...out,view:view(user)};
 }
 function wheelView(user){
  const w=config().depositWheel,ready=user?q.nextSpin.get(user,now()):null,next=user?q.playing.all(user,now())[0]:null;
  return {on:w.on,minDeposit:w.minDeposit,cap:w.cap,maxPerDay:w.maxPerDay,wager:w.wager,days:w.days,cashCap:w.cashCap,
   prizes:chances(wheelPrizes()).map(p=>({percent:p.amount,chance:p.chance})),
   spins:user?q.spinsLeft.get(user,now()).n:0,
   // of: the dollars the next ready spin pays its percent of; playing: the deposit that earns the one after
   of:ready?counted(w,ready.deposit):null,
   playing:next?{deposit:next.deposit,left:next.play_left,expires:next.expires}:null,
   last:user?q.lastSpins.all(user).map(x=>({prize:x.cents===null?x.prize:x.cents/100,at:x.spun_at})):[]};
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
  tx(()=>earnSpin(user,units));
  const first=q.deposits.get(user).n===1;
  if(!first)return;
  const f=config().firstDeposit,c=config().creator,rcfg=config().referral;
  tx(()=>{
   // first-deposit bonus: opted in, once per person (linked accounts included)
   const code=c.on?creator(user):null,wants=f.on&&q.optedIn.get(user,'first-deposit');
   const twin=code||wants?q.linkedTo.all(user).find(x=>q.hadFirst.get(x.user)):null;
   if(twin)store.log('auto','bonus-refused',user,'linked account '+twin.user+' already had a first-deposit bonus');
   if(code&&!twin){
    const amount=Math.min(c.cap,units*c.percent/100);
    if(grant(user,'creator-code',amount,c)){q.markFirst.run(user,now());store.log('auto','bonus',user,'code '+code.code+', first deposit S$'+units+' → bonus S$'+amount.toFixed(2));}
   }
   if(wants&&!twin){
    const amount=Math.min(f.cap,Math.floor(units*f.percent/100));if(amount>0){grant(user,'first-deposit',amount,f);q.markFirst.run(user,now());store.log('auto','bonus',user,'first deposit S$'+units+' → bonus S$'+amount);}
   }
   q.optout.run(user,'first-deposit');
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
    playSpins(user,r.stake);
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
   depositWheel:wheelView(user),
   daily:dailyView(user),
   creator:{...codeView(cfg.creator),code:creator(user)?.code??null,available:canUseCode(user)},
   firstDeposit:{on:cfg.firstDeposit.on,optedIn:Boolean(q.optedIn.get(user,'first-deposit')),available:cfg.firstDeposit.on&&q.deposits.get(user).n===0&&!q.hadFirst.get(user),
    percent:cfg.firstDeposit.percent,cap:cfg.firstDeposit.cap,wager:cfg.firstDeposit.wager,days:cfg.firstDeposit.days,cashCap:cfg.firstDeposit.cashCap},
   referral:cfg.referral.on?{code:codeFor(user),share:cfg.referral.share,days:cfg.referral.days,friendBonus:cfg.referral.friendBonus,
    friends:refs.length,active:refs.filter(x=>x.status==='active').length,open:Math.floor(q.open.get(user).n/1000),paid:Math.floor(q.paidSum.get(user).n/1000)}:null,
  };
 }
 // what a signed-out visitor sees: the offers as they stand, nothing personal
 function publicView(){
  const cfg=config(),f=cfg.firstDeposit,r=cfg.referral;
  return {signedIn:false,bonus:{balance:0,offer:null},depositWheel:wheelView(null),daily:dailyView(null),
   creator:{...codeView(cfg.creator),code:null,available:cfg.creator.on},
   firstDeposit:{on:f.on,optedIn:false,available:f.on,percent:f.percent,cap:f.cap,wager:f.wager,days:f.days,cashCap:f.cashCap},
   referral:r.on?{code:null,share:r.share,days:r.days,friendBonus:r.friendBonus,friends:0,active:0,open:0,paid:0}:null};
 }
 function adminView(){
  return {config:config(),
   packs:q.packsRecent.all(100).map(x=>({user:x.user,name:x.name??null,at:x.at,cents:x.cents,others:x.others??null})),
   spins:q.spinsRecent.all(100).map(s=>({user:s.user,name:s.name??null,deposit:s.deposit,at:s.at,playLeft:s.play_left,expires:s.expires,spunAt:s.spun_at,prize:s.cents===null?s.prize:s.cents/100})),
   offers:q.offersRecent.all(100).map(o=>({id:o.id,user:o.user,name:o.name??null,kinds:o.kinds,granted:o.granted,wagerTotal:o.wager_total,wagerLeft:o.wager_left,cashCap:o.cash_cap,expires:o.expires,status:o.status,note:o.note,at:o.at,balance:o.status==='active'?bonusOf(o.user):null})),
   referrals:q.refsAdmin.all(200).map(r=>({friend:r.friend,friendName:r.friendName,referrer:r.referrer,referrerName:r.referrerName,status:r.status,note:r.note,at:r.at,open:r.openMilli/1000,linked:linked(r.friend,r.referrer)})),
   toPay:q.openAll.all().map(x=>({referrer:x.referrer,amount:Math.floor(x.milli/1000)})).filter(x=>x.amount>0),
  };
 }
 const playerAdmin=user=>({bonus:bonusOf(user),offer:offerView(q.offer.get(user)),
  referral:q.referral.get(user)||null,linked:q.linkedTo.all(user)});

 return {note,linked,canPlay,optIn,publicView,spin,openPack,codeFor,attach,cleanCode,
  canUseCode,setReferralStatus,payReferrals,voidOffer,expire,onDeposit,onResult,view,adminView,playerAdmin};
}
