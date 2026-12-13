// Crypto money in and out, on top of the store's ledger.
//
// Deposits: every player has one deposit address (the same on every EVM network),
// derived from DEPOSIT_XPUB. The monitor reports token transfers to those
// addresses once they have enough confirmations; each transfer is credited once.
//
// Withdrawals: requested -> (host) approved -> signed (by crypto/signer.mjs, which
// alone has the hot wallet key) -> sent -> confirmed. The amount leaves the
// balance at the request. A rejected or cancelled request gives it back. A
// failed transaction stays for the host to look at: nothing is refunded or
// re-sent automatically, so a payout can never go out twice.
import {createHash,randomBytes} from 'node:crypto';
import {isAddress,getAddress,keccak256,parseTransaction,recoverTransactionAddress,decodeFunctionData,erc20Abi,zeroAddress} from 'viem';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const DAY=24*3600e3;
const OPEN=['requested','approved','signed','sent'];

// A database that has handed out free test points must not start taking real
// money with those points still withdrawable, and a real-money database must not
// go back to giving out test points.
export function checkMoneyMode(store,{crypto,reset=false}){
 const {db,tx,credit}=store.money,mode=store.meta('money_mode');
 if(!crypto){if(mode==='crypto')throw new Error('This database holds real-money balances: start it with CRYPTO_PAYMENTS=on');return;}
 if(mode==='crypto')return;
 const rows=db.prepare('SELECT user,balance FROM balances WHERE balance>0').all();
 if(rows.length&&!reset)throw new Error(`The database has ${rows.length} test balance(s). Start from an empty DATABASE_PATH, or set CRYPTO_RESET_TEST_BALANCES=yes once to zero them`);
 tx(()=>{for(const r of rows)credit(r.user,-r.balance,'test_reset',null);});
 store.setMeta('money_mode','crypto');
}

export function makeWallet({store,config,deriveAddress,now=()=>Date.now(),log=console}){
 const {db,tx,credit,ensure}=store.money;
 db.exec(`
  CREATE TABLE IF NOT EXISTS deposit_addresses(user TEXT PRIMARY KEY,idx INTEGER NOT NULL UNIQUE,address TEXT NOT NULL UNIQUE,created INTEGER NOT NULL);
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
  CREATE TABLE IF NOT EXISTS kyc(user TEXT PRIMARY KEY,status TEXT NOT NULL,doc_hash TEXT UNIQUE,birth_date TEXT,decided_by TEXT,at INTEGER NOT NULL,note TEXT);`);

 const q={
  addr:db.prepare('SELECT address FROM deposit_addresses WHERE user=?'),
  nextIdx:db.prepare('SELECT COALESCE(MAX(idx),-1)+1 AS n FROM deposit_addresses'),
  addAddr:db.prepare('INSERT INTO deposit_addresses(user,idx,address,created) VALUES(?,?,?,?)'),
  allAddr:db.prepare('SELECT user,idx,address FROM deposit_addresses ORDER BY idx'),
  addDeposit:db.prepare('INSERT OR IGNORE INTO deposits(chain,txid,log_index,block,address,user,token,raw,cents,units,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)'),
  setDepositUnits:db.prepare('UPDATE deposits SET units=? WHERE chain=? AND txid=? AND log_index=?'),
  deposits:db.prepare('SELECT * FROM deposits WHERE user=? ORDER BY at DESC LIMIT ?'),
  change:db.prepare('SELECT cents FROM wallet_change WHERE user=?'),
  setChange:db.prepare('INSERT OR REPLACE INTO wallet_change(user,cents) VALUES(?,?)'),
  addW:db.prepare('INSERT INTO withdrawals(id,user,chain,token,to_address,units,raw,status,created) VALUES(?,?,?,?,?,?,?,?,?)'),
  w:db.prepare('SELECT * FROM withdrawals WHERE id=?'),
  wUser:db.prepare('SELECT * FROM withdrawals WHERE user=? ORDER BY created DESC LIMIT ?'),
  wStatus:db.prepare('SELECT * FROM withdrawals WHERE status=? ORDER BY created LIMIT ?'),
  wRecent:db.prepare('SELECT * FROM withdrawals ORDER BY created DESC LIMIT ?'),
  wOpen:db.prepare(`SELECT COUNT(*) AS n FROM withdrawals WHERE user=? AND status IN (${OPEN.map(()=>'?').join(',')})`),
  wDay:db.prepare("SELECT COALESCE(SUM(units),0) AS total FROM withdrawals WHERE user=? AND created>? AND status NOT IN ('rejected','cancelled')"),
  setStatus:db.prepare('UPDATE withdrawals SET status=?,decided_by=COALESCE(?,decided_by),decided_at=COALESCE(?,decided_at),note=COALESCE(?,note) WHERE id=? AND status=?'),
  setSigned:db.prepare("UPDATE withdrawals SET status='signed',txid=?,signed_tx=? WHERE id=? AND status='approved'"),
  setSent:db.prepare("UPDATE withdrawals SET status='sent',sent_at=? WHERE id=? AND status='signed'"),
  setDone:db.prepare('UPDATE withdrawals SET status=?,done_at=?,note=COALESCE(?,note) WHERE id=? AND status IN (\'signed\',\'sent\')'),
  inFlight:db.prepare("SELECT * FROM withdrawals WHERE chain=? AND status IN ('signed','sent') ORDER BY created"),
  kyc:db.prepare('SELECT * FROM kyc WHERE user=?'),
  kycByDoc:db.prepare('SELECT user FROM kyc WHERE doc_hash=?'),
  setKyc:db.prepare('INSERT OR REPLACE INTO kyc(user,status,doc_hash,birth_date,decided_by,at,note) VALUES(?,?,?,?,?,?,?)'),
  kycList:db.prepare('SELECT * FROM kyc ORDER BY at DESC LIMIT ?'),
 };

 // address (lower case) -> user, for the monitor
 const owners=new Map(q.allAddr.all().map(r=>[r.address.toLowerCase(),r.user]));

 function addressFor(user){
  const row=q.addr.get(user);
  if(row)return row.address;
  return tx(()=>{
   const idx=q.nextIdx.get().n,address=deriveAddress(idx);
   q.addAddr.run(user,idx,address,now());owners.set(address.toLowerCase(),user);return address;
  });
 }

 const token=(chain,symbol)=>{
  const c=config.chains[chain];if(!c)throw fail(400,'Unknown network');
  const t=c.tokens[symbol];if(!t)throw fail(400,'Unknown token on this network');
  return {c,t};
 };
 // token amount (base units, bigint) <-> cents
 const toCents=(raw,decimals)=>raw*100n/10n**BigInt(decimals);
 const fromUnits=(units,decimals)=>BigInt(units)*BigInt(config.unitCents)*10n**BigInt(decimals)/100n;

 // One confirmed transfer to a deposit address. Returns the units credited, or null if it was already counted / not ours.
 function creditDeposit({chain,txid,logIndex,block,to,tokenAddress,raw}){
  const user=owners.get(String(to).toLowerCase());
  if(!user)return null;
  const c=config.chains[chain];
  const t=Object.values(c.tokens).find(x=>x.address.toLowerCase()===String(tokenAddress).toLowerCase());
  if(!t)return null;
  const amount=BigInt(raw);if(amount<=0n)return null;
  const cents=Number(toCents(amount,t.decimals));
  return tx(()=>{
   if(!q.addDeposit.run(chain,txid,logIndex,Number(block),getAddress(to),user,t.symbol,amount.toString(),cents,0,now()).changes)return null;
   const total=(q.change.get(user)?.cents??0)+cents, units=Math.floor(total/config.unitCents);
   q.setChange.run(user,total%config.unitCents);
   if(units>0)credit(user,units,'deposit',`${chain}:${txid}:${logIndex}`);
   q.setDepositUnits.run(units,chain,txid,logIndex);
   log.log('[wallet] deposit',chain,t.symbol,txid,'->',user,units,'units');
   return units;
  });
 }

 const kycOf=user=>q.kyc.get(user)||{status:'none'};
 const ageOn=(birth,at)=>{const b=new Date(birth+'T00:00:00Z'),d=new Date(at);let a=d.getUTCFullYear()-b.getUTCFullYear();if(d.getUTCMonth()<b.getUTCMonth()||(d.getUTCMonth()===b.getUTCMonth()&&d.getUTCDate()<b.getUTCDate()))a--;return a;};
 // The host records a KYC decision after checking the person's ID document.
 function setKyc(admin,user,{status,docNumber,birthDate,note}){
  if(!['approved','rejected','pending'].includes(status))throw fail(400,'status: approved, rejected or pending');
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
  return kycOf(user);
 }

 function requestWithdrawal(user,{chain,token:symbol,to,units}){
  const {c,t}=token(chain,symbol);
  if(kycOf(user).status!=='approved')throw fail(403,'Verify your identity (KYC) before your first withdrawal');
  if(typeof to!=='string'||!isAddress(to,{strict:false})||getAddress(to)===zeroAddress)throw fail(400,'Not a valid address');
  const dest=getAddress(to);
  if(owners.has(dest.toLowerCase())||dest===config.hotWallet||Object.values(c.tokens).some(x=>x.address===dest))throw fail(400,'Send to your own wallet, not to a SpinCounter or token address');
  const {min,max,daily}=config.limits;
  if(!Number.isInteger(units)||units<min||units>max)throw fail(400,`Withdraw from ${min} to ${max}`);
  const id=randomBytes(12).toString('hex'),raw=fromUnits(units,t.decimals);
  tx(()=>{
   ensure(user);
   if(q.wOpen.get(user,...OPEN).n)throw fail(409,'You already have a withdrawal in progress');
   if(q.wDay.get(user,now()-DAY).total+units>daily)throw fail(409,`Daily withdrawal limit is ${daily}`);
   if(store.ledger.balance(user)<units)throw fail(409,'Not enough balance');
   credit(user,-units,'withdraw',id);
   q.addW.run(id,user,chain,t.symbol,dest,units,raw.toString(),'requested',now());
  });
  return view(q.w.get(id));
 }
 // The player changes their mind before the host approves.
 function cancelWithdrawal(user,id){
  const w=q.w.get(String(id));
  if(!w||w.user!==user)throw fail(404,'No such withdrawal');
  tx(()=>{if(!q.setStatus.run('cancelled',null,now(),null,w.id,'requested').changes)throw fail(409,'Only a request not yet approved can be cancelled');credit(user,w.units,'withdraw_back',w.id);});
 }
 function approve(admin,id){
  const w=q.w.get(String(id));if(!w)throw fail(404,'No such withdrawal');
  if(kycOf(w.user).status!=='approved')throw fail(409,'The player is not KYC-approved');
  if(!q.setStatus.run('approved',admin,now(),null,w.id,'requested').changes)throw fail(409,'Only a requested withdrawal can be approved');
  log.log('[wallet] withdrawal approved',w.id,'by',admin);
 }
 function reject(admin,id,note){
  const w=q.w.get(String(id));if(!w)throw fail(404,'No such withdrawal');
  tx(()=>{
   const n=q.setStatus.run('rejected',admin,now(),note?String(note).slice(0,300):null,w.id,'requested').changes||q.setStatus.run('rejected',admin,now(),note?String(note).slice(0,300):null,w.id,'approved').changes;
   if(!n)throw fail(409,'Only a withdrawal not yet signed can be rejected');
   credit(w.user,w.units,'withdraw_back',w.id);
  });
 }

 // The signer hands in a signed transaction. It is accepted only if it does
 // exactly what was approved: this token, this amount, this address, this network, from the hot wallet.
 async function acceptSigned(id,signedTx){
  const w=q.w.get(String(id));
  if(!w||w.status!=='approved')throw fail(409,'Not an approved withdrawal');
  if(typeof signedTx!=='string'||!/^0x[0-9a-f]+$/i.test(signedTx)||signedTx.length>4000)throw fail(400,'bad transaction');
  const {c,t}=token(w.chain,w.token);
  let parsed,from,call;
  try{parsed=parseTransaction(signedTx);from=await recoverTransactionAddress({serializedTransaction:signedTx});call=decodeFunctionData({abi:erc20Abi,data:parsed.data});}catch{throw fail(400,'bad transaction')}
  if(parsed.chainId!==c.chainId||getAddress(parsed.to||zeroAddress)!==t.address||(parsed.value??0n)!==0n||getAddress(from)!==config.hotWallet
   ||call.functionName!=='transfer'||getAddress(call.args[0])!==w.to_address||call.args[1]!==BigInt(w.raw))throw fail(400,'The transaction does not match the approved withdrawal');
  const txid=keccak256(signedTx);
  if(!q.setSigned.run(txid,signedTx,w.id).changes)throw fail(409,'Already signed');
  log.log('[wallet] withdrawal signed',w.id,txid);
  return {txid,chain:w.chain};
 }
 const markSent=id=>q.setSent.run(now(),id);
 const markDone=(id,ok,note)=>{q.setDone.run(ok?'confirmed':'failed',now(),note??null,id);log.log('[wallet] withdrawal',ok?'confirmed':'FAILED',id,note||'');};

 const view=w=>w&&({id:w.id,chain:w.chain,token:w.token,to:w.to_address,units:w.units,status:w.status,created:w.created,txid:w.txid,note:w.note,
  explorer:w.txid&&config.chains[w.chain]?.explorer?config.chains[w.chain].explorer+'/tx/'+w.txid:null});
 const depView=d=>({chain:d.chain,token:d.token,txid:d.txid,amount:(Number(d.cents)/100).toFixed(2),units:d.units,at:d.at,
  explorer:config.chains[d.chain]?.explorer?config.chains[d.chain].explorer+'/tx/'+d.txid:null});

 return {
  owners,addressFor,creditDeposit,setKyc,kycOf,requestWithdrawal,cancelWithdrawal,approve,reject,acceptSigned,markSent,markDone,
  inFlight:chain=>q.inFlight.all(chain),
  get:id=>q.w.get(String(id)),
  // for the signer: what it may sign now
  approved:()=>q.wStatus.all('approved',50).map(w=>({id:w.id,chain:w.chain,chainId:config.chains[w.chain].chainId,token:w.token,tokenAddress:config.chains[w.chain].tokens[w.token].address,to:w.to_address,raw:w.raw,units:w.units})),
  // for the sweeper: every deposit address with its index
  addresses:()=>q.allAddr.all().map(r=>({idx:r.idx,address:r.address})),
  player:user=>({address:addressFor(user),kyc:kycOf(user).status,changeCents:q.change.get(user)?.cents??0,
   deposits:q.deposits.all(user,20).map(depView),withdrawals:q.wUser.all(user,20).map(view)}),
  admin:()=>({waiting:q.wStatus.all('requested',100).map(w=>({...view(w),user:w.user,kyc:kycOf(w.user).status})),
   recent:q.wRecent.all(50).map(w=>({...view(w),user:w.user})),kyc:q.kycList.all(50).map(k=>({user:k.user,status:k.status,birthDate:k.birth_date,at:k.at,note:k.note}))}),
 };
}
