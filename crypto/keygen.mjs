// TESTNET ONLY. Makes a fresh deposit seed and hot wallet key and writes them to
// a file OUTSIDE the repository. Prints only what the web server may know:
// the deposit xpub and the hot wallet address.
//
//   node crypto/keygen.mjs C:\Users\me\.spincounter-testnet\wallet.json
//
// For real money, do not use this: make the seed on an offline machine or a
// hardware wallet, give the server only the xpub, and keep the cold wallet apart.
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateMnemonic,english,generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {depositAccount,ACCOUNT_PATH} from './hd.mjs';

const out=process.argv[2];
if(!out){console.error('usage: node crypto/keygen.mjs <path outside the repository>');process.exit(2);}
const file=resolve(out),repo=resolve(fileURLToPath(new URL('..',import.meta.url)));
if(file.toLowerCase().startsWith(repo.toLowerCase()))throw new Error('Write the key file outside the repository');
if(existsSync(file))throw new Error('Refusing to overwrite '+file);

const depositMnemonic=generateMnemonic(english),hotPrivateKey=generatePrivateKey();
const keys={warning:'TESTNET ONLY. Never use these keys with real funds. Never commit this file.',created:new Date().toISOString(),
 depositMnemonic,depositPath:ACCOUNT_PATH+'/0/i',depositXpub:depositAccount(depositMnemonic).xpub,
 hotPrivateKey,hotAddress:privateKeyToAccount(hotPrivateKey).address};
mkdirSync(dirname(file),{recursive:true});
writeFileSync(file,JSON.stringify(keys,null,2)+'\n',{flag:'wx',mode:0o600});
console.log('Wrote',file);
console.log('DEPOSIT_XPUB='+keys.depositXpub);
console.log('HOT_WALLET_ADDRESS='+keys.hotAddress);
