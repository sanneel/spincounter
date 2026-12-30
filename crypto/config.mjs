// Crypto payments settings, read once at start. A bad setting stops the server
// rather than taking money in a half-configured state.
//
// The web server holds no private key. It knows:
//  - DEPOSIT_XPUB: the extended PUBLIC key of the deposit wallet (account level,
//    m/44'/60'/0'). Player i's deposit address is m/44'/60'/0'/0/i.
//  - HOT_WALLET_ADDRESS: the address that pays withdrawals. Its key lives only
//    with the signer (crypto/signer.mjs), on another machine or process.
//  - For BTC, LTC and TRON: one xpub per network (chains.json xpubEnv, e.g.
//    DEPOSIT_XPUB_BTC) and HOT_WALLET_PUBKEY, the hot key's PUBLIC key, from which
//    the server works out the hot wallet address on each network.
//  - SIGNER_TOKEN: the shared secret the signer uses to fetch approved withdrawals.
import {readFileSync} from 'node:fs';
import {isAddress,getAddress} from 'viem';
import {addressOfKey} from './hd.mjs';
import {isTronAddress} from './tron.mjs';
import {NETWORKS} from './utxo.mjs';
import {parseFixedPrices} from './prices.mjs';

export const PRESETS=JSON.parse(readFileSync(new URL('./chains.json',import.meta.url),'utf8'));
const int=(env,key,dflt,min,max)=>{
 const v=env[key]===undefined||env[key]===''?dflt:Number(env[key]);
 if(!Number.isInteger(v)||v<min||v>max)throw new Error(`${key} must be a whole number from ${min} to ${max}`);
 return v;
};

// RPC_URL_<KEY>, START_BLOCK_<KEY>: baseSepolia -> BASE_SEPOLIA, btcTestnet4 -> BTC_TESTNET4
export const envName=key=>key.replace(/[A-Z]/g,c=>'_'+c).toUpperCase();

// null = crypto payments off (the default: test points only).
export function parseCryptoConfig(env){
 if(env.CRYPTO_PAYMENTS!=='on')return null;
 const keys=String(env.CRYPTO_CHAINS||'').split(/[ ,]+/).filter(Boolean);
 if(!keys.length)throw new Error('CRYPTO_CHAINS must name at least one network from crypto/chains.json');
 const chains={};
 for(const key of keys){
  const p=PRESETS[key];
  if(!p||key==='help')throw new Error('Unknown network in CRYPTO_CHAINS: '+key);
  const envKey=envName(key),family=p.family||'evm';
  const rpc=env['RPC_URL_'+envKey]||p.rpc;
  if(!/^https:\/\//.test(rpc))throw new Error(`RPC for ${key} must be an https URL`);
  const tokens={};
  for(const [symbol,t] of Object.entries(p.tokens)){
   if(family==='evm'){if(!isAddress(t.address))throw new Error(`chains.json: bad ${symbol} address on ${key}`);tokens[symbol]={symbol,address:getAddress(t.address),decimals:t.decimals};}
   else if(family==='tron'){if(!isTronAddress(t.address))throw new Error(`chains.json: bad ${symbol} address on ${key}`);tokens[symbol]={symbol,address:t.address,decimals:t.decimals};}
   else tokens[symbol]={symbol,address:null,decimals:t.decimals,price:t.price||null};
  }
  const c={key,family,name:p.name,chainId:p.chainId??null,testnet:Boolean(p.testnet),rpc,confirmations:p.confirmations??0,finality:p.finality||null,
   logRange:p.logRange||1000,explorer:p.explorer||null,txPath:p.txPath||'/tx/',startBlock:env['START_BLOCK_'+envKey]??null,tokens,
   withdrawFee:p.withdrawFee??0,genesis:p.genesis||null,coin:p.coin||null,net:p.net||null,path:p.path||null,xpubEnv:p.xpubEnv||null,
   maxFeeRate:p.maxFeeRate??null,maxFeeSats:p.maxFeeSats??null,feeLimitSun:p.feeLimitSun??null,sweepMin:p.sweepMin??null,sweepTrx:p.sweepTrx??null,
   // where the deposit addresses come from: all EVM networks share one
   addrKey:family==='evm'?'evm':key};
  if(!['evm','utxo','tron'].includes(family))throw new Error(`chains.json: ${key} has unknown family ${family}`);
  if(!Number.isInteger(c.withdrawFee)||c.withdrawFee<0)throw new Error(`chains.json: withdrawFee on ${key} must be a whole number of S$`);
  if(family==='utxo'&&(!NETWORKS[c.net]||!/^[0-9a-f]{64}$/.test(c.genesis||'')||!c.coin||!(c.maxFeeSats>0)||!(c.maxFeeRate>0)))throw new Error(`chains.json: ${key} needs net, genesis, coin, maxFeeRate and maxFeeSats`);
  if(family==='tron'&&(!/^[0-9a-f]{64}$/.test(c.genesis||'')||!(c.feeLimitSun>0)))throw new Error(`chains.json: ${key} needs genesis and feeLimitSun`);
  chains[key]=c;
 }
 const families=new Set(Object.values(chains).map(c=>c.family));
 const testnet=Object.values(chains).every(c=>c.testnet);
 if(!testnet&&Object.values(chains).some(c=>c.testnet))throw new Error('CRYPTO_CHAINS mixes test and real networks');
 if(!testnet&&env.CRYPTO_MAINNET!=='yes')throw new Error('Real networks need CRYPTO_MAINNET=yes, set on purpose');
 if(!testnet&&(env.PROVIDER_MODE||'mock')==='mock')throw new Error('Real money cannot run with PROVIDER_MODE=mock: the host could pick the winners');
 if(!testnet&&env.LOCAL_TEST_LOGIN==='yes')throw new Error('Real money cannot run with LOCAL_TEST_LOGIN');
 if(!env.ADMIN_STEAMID)throw new Error('Crypto payments need ADMIN_STEAMID: the first person to sign in must not become the one who approves withdrawals');
 const isXpub=x=>/^[xt]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/.test(x);
 const xpub=String(env.DEPOSIT_XPUB||'');
 if(families.has('evm')&&!isXpub(xpub))throw new Error('DEPOSIT_XPUB must be an extended public key (xpub...). Never put a private key (xprv) on the web server');
 const hot=String(env.HOT_WALLET_ADDRESS||'');
 if(families.has('evm')&&!isAddress(hot))throw new Error('HOT_WALLET_ADDRESS must be an address (0x...)');
 const hotPub=String(env.HOT_WALLET_PUBKEY||'').replace(/^0x/,'').toLowerCase();
 const nonEvm=Object.values(chains).filter(c=>c.family!=='evm');
 if(nonEvm.length&&!/^0[23][0-9a-f]{64}$/.test(hotPub))throw new Error("HOT_WALLET_PUBKEY must be the hot key's compressed public key (66 hex characters, from keygen.mjs). Never the private key");
 const hotPubBytes=hotPub?new Uint8Array(Buffer.from(hotPub,'hex')):null;
 if(hotPubBytes&&families.has('evm')&&addressOfKey(hotPubBytes,{family:'evm'})!==getAddress(hot))throw new Error('HOT_WALLET_PUBKEY is not the key of HOT_WALLET_ADDRESS');
 for(const c of Object.values(chains)){
  if(c.family==='evm'){c.xpub=xpub;c.hot=getAddress(hot);continue;}
  c.xpub=String(env[c.xpubEnv]||'');
  if(!isXpub(c.xpub))throw new Error(`${c.xpubEnv} must be the extended public key (xpub...) at ${c.path} for ${c.key}, from keygen.mjs. Never a private key`);
  c.hot=addressOfKey(hotPubBytes,c);
 }
 const priced=[...new Set(Object.values(chains).flatMap(c=>Object.values(c.tokens).map(t=>t.price).filter(Boolean)))];
 const fixedPrices=parseFixedPrices(env.CRYPTO_TEST_PRICES);
 if(fixedPrices&&!testnet)throw new Error('CRYPTO_TEST_PRICES is for test networks only');
 for(const coin of priced)if(fixedPrices&&!fixedPrices[coin])throw new Error('CRYPTO_TEST_PRICES has no price for '+coin);
 const signerToken=String(env.SIGNER_TOKEN||'');
 if(signerToken.length<32)throw new Error('SIGNER_TOKEN must be at least 32 characters');
 // 1 balance unit is worth unitCents cents. The lobby counts whole dollars today, so 100.
 if(!testnet&&String(env.KYC_SALT||'').length<16)throw new Error('Real money needs KYC_SALT (16+ characters)');
 const unitCents=int(env,'CRYPTO_UNIT_CENTS',100,1,100);
 const min=int(env,'WITHDRAW_MIN',10,1,1e7), max=int(env,'WITHDRAW_MAX',500,1,1e7), daily=int(env,'WITHDRAW_DAILY_MAX',1000,1,1e8);
 if(min>max||max>daily)throw new Error('Need WITHDRAW_MIN <= WITHDRAW_MAX <= WITHDRAW_DAILY_MAX');
 const withdrawals=env.CRYPTO_WITHDRAWALS_ENABLED||'false';
 if(!['true','false'].includes(withdrawals))throw new Error('CRYPTO_WITHDRAWALS_ENABLED must be true or false');
 // Withdrawals up to AUTO_APPROVE_MAX S$ are approved without the host, while all
 // auto-approved ones in the last 24 hours stay within AUTO_APPROVE_DAILY. Larger
 // ones wait for the host. 0 (the default) = the host approves every withdrawal.
 const autoMax=int(env,'AUTO_APPROVE_MAX',0,0,1e7),autoDaily=int(env,'AUTO_APPROVE_DAILY',200,0,1e8);
 if(autoMax>autoDaily)throw new Error('Need AUTO_APPROVE_MAX <= AUTO_APPROVE_DAILY');
 return {chains,testnet,xpub,hotWallet:families.has('evm')?getAddress(hot):null,signerToken,unitCents,withdrawals:withdrawals==='true',limits:{min,max,daily,auto:autoMax},autoApprove:{max:autoMax,daily:autoDaily},priced,fixedPrices,
  scanBatch:int(env,'CRYPTO_SCAN_BATCH',25,1,1000),
  coldWallet:env.COLD_WALLET_ADDRESS&&isAddress(env.COLD_WALLET_ADDRESS)?getAddress(env.COLD_WALLET_ADDRESS):null,
  // Anyone may hold only one account: KYC document numbers are kept as salted hashes, unique.
  kycSalt:String(env.KYC_SALT||''),
  // A player may withdraw this many S$ in total without KYC; above it, or once the
  // host flags them, they need it. 0 = KYC before the first withdrawal.
  kycThreshold:int(env,'KYC_THRESHOLD',2000,0,1e9),
  pollMs:int(env,'CRYPTO_POLL_SECONDS',15,3,600)*1000};
}
