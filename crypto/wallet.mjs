// Crypto money in and out, on top of the store's ledger. Balances are S$
// (spindollar): 1 S$ = unitCents cents.
//
// Deposits: every player has an index; their deposit address on each network is
// derived from that network's xpub at that index (one address for all EVM
// networks, one each for Bitcoin, Litecoin and TRON). The monitor reports
// transfers to those addresses once they are deep enough; each is credited once.
// Stablecoins count 1:1 in dollars; BTC and LTC at the price when credited.
//
// Withdrawals: requested -> (host) approved -> signed (by crypto/signer.mjs, which
// alone has the hot wallet key) -> sent -> confirmed. The amount leaves the
// balance at the request. A BTC/LTC amount is fixed at the price when the host
// approves. A rejected or cancelled request gives the S$ back. A failed
// transaction stays for the host to look at: nothing is refunded or re-sent
// automatically, so a payout can never go out twice.
import {createHash,randomBytes} from 'node:crypto';
import {isAddress,getAddress,keccak256,parseTransaction,recoverTransactionAddress,decodeFunctionData,erc20Abi,zeroAddress} from 'viem';
import {chainAddresses} from './hd.mjs';
import {isTronAddress} from './tron.mjs';
import {outScript} from './utxo.mjs';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const DAY=24*3600e3,ACTIVE=30*60e3,REQUESTS_PER_DAY=20;
const OPEN=['requested','approved','signed','sent'];

// A database that has handed out free test points must not start taking real
// money with those points still withdrawable, and a real-money database must not
// go back to giving out test points.
export function checkMoneyMode(store,{crypto,reset=false}){
 const {db,tx,credit}=store.money,mode=store.meta('money_mode');
 if(!crypto){if(mode==='crypto')throw new Error('This database holds real-money balances: start it with CRYPTO_PAYMENTS=on or the NOWPAYMENTS_ settings');return;}
 if(mode==='crypto')return;
 const rows=db.prepare('SELECT user,balance FROM balances WHERE balance>0').all();
 if(rows.length&&!reset)throw new Error(`The database has ${rows.length} test balance(s). Start from an empty database, or set CRYPTO_RESET_TEST_BALANCES=yes once to zero them`);
 tx(()=>{for(const r of rows)credit(r.user,-r.balance,'test_reset',null);});
 store.setMeta('money_mode','crypto');
}

// "0.00041234" from base units
export const formatUnits=(raw,decimals)=>{const v=BigInt(raw),d=10n**BigInt(decimals),f=(v%d).toString().padStart(decimals,'0').replace(/0+$/,'');return (v/d).toString()+(f?'.'+f:'');};

// hooks (promotions.mjs): onDeposit(user,units) after a deposit is credited, onWithdrawal(user,address)
// when a withdrawal is approved (asking for one must not link an account to someone else's address), onKyc(user,docHash) when KYC is approved. A failing hook never stops the money.
export function makeWallet({store,config,prices=null,verifiers={},now=()=>Date.now(),log=console,notify=async()=>{},hooks={}}){
 const hook=(name,...args)=>{try{hooks[name]?.(...args);}catch(e){log.error('[wallet] '+name+' hook failed:',String(e?.message||e).slice(0,200));}};
 const {db,tx,credit,ensure}=store.money;
 db.exec(`
  CREATE TABLE IF NOT EXISTS deposit_addresses(user TEXT PRIMARY KEY,idx INTEGER NOT NULL UNIQUE,address TEXT NOT NULL UNIQUE,created INTEGER NOT NULL);
  -- every player's index, and their address on each address family (evm, or a utxo/tron network key)
  CREATE TABLE IF NOT EXISTS player_index(user TEXT PRIMARY KEY,idx INTEGER NOT NULL UNIQUE,created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chain_addresses(addr_key TEXT NOT NULL,address TEXT NOT NULL,user TEXT NOT NULL,idx INTEGER NOT NULL,PRIMARY KEY(addr_key,address),UNIQUE(addr_key,user));
  CREATE TABLE IF NOT EXISTS deposits(chain TEXT NOT NULL,txid TEXT NOT NULL,log_index INTEGER NOT NULL,block INTEGER NOT NULL,address TEXT NOT NULL,user TEXT NOT NULL,
   token TEXT NOT NULL,raw TEXT NOT NULL,cents INTEGER NOT NULL,units INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(chain,txid,log_index));
  CREATE INDEX IF NOT EXISTS deposits_user ON deposits(user,at DESC);
  -- cents not yet worth a whole balance unit
  CREATE TABLE IF NOT EXISTS wallet_change(user TEXT PRIMARY KEY,cents INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS withdrawals(id TEXT PRIMARY KEY,user TEXT NOT NULL,chain TEXT NOT NULL,token TEXT NOT NULL,to_address TEXT NOT NULL,units INTEGER NOT NULL,
   raw TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,decided_by TEXT,decided_at INTEGER,txid TEXT UNIQUE,signed_tx TEXT,sent_at INTEGER,done_at INTEGER,note TEXT);
  CREATE INDEX IF NOT EXISTS withdrawals_user ON withdrawals(user,created DESC);
  CREATE INDEX IF NOT EXISTS withdrawals_status ON withdrawals(status,created);
  -- KYC: one person, one account (doc_hash is unique), 18+ checked on approval.
  -- status: approved, rejected, pending (being checked) or required (the host flagged the player).
  CREATE TABLE IF NOT EXISTS kyc(user TEXT PRIMARY KEY,status TEXT NOT NULL,doc_hash TEXT UNIQUE,birth_date TEXT,decided_by TEXT,at INTEGER NOT NULL,note TEXT);`);
 // columns added with BTC/LTC/TRON: the coin price used (cents per coin) and the S$ kept for the network fee
 if(!db.columns('deposits').has('price_cents'))db.exec('ALTER TABLE deposits ADD COLUMN price_cents INTEGER');
 if(!db.columns('withdrawals').has('price_cents'))db.exec('ALTER TABLE withdrawals ADD COLUMN price_cents INTEGER');
 if(!db.columns('withdrawals').has('fee_units'))db.exec('ALTER TABLE withdrawals ADD COLUMN fee_units INTEGER NOT NULL DEFAULT 0');
 // databases from before: their EVM addresses become index + evm address rows
 db.exec(`INSERT INTO player_index(user,idx,created) SELECT user,idx,created FROM deposit_addresses WHERE true ON CONFLICT DO NOTHING;
  INSERT INTO chain_addresses(addr_key,address,user,idx) SELECT 'evm',address,user,idx FROM deposit_addresses WHERE true ON CONFLICT DO NOTHING;`);

 const q={
  idx:db.prepare('SELECT idx FROM player_index WHERE user=?'),
  nextIdx:db.prepare('SELECT COALESCE(MAX(idx),-1)+1 AS n FROM player_index'),
  addIdx:db.prepare('INSERT INTO player_index(user,idx,created) VALUES(?,?,?)'),
  addr:db.prepare('SELECT address FROM chain_addresses WHERE addr_key=? AND user=?'),
  addAddr:db.prepare('INSERT INTO chain_addresses(addr_key,address,user,idx) VALUES(?,?,?,?)'),
  allAddr:db.prepare('SELECT user,idx,address FROM chain_addresses WHERE addr_key=? ORDER BY idx'),
  someAddr:db.prepare('SELECT user,idx,address FROM chain_addresses WHERE addr_key=? AND idx>? ORDER BY idx LIMIT ?'),
  edgeAddr:db.prepare('SELECT addr_key,idx,address FROM chain_addresses WHERE addr_key=? AND (idx=(SELECT MIN(idx) FROM chain_addresses WHERE addr_key=?) OR idx=(SELECT MAX(idx) FROM chain_addresses WHERE addr_key=?))'),
  addDeposit:db.prepare('INSERT INTO deposits(chain,txid,log_index,block,address,user,token,raw,cents,units,at,price_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING'),
  setDepositUnits:db.prepare('UPDATE deposits SET units=? WHERE chain=? AND txid=? AND log_index=?'),
  knownDeposit:db.prepare('SELECT 1 FROM deposits WHERE chain=? AND txid=? LIMIT 1'),
  hasDeposit:db.prepare('SELECT 1 FROM deposits WHERE chain=? AND txid=? AND log_index=?'),
  deposits:db.prepare('SELECT * FROM deposits WHERE user=? ORDER BY at DESC LIMIT ?'),
  change:db.prepare('SELECT cents FROM wallet_change WHERE user=?'),
  setChange:db.prepare('INSERT INTO wallet_change(user,cents) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET cents=excluded.cents'),
  addW:db.prepare('INSERT INTO withdrawals(id,user,chain,token,to_address,units,raw,status,created,fee_units) VALUES(?,?,?,?,?,?,?,?,?,?)'),
  w:db.prepare('SELECT * FROM withdrawals WHERE id=?'),
  wUser:db.prepare('SELECT * FROM withdrawals WHERE user=? ORDER BY created DESC LIMIT ?'),
  wStatus:db.prepare('SELECT * FROM withdrawals WHERE status=? ORDER BY created LIMIT ?'),
  wRecent:db.prepare('SELECT * FROM withdrawals ORDER BY created DESC LIMIT ?'),
  wOpen:db.prepare(`SELECT COUNT(*) AS n FROM withdrawals WHERE user=? AND status IN (${OPEN.map(()=>'?').join(',')})`),
  wCount:db.prepare('SELECT COUNT(*) AS n FROM withdrawals WHERE user=? AND created>?'),
  wDay:db.prepare("SELECT COALESCE(SUM(units),0) AS total FROM withdrawals WHERE user=? AND created>? AND status NOT IN ('rejected','cancelled')"),
  autoDay:db.prepare("SELECT COALESCE(SUM(units),0) AS total FROM withdrawals WHERE decided_by='#auto' AND decided_at>? AND status NOT IN ('rejected','cancelled')"),
  wTotal:db.prepare("SELECT COALESCE(SUM(units),0) AS total FROM withdrawals WHERE user=? AND status NOT IN ('rejected','cancelled')"),
  setStatus:db.prepare('UPDATE withdrawals SET status=?,decided_by=COALESCE(?,decided_by),decided_at=COALESCE(?,decided_at),note=COALESCE(?,note) WHERE id=? AND status=?'),
  setPriced:db.prepare("UPDATE withdrawals SET raw=?,price_cents=? WHERE id=? AND status='requested'"),
  setSigned:db.prepare("UPDATE withdrawals SET status='signed',txid=?,signed_tx=? WHERE id=? AND status='approved'"),
  unsign:db.prepare("UPDATE withdrawals SET status='approved',txid=NULL,signed_tx=NULL,sent_at=NULL,note=? WHERE id=? AND status IN ('signed','sent')"),
  setSent:db.prepare("UPDATE withdrawals SET status='sent',sent_at=? WHERE id=? AND status='signed'"),
  setDone:db.prepare('UPDATE withdrawals SET status=?,done_at=?,note=COALESCE(?,note) WHERE id=? AND status IN (\'signed\',\'sent\')'),
  inFlight:db.prepare("SELECT * FROM withdrawals WHERE chain=? AND status IN ('signed','sent') ORDER BY created"),
  kyc:db.prepare('SELECT * FROM kyc WHERE user=?'),
  kycByDoc:db.prepare('SELECT user FROM kyc WHERE doc_hash=?'),
  setKyc:db.prepare('INSERT INTO kyc(user,status,doc_hash,birth_date,decided_by,at,note) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user) DO UPDATE SET status=excluded.status,doc_hash=excluded.doc_hash,birth_date=excluded.birth_date,decided_by=excluded.decided_by,at=excluded.at,note=excluded.note'),
  kycList:db.prepare('SELECT * FROM kyc ORDER BY at DESC LIMIT ?'),
 };

 // One address deriver per address family; EVM networks share one.
 const chains=Object.values(config.chains),familyOf=k=>config.chains[k]?.family;
 const derivers=new Map();
 for(const c of chains)if(!derivers.has(c.addrKey))derivers.set(c.addrKey,chainAddresses(c.xpub,c));
 // TRON base58 is case-sensitive; hex and bech32 are not.
 const norm=(addrKey,a)=>addrKey!=='evm'&&familyOf(addrKey)==='tron'?String(a):String(a).toLowerCase();
 // A changed xpub would hand players addresses whose keys the sweeper does not have: refuse to start.
 for(const [k,derive] of derivers)for(const r of q.edgeAddr.all(k,k,k))if(norm(k,derive(r.idx))!==norm(k,r.address))
  throw new Error(`Deposit address ${r.idx} on ${k} does not come from the configured xpub. Was ${k==='evm'?'DEPOSIT_XPUB':config.chains[k].xpubEnv} changed?`);

 // "addrKey:address" -> user, for the monitor
 const owners=new Map();
 for(const k of derivers.keys())for(const r of q.allAddr.all(k))owners.set(k+':'+norm(k,r.address),r.user);
 const ownerOf=(addrKey,address)=>owners.get(addrKey+':'+norm(addrKey,address))??null;

 // {addrKey: address} for every enabled family, made on first visit
 function addressesFor(user){
  return tx(()=>{
   let idx=q.idx.get(user)?.idx;
   if(idx===undefined){idx=q.nextIdx.get().n;q.addIdx.run(user,idx,now());}
   const out={};
   for(const [k,derive] of derivers){
    let a=q.addr.get(k,user)?.address;
    if(!a){a=derive(idx);q.addAddr.run(k,a,user,idx);owners.set(k+':'+norm(k,a),user);}
    out[k]=a;
   }
   return out;
  });
 }

 // Addresses the monitor asks a utxo/tron API about this round: players who
 // opened their wallet in the last half hour, then everyone else in turns.
 const seen=new Map(),turn=new Map();
 function watchList(chainKey){
  const k=config.chains[chainKey].addrKey,out=new Map();
  for(const [user,at] of seen){if(now()-at>ACTIVE){seen.delete(user);continue;}const a=q.addr.get(k,user)?.address;if(a)out.set(a,{user,address:a});}
  let rows=q.someAddr.all(k,turn.get(k)??-1,config.scanBatch??25);
  if(!rows.length&&(turn.get(k)??-1)>=0)rows=q.someAddr.all(k,-1,config.scanBatch??25);
  for(const r of rows)out.set(r.address,{user:r.user,address:r.address});
  turn.set(k,rows.length?rows.at(-1).idx:-1);
  return [...out.values()];
 }

 const token=(chain,symbol)=>{
  const c=config.chains[chain];if(!c)throw fail(400,'Unknown network');
  const t=c.tokens[symbol];if(!t)throw fail(400,'Unknown token on this network');
  return {c,t};
 };
 // cents per whole token: stablecoins are $1; BTC/LTC need a fresh price
 const priceOf=t=>{
  if(!t.price)return 100n;
  const p=prices?.cents(t.price);
  if(!p)throw fail(503,`The ${t.price} price is not available right now. Try again in a minute`);
  return p;
 };
 const toCents=(raw,decimals,priceCents)=>raw*priceCents/10n**BigInt(decimals);
 const fromUnits=(units,decimals,priceCents=100n)=>BigInt(units)*BigInt(config.unitCents)*10n**BigInt(decimals)/priceCents;

 // One confirmed transfer to a deposit address. Returns the units credited, or
 // null if it was already counted / not ours. Throws if a BTC/LTC price is
 // missing: nothing is recorded, and the next scan tries again.
 function creditDeposit({chain,txid,logIndex,block,to,tokenAddress,raw}){
  const c=config.chains[chain],user=ownerOf(c.addrKey,to);
  if(!user)return null;
  const t=Object.values(c.tokens).find(x=>x.address?String(x.address).toLowerCase()===String(tokenAddress).toLowerCase():x.symbol===tokenAddress);
  if(!t)return null;
  const amount=BigInt(raw);if(amount<=0n)return null;
  if(q.hasDeposit.get(chain,txid,logIndex))return null;
  const price=priceOf(t),cents=Number(toCents(amount,t.decimals,price));
  const credited=tx(()=>{
   if(!q.addDeposit.run(chain,txid,logIndex,Number(block),c.family==='evm'?getAddress(to):String(to),user,t.symbol,amount.toString(),cents,0,now(),t.price?Number(price):null).changes)return null;
   const total=(q.change.get(user)?.cents??0)+cents, units=Math.floor(total/config.unitCents);
   q.setChange.run(user,total%config.unitCents);
   if(units>0)credit(user,units,'deposit',`${chain}:${txid}:${logIndex}`);
   q.setDepositUnits.run(units,chain,txid,logIndex);
   log.log('[wallet] deposit',chain,t.symbol,txid,'->',user,units,'S$');
   return units;
  });
  if(credited)hook('onDeposit',user,credited);
  return credited;
 }

 const kycOf=user=>q.kyc.get(user)||{status:'none'};
 // KYC is needed once the player's withdrawals in total (rejected and cancelled
 // ones aside, plus `extra` S$ about to be asked for) go above the threshold, or
 // as soon as the host has a KYC record for them that is not "approved".
 const withdrawn=user=>q.wTotal.get(user).total;
 function kycNeeded(user,extra=0){
  const s=kycOf(user).status;
  if(s==='approved')return false;
  if(s!=='none')return true;
  return withdrawn(user)+extra>(config.kycThreshold??0);
 }
 // S$ the player can still withdraw without KYC (null once verified)
 function kycFreeLeft(user){
  const s=kycOf(user).status;
  if(s==='approved')return null;
  return s==='none'?Math.max(0,(config.kycThreshold??0)-withdrawn(user)):0;
 }
 const ageOn=(birth,at)=>{const b=new Date(birth+'T00:00:00Z'),d=new Date(at);let a=d.getUTCFullYear()-b.getUTCFullYear();if(d.getUTCMonth()<b.getUTCMonth()||(d.getUTCMonth()===b.getUTCMonth()&&d.getUTCDate()<b.getUTCDate()))a--;return a;};
 // The host records a KYC decision after checking the person's ID document.
 function setKyc(admin,user,{status,docNumber,birthDate,note}){
  if(!['approved','rejected','pending','required'].includes(status))throw fail(400,'status: approved, rejected, pending or required');
  let docHash=null;
  if(status==='approved'){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(String(birthDate||''))||isNaN(Date.parse(birthDate)))throw fail(400,'birthDate YYYY-MM-DD is needed to approve');
   if(ageOn(birthDate,now())<18)throw fail(403,'Under 18: cannot be approved');
   const doc=String(docNumber||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
   if(doc.length<5)throw fail(400,'ID document number is needed to approve');
   docHash=createHash('sha256').update(config.kycSalt+'|'+doc).digest('hex');
   const other=q.kycByDoc.get(docHash);
   if(other&&other.user!==user)throw fail(409,'This ID document is already used by another account');
  }
  q.setKyc.run(user,status,docHash,status==='approved'?birthDate:null,admin,now(),note?String(note).slice(0,300):null);
  if(docHash)hook('onKyc',user,docHash);
  return kycOf(user);
 }

 // The player's address on this network, normalized, or a 400.
 function destination(c,to){
  if(typeof to!=='string'||to.length>120)throw fail(400,'Not a valid address');
  const a=to.trim();
  if(c.family==='evm'){if(!isAddress(a,{strict:false})||getAddress(a)===zeroAddress)throw fail(400,'Not a valid address');
   if(/[a-f]/.test(a)&&/[A-F]/.test(a)&&!isAddress(a))throw fail(400,'This address has a typo: its checksum does not match');
   return getAddress(a);}
  if(c.family==='tron'){if(!isTronAddress(a))throw fail(400,'Not a valid TRON address (T...)');return a;}
  if(!outScript(a,c))throw fail(400,`Not a valid ${c.name} address`);
  return /^[a-z]+1/i.test(a)?a.toLowerCase():a;
 }
 const needWithdrawals=()=>{if(!config.withdrawals)throw fail(403,'Withdrawals are off');};
 function requestWithdrawal(user,{chain,token:symbol,to,units}){
  needWithdrawals();
  const {c,t}=token(chain,symbol);
  const dest=destination(c,to);
  if(ownerOf(c.addrKey,dest)||chains.some(x=>x.hot&&norm(x.addrKey,x.hot)===norm(c.addrKey,dest))||Object.values(c.tokens).some(x=>x.address&&norm(c.addrKey,x.address)===norm(c.addrKey,dest)))
   throw fail(400,'Send to your own wallet, not to a SpinCounter or token address');
  const {min,max,daily}=config.limits,fee=c.withdrawFee||0;
  if(!Number.isInteger(units)||units<min||units>max)throw fail(400,`Withdraw from S$${min} to S$${max}`);
  if(units<=fee)throw fail(400,`The network fee on ${c.name} is S$${fee}: withdraw more than that`);
  if(kycNeeded(user,units)){
   const s=kycOf(user).status,left=kycFreeLeft(user);
   throw fail(403,s!=='none'?'Verify your identity (KYC) before your next withdrawal. The host will contact you'
    :left>0?`Without KYC you can withdraw S$${left} more. For more, verify your identity first`
    :'Verify your identity (KYC) to withdraw more');
  }
  // stablecoins: the amount is known now; BTC/LTC: fixed at the price when the host approves
  const id=randomBytes(12).toString('hex'),raw=t.price?0n:fromUnits(units-fee,t.decimals);
  tx(()=>{
   ensure(user);
   if(q.wCount.get(user,now()-DAY).n>=REQUESTS_PER_DAY)throw fail(429,'Too many withdrawal requests today. Try again tomorrow');
   if(q.wOpen.get(user,...OPEN).n)throw fail(409,'You already have a withdrawal in progress');
   if(q.wDay.get(user,now()-DAY).total+units>daily)throw fail(409,`Daily withdrawal limit is S$${daily}`);
   if(store.ledger.balance(user)<units)throw fail(409,'Not enough balance');
   credit(user,-units,'withdraw',id);
   q.addW.run(id,user,chain,t.symbol,dest,units,raw.toString(),'requested',now(),fee);
  });
  // small ones go straight to the signer; large ones, or past the 24-hour auto budget, wait for the host
  const a=config.autoApprove,why=!(a?.max>0)?null:units>a.max?'over S$'+a.max:q.autoDay.get(now()-DAY).total+units>a.daily?'auto-approve budget for today used':null;
  let auto=false;
  if(a?.max>0&&!why){try{approve('#auto',id);auto=true;}catch(e){log.log('[wallet] not auto-approved',id,e.message);}}
  if(!auto)Promise.resolve(notify(`Withdrawal waiting for your approval: S$${units} in ${t.symbol} on ${c.name} by ${user}${why?' ('+why+')':''}. Approve or reject it on /wallet.`)).catch(()=>{});
  return view(q.w.get(id));
 }
 // The player changes their mind before the host approves.
 function cancelWithdrawal(user,id){
  const w=q.w.get(String(id));
  if(!w||w.user!==user)throw fail(404,'No such withdrawal');
  tx(()=>{if(!q.setStatus.run('cancelled',null,now(),null,w.id,'requested').changes)throw fail(409,'Only a request not yet approved can be cancelled');credit(user,w.units,'withdraw_back',w.id);});
 }
 function approve(admin,id){
  needWithdrawals();
  const w=q.w.get(String(id));if(!w)throw fail(404,'No such withdrawal');
  if(w.status==='requested'&&kycNeeded(w.user))throw fail(409,'The player needs KYC first (flagged, or over the KYC threshold)');
  if(w.status!=='requested')throw fail(409,'Only a requested withdrawal can be approved');
  const {t}=token(w.chain,w.token);
  tx(()=>{
   if(t.price){
    const price=priceOf(t),raw=fromUnits(w.units-w.fee_units,t.decimals,price);
    if(raw<=0n)throw fail(409,'Amount too small at this price');
    q.setPriced.run(raw.toString(),Number(price),w.id);
   }
   if(!q.setStatus.run('approved',admin,now(),null,w.id,'requested').changes)throw fail(409,'Only a requested withdrawal can be approved');
  });
  log.log('[wallet] withdrawal approved',w.id,'by',admin);
  const k=config.chains[w.chain].addrKey;hook('onWithdrawal',w.user,k+':'+norm(k,w.to_address));
 }
 function reject(admin,id,note){
  const w=q.w.get(String(id));if(!w)throw fail(404,'No such withdrawal');
  tx(()=>{
   const n=q.setStatus.run('rejected',admin,now(),note?String(note).slice(0,300):null,w.id,'requested').changes||q.setStatus.run('rejected',admin,now(),note?String(note).slice(0,300):null,w.id,'approved').changes;
   if(!n)throw fail(409,'Only a withdrawal not yet signed can be rejected');
   credit(w.user,w.units,'withdraw_back',w.id);
  });
 }

 // EVM: the signed transaction is accepted only if it does exactly what was
 // approved: this token, this amount, this address, this network, from the hot wallet.
 async function verifyEvm(w,signedTx){
  if(typeof signedTx!=='string'||!/^0x[0-9a-f]+$/i.test(signedTx)||signedTx.length>4000)throw fail(400,'bad transaction');
  const {c,t}=token(w.chain,w.token);
  let parsed,from,call;
  try{parsed=parseTransaction(signedTx);from=await recoverTransactionAddress({serializedTransaction:signedTx});call=decodeFunctionData({abi:erc20Abi,data:parsed.data});}catch{throw fail(400,'bad transaction')}
  if(parsed.chainId!==c.chainId||getAddress(parsed.to||zeroAddress)!==t.address||(parsed.value??0n)!==0n||getAddress(from)!==c.hot
   ||call.functionName!=='transfer'||getAddress(call.args[0])!==w.to_address||call.args[1]!==BigInt(w.raw))throw fail(400,'The transaction does not match the approved withdrawal');
  return {txid:keccak256(signedTx)};
 }
 async function acceptSigned(id,signedTx){
  needWithdrawals();
  const w=q.w.get(String(id));
  if(!w||w.status!=='approved')throw fail(409,'Not an approved withdrawal');
  if(BigInt(w.raw)<=0n)throw fail(409,'The withdrawal has no amount yet');
  const fam=familyOf(w.chain),verify=fam==='evm'?verifyEvm:verifiers[w.chain];
  if(!verify)throw fail(503,'This network is not being watched');
  const {txid}=await verify(w,signedTx);
  if(!q.setSigned.run(txid,signedTx,w.id).changes)throw fail(409,'Already signed');
  log.log('[wallet] withdrawal signed',w.id,txid);
  return {txid,chain:w.chain};
 }
 const markSent=id=>q.setSent.run(now(),id);
 const markDone=(id,ok,note)=>{q.setDone.run(ok?'confirmed':'failed',now(),note??null,id);log.log('[wallet] withdrawal',ok?'confirmed':'FAILED',id,note||'');};
 // A signed transaction that can never be mined (TRON: expired unseen) goes back to the signer.
 const unsign=(id,note)=>{if(q.unsign.run(note,id).changes)log.log('[wallet] withdrawal back to approved',id,note);};

 const txUrl=(chain,txid)=>{const c=config.chains[chain];return txid&&c?.explorer?c.explorer+c.txPath+txid:null;};
 const view=w=>{
  if(!w)return w;
  const c=config.chains[w.chain],t=c?.tokens[w.token],raw=BigInt(w.raw);
  return {id:w.id,chain:w.chain,network:c?.name??w.chain,token:w.token,to:w.to_address,units:w.units,fee:w.fee_units??0,status:w.status,created:w.created,txid:w.txid,note:w.note,
   // what reaches the player's wallet; BTC/LTC: known once the host approves
   payout:t&&raw>0n?formatUnits(raw,t.decimals):null,explorer:txUrl(w.chain,w.txid)};
 };
 const depView=d=>{
  const t=config.chains[d.chain]?.tokens[d.token];
  return {chain:d.chain,network:config.chains[d.chain]?.name??d.chain,token:d.token,txid:d.txid,amount:t?formatUnits(d.raw,t.decimals):String(d.raw),usd:(Number(d.cents)/100).toFixed(2),
   units:d.units,price:d.price_cents?d.price_cents/100:null,at:d.at,explorer:txUrl(d.chain,d.txid)};
 };

 return {
  ownerOf,addressesFor,watchList,creditDeposit,setKyc,kycOf,kycNeeded,kycFreeLeft,requestWithdrawal,cancelWithdrawal,approve,reject,acceptSigned,markSent,markDone,unsign,
  knownDeposit:(chain,txid)=>Boolean(q.knownDeposit.get(chain,txid)),
  inFlight:chain=>q.inFlight.all(chain),
  get:id=>q.w.get(String(id)),
  // for the signer: what it may sign now
  approved:()=>(config.withdrawals?q.wStatus.all('approved',50):[]).map(w=>{const c=config.chains[w.chain];return {id:w.id,chain:w.chain,family:c.family,chainId:c.chainId,token:w.token,tokenAddress:c.tokens[w.token].address,to:w.to_address,raw:w.raw,units:w.units};}),
  // for the sweeper: every deposit address of a family with its index
  addresses:(addrKey='evm')=>q.allAddr.all(addrKey).map(r=>({idx:r.idx,address:r.address})),
  player:user=>{
   seen.set(user,now());
   const a=addressesFor(user);
   return {address:a.evm??null,
    networks:chains.map(c=>({key:c.key,address:a[c.addrKey],fee:c.withdrawFee||0})),
    kyc:kycOf(user).status,kycFreeLeft:kycFreeLeft(user),changeCents:q.change.get(user)?.cents??0,
    deposits:q.deposits.all(user,20).map(depView),withdrawals:q.wUser.all(user,20).map(view)};
  },
  admin:()=>({kycThreshold:config.kycThreshold??0,
   waiting:q.wStatus.all('requested',100).map(w=>({...view(w),user:w.user,kyc:kycOf(w.user).status,withdrawn:withdrawn(w.user),kycNeeded:kycNeeded(w.user)})),
   recent:q.wRecent.all(50).map(w=>({...view(w),user:w.user})),kyc:q.kycList.all(50).map(k=>({user:k.user,status:k.status,birthDate:k.birth_date,at:k.at,note:k.note}))}),
 };
}
