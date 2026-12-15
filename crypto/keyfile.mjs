// The key file, encrypted at rest. The secrets (deposit seed words, hot wallet
// key) are sealed with AES-256-GCM under a key made from a passphrase with
// scrypt; the public parts (xpubs, hot wallet public key and addresses) stay
// readable, and are bound to the secrets, so they cannot be swapped unnoticed.
//
// The passphrase is read from WALLET_PASSPHRASE_FILE (a file, or /dev/stdin),
// else $CREDENTIALS_DIRECTORY/passphrase (systemd LoadCredential), else
// WALLET_PASSPHRASE. On the signer server it is never stored on disk: after a
// reboot, `spincounter-signer unlock` asks for it again.
//
//   node crypto/keyfile.mjs encrypt <file>   turn a plain key file into an encrypted one
//   node crypto/keyfile.mjs public <file>    what the website needs (no passphrase)
//   node crypto/keyfile.mjs backup <file>    the words and the hot key, to write on paper
//   node crypto/keyfile.mjs check <file>     exit 0 if the passphrase opens the file
import {createCipheriv,createDecipheriv,randomBytes,scryptSync} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const FORMAT='spincounter-key-v1';
const SECRET=['depositMnemonic','hotPrivateKey'];
// scrypt N=2^17, r=8: about 128 MB and a few hundred ms per open
const KDF={N:2**17,r:8,p:1};
export const MIN_PASSPHRASE=12;

const b64=b=>Buffer.from(b).toString('base64');
const derive=(passphrase,salt,{N,r,p})=>scryptSync(String(passphrase).normalize('NFKC'),salt,32,{N,r,p,maxmem:256*1024*1024});
const publicPart=k=>Object.fromEntries(Object.entries(k).filter(([n])=>!SECRET.includes(n)));

export const isEncrypted=k=>k?.format===FORMAT;

export function encryptKeys(keys,passphrase,{kdf=KDF}={}){
 if(String(passphrase||'').length<MIN_PASSPHRASE)throw new Error(`The passphrase must be at least ${MIN_PASSPHRASE} characters`);
 const pub=publicPart(keys),secret=Object.fromEntries(SECRET.map(n=>[n,keys[n]]));
 if(!secret.hotPrivateKey||!secret.depositMnemonic)throw new Error('key file has no hotPrivateKey or depositMnemonic');
 const salt=randomBytes(16),iv=randomBytes(12),key=derive(passphrase,salt,kdf);
 const c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(JSON.stringify(pub)));
 const data=Buffer.concat([c.update(JSON.stringify(secret),'utf8'),c.final()]);
 return {format:FORMAT,kdf:{name:'scrypt',...kdf,salt:b64(salt)},cipher:{name:'aes-256-gcm',iv:b64(iv),tag:b64(c.getAuthTag()),data:b64(data)},public:pub};
}

export function decryptKeys(file,passphrase){
 if(!isEncrypted(file))throw new Error('not an encrypted key file');
 const {kdf,cipher}=file;
 if(kdf?.name!=='scrypt'||cipher?.name!=='aes-256-gcm')throw new Error('unknown key file encryption');
 const key=derive(passphrase,Buffer.from(kdf.salt,'base64'),kdf);
 const d=createDecipheriv('aes-256-gcm',key,Buffer.from(cipher.iv,'base64'));
 d.setAAD(Buffer.from(JSON.stringify(file.public)));d.setAuthTag(Buffer.from(cipher.tag,'base64'));
 let secret;
 try{secret=JSON.parse(Buffer.concat([d.update(Buffer.from(cipher.data,'base64')),d.final()]).toString('utf8'));}
 catch{throw new Error('Wrong passphrase, or the key file was changed')}
 return {...file.public,...secret};
}

const clean=s=>s.replace(/^\uFEFF/,'').replace(/\r?\n$/,'');
export function readPassphrase(env=process.env){
 const file=env.WALLET_PASSPHRASE_FILE||(env.CREDENTIALS_DIRECTORY?join(env.CREDENTIALS_DIRECTORY,'passphrase'):'');
 if(file){
  // standard input: the passphrase never appears on a command line or in the environment
  // A byte-order mark is never part of a passphrase: Windows PowerShell puts one in front of
  // what it pipes to node (and Notepad in front of a file); left in, the same passphrase
  // typed anywhere else would not open the file.
  if(['/dev/stdin','/proc/self/fd/0','-'].includes(file))return clean(readFileSync(0,'utf8'));
  if(!existsSync(file))throw new Error('The key file is locked: no passphrase at '+file+'. Run: spincounter-signer unlock');
  return clean(readFileSync(file,'utf8'));
 }
 if(env.WALLET_PASSPHRASE)return env.WALLET_PASSPHRASE;
 throw new Error('The key file is encrypted: set WALLET_PASSPHRASE_FILE (or run under spincounter-signer, which passes it in)');
}

// -> the key file's contents. Encrypted files are opened with the passphrase;
// plain ones are refused unless allowPlain (local tests only).
export function openKeyFile(path,{env=process.env,allowPlain=env.ALLOW_PLAIN_KEY_FILE==='yes'}={}){
 if(!path)throw new Error('Set WALLET_FILE to the key file made by crypto/keygen.mjs (kept outside the repository)');
 const raw=JSON.parse(readFileSync(path,'utf8'));
 if(isEncrypted(raw))return decryptKeys(raw,readPassphrase(env));
 if(!allowPlain)throw new Error(`${path} is not encrypted. Encrypt it: WALLET_PASSPHRASE_FILE=/dev/stdin node crypto/keyfile.mjs encrypt ${path}`);
 return raw;
}
export const publicOfKeyFile=path=>{const raw=JSON.parse(readFileSync(path,'utf8'));return isEncrypted(raw)?raw.public:publicPart(raw);};

// write next to the old file, then replace it, so a crash never leaves half a key file
export function writeKeyFile(path,content,{replace=false}={}){
 if(!replace&&existsSync(path))throw new Error('Refusing to overwrite '+path);
 const tmp=path+'.new';
 writeFileSync(tmp,JSON.stringify(content,null,2)+'\n',{flag:'w',mode:0o600});
 renameSync(tmp,path);
}

if(process.argv[1]&&resolve(fileURLToPath(import.meta.url))===resolve(process.argv[1])){
 const [cmd,path]=process.argv.slice(2);
 const usage=()=>{console.error('usage: node crypto/keyfile.mjs encrypt|public|backup|check <key file>');process.exit(2);};
 if(!path)usage();
 if(cmd==='encrypt'){
  const raw=JSON.parse(readFileSync(path,'utf8'));
  if(isEncrypted(raw)){console.log('Already encrypted:',path);process.exit(0);}
  // check the sealed file opens with the same passphrase before replacing the plain one
  const pp=readPassphrase(),enc=encryptKeys(raw,pp);decryptKeys(enc,pp);
  writeKeyFile(path,enc,{replace:true});
  console.log('Encrypted',path);
 }else if(cmd==='public'){
  const k=publicOfKeyFile(path);
  console.log('\nFor the website settings (public, safe to copy):');
  console.log('HOT_WALLET_PUBKEY='+k.hotPublicKey);
  for(const [env,x] of Object.entries(k.xpubs||{}))console.log(env+'='+x);
  console.log('\nHot wallet addresses (send the float here; on TRON also 100-200 TRX for fees):');
  for(const [net,a] of Object.entries(k.hotAddresses||{}))console.log('  '+net.padEnd(12)+' '+a);
  if(k.network)console.log('\nKey file network: '+k.network);
 }else if(cmd==='backup'){
  const k=openKeyFile(path);
  const w=k.depositMnemonic.split(' ');
  console.log('\nDeposit seed, '+w.length+' words:');
  for(let i=0;i<w.length;i+=4)console.log('  '+w.slice(i,i+4).map((x,j)=>String(i+j+1).padStart(2)+'. '+x.padEnd(9)).join('  '));
  console.log('\nHot wallet key (not part of the words), 64 characters in groups of 4:');
  console.log('  '+k.hotPrivateKey.slice(2).match(/.{4}/g).join(' '));
 }else if(cmd==='check'){
  openKeyFile(path);console.log('The passphrase opens',path);
 }else usage();
}
