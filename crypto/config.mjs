// Crypto payments settings, read once at start. A bad setting stops the server
// rather than taking money in a half-configured state.
//
// The web server holds no private key. It knows:
//  - DEPOSIT_XPUB: the extended PUBLIC key of the deposit wallet (account level,
//    m/44'/60'/0'). Player i's deposit address is m/44'/60'/0'/0/i.
//  - HOT_WALLET_ADDRESS: the address that pays withdrawals. Its key lives only
//    with the signer (crypto/signer.mjs), on another machine or process.
//  - SIGNER_TOKEN: the shared secret the signer uses to fetch approved withdrawals.
import {readFileSync} from 'node:fs';
import {isAddress,getAddress} from 'viem';

export const PRESETS=JSON.parse(readFileSync(new URL('./chains.json',import.meta.url),'utf8'));
const int=(env,key,dflt,min,max)=>{
 const v=env[key]===undefined||env[key]===''?dflt:Number(env[key]);
 if(!Number.isInteger(v)||v<min||v>max)throw new Error(`${key} must be a whole number from ${min} to ${max}`);
 return v;
};

// null = crypto payments off (the default: test points only).
export function parseCryptoConfig(env){
 if(env.CRYPTO_PAYMENTS!=='on')return null;
 const keys=String(env.CRYPTO_CHAINS||'').split(/[ ,]+/).filter(Boolean);
 if(!keys.length)throw new Error('CRYPTO_CHAINS must name at least one network from crypto/chains.json');
 const chains={};
 for(const key of keys){
  const p=PRESETS[key];
  if(!p||key==='help')throw new Error('Unknown network in CRYPTO_CHAINS: '+key);
  const rpc=env['RPC_URL_'+key.replace(/[A-Z]/g,c=>'_'+c).toUpperCase()]||p.rpc;
  if(!/^https:\/\//.test(rpc))throw new Error(`RPC for ${key} must be an https URL`);
  const tokens={};
  for(const [symbol,t] of Object.entries(p.tokens)){
   if(!isAddress(t.address))throw new Error(`chains.json: bad ${symbol} address on ${key}`);
   tokens[symbol]={symbol,address:getAddress(t.address),decimals:t.decimals};
  }
  chains[key]={key,name:p.name,chainId:p.chainId,testnet:Boolean(p.testnet),rpc,confirmations:p.confirmations??0,finality:p.finality||null,
   logRange:p.logRange||1000,explorer:p.explorer||null,startBlock:env['START_BLOCK_'+key.replace(/[A-Z]/g,c=>'_'+c).toUpperCase()]??null,tokens};
 }
 const testnet=Object.values(chains).every(c=>c.testnet);
 if(!testnet&&Object.values(chains).some(c=>c.testnet))throw new Error('CRYPTO_CHAINS mixes test and real networks');
 if(!testnet&&env.CRYPTO_MAINNET!=='yes')throw new Error('Real networks need CRYPTO_MAINNET=yes, set on purpose');
 if(!testnet&&(env.PROVIDER_MODE||'mock')==='mock')throw new Error('Real money cannot run with PROVIDER_MODE=mock: the host could pick the winners');
 if(!testnet&&env.LOCAL_TEST_LOGIN==='yes')throw new Error('Real money cannot run with LOCAL_TEST_LOGIN');
 if(!env.ADMIN_STEAMID)throw new Error('Crypto payments need ADMIN_STEAMID: the first person to sign in must not become the one who approves withdrawals');
 const xpub=String(env.DEPOSIT_XPUB||'');
 if(!/^[xt]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/.test(xpub))throw new Error('DEPOSIT_XPUB must be an extended public key (xpub...). Never put a private key (xprv) on the web server');
 const hot=String(env.HOT_WALLET_ADDRESS||'');
 if(!isAddress(hot))throw new Error('HOT_WALLET_ADDRESS must be an address (0x...)');
 const signerToken=String(env.SIGNER_TOKEN||'');
 if(signerToken.length<32)throw new Error('SIGNER_TOKEN must be at least 32 characters');
 // 1 balance unit is worth unitCents cents. The lobby counts whole dollars today, so 100.
 if(!testnet&&String(env.KYC_SALT||'').length<16)throw new Error('Real money needs KYC_SALT (16+ characters)');
 const unitCents=int(env,'CRYPTO_UNIT_CENTS',100,1,100);
 const min=int(env,'WITHDRAW_MIN',10,1,1e7), max=int(env,'WITHDRAW_MAX',500,1,1e7), daily=int(env,'WITHDRAW_DAILY_MAX',1000,1,1e8);
 if(min>max||max>daily)throw new Error('Need WITHDRAW_MIN <= WITHDRAW_MAX <= WITHDRAW_DAILY_MAX');
 return {chains,testnet,xpub,hotWallet:getAddress(hot),signerToken,unitCents,limits:{min,max,daily},
  coldWallet:env.COLD_WALLET_ADDRESS&&isAddress(env.COLD_WALLET_ADDRESS)?getAddress(env.COLD_WALLET_ADDRESS):null,
  // Anyone may hold only one account: KYC document numbers are kept as salted hashes, unique.
  kycSalt:String(env.KYC_SALT||''),
  pollMs:int(env,'CRYPTO_POLL_SECONDS',15,3,600)*1000};
}
