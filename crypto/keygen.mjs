// Makes a fresh deposit seed and hot wallet key and writes them to a file
// OUTSIDE the repository. Prints only what the web server may know:
// the deposit xpubs (EVM and one per BTC/LTC/TRON path in chains.json), the hot
// wallet address and its public key.
//
//   node crypto/keygen.mjs C:\Users\me\.spincounter-testnet\wallet.json
//
// For real money, run it with CRYPTO_MAINNET=yes on the signer machine itself, so
// the file never travels (deploy/signer/setup.sh keygen does this). Never on the
// web server: it gets only the xpubs and the hot wallet's public key. The cold
// wallet is a hardware wallet with its own seed, kept apart from all of this.
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateMnemonic,english,generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {depositAccount,ACCOUNT_PATH,addressOfKey} from './hd.mjs';
import {PRESETS} from './config.mjs';
import {compressedOf} from './tron.mjs';

const out=process.argv[2];
if(!out){console.error('usage: node crypto/keygen.mjs <path outside the repository>');process.exit(2);}
const file=resolve(out),repo=resolve(fileURLToPath(new URL('..',import.meta.url)));
if(file.toLowerCase().startsWith(repo.toLowerCase()))throw new Error('Write the key file outside the repository');
if(existsSync(file))throw new Error('Refusing to overwrite '+file);

const depositMnemonic=generateMnemonic(english),hotPrivateKey=generatePrivateKey();
const hotPub=compressedOf(hotPrivateKey);
// one xpub per xpubEnv (BTC, LTC, TRON; mainnet and testnet paths differ)
const xpubs={},hotAddresses={};
for(const [key,p] of Object.entries(PRESETS)){
 if(key==='help'||!p.family||p.family==='evm')continue;
 xpubs[p.xpubEnv]??=depositAccount(depositMnemonic,p.path).xpub;
 hotAddresses[key]=addressOfKey(hotPub,{...p,key});
}
const real=process.env.CRYPTO_MAINNET==='yes';
const keys={warning:real?'REAL FUNDS. Keep this file only on the signer machine. Back up depositMnemonic AND hotPrivateKey on paper: the hot key is not part of the words. Never commit this file or paste it anywhere.'
  :'TESTNET ONLY. Never use these keys with real funds. Never commit this file.',created:new Date().toISOString(),
 depositMnemonic,depositPath:ACCOUNT_PATH+'/0/i',depositXpub:depositAccount(depositMnemonic).xpub,xpubs,
 hotPrivateKey,hotAddress:privateKeyToAccount(hotPrivateKey).address,hotPublicKey:Buffer.from(hotPub).toString('hex'),hotAddresses};
mkdirSync(dirname(file),{recursive:true});
writeFileSync(file,JSON.stringify(keys,null,2)+'\n',{flag:'wx',mode:0o600});
console.log('Wrote',file);
console.log('DEPOSIT_XPUB='+keys.depositXpub);
console.log('HOT_WALLET_ADDRESS='+keys.hotAddress);
console.log('HOT_WALLET_PUBKEY='+keys.hotPublicKey);
for(const [env,x] of Object.entries(xpubs))console.log(env+'='+x);
console.log('Hot wallet on each network (fund the ones you use):');
for(const [key,a] of Object.entries(hotAddresses))console.log('  '+key+': '+a);
