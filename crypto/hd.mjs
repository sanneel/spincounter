// HD wallet helpers. The web server only ever calls depositAddresses(xpub):
// public derivation, no private key. The seed and private keys are used only by
// the offline tools (keygen, sweeper, signer), never by server.mjs.
import {ECDH,pbkdf2Sync} from 'node:crypto';
import {HDKey,publicKeyToAddress} from 'viem/accounts';
import {utxoAddress} from './utxo.mjs';
import {tronAddress} from './tron.mjs';

export const ACCOUNT_PATH="m/44'/60'/0'";

// BIP-32 public keys are compressed (33 bytes); an Ethereum address hashes the uncompressed point.
const addressOf=compressed=>publicKeyToAddress('0x'+ECDH.convertKey(Buffer.from(compressed),'secp256k1',undefined,'hex','uncompressed'));

// xpub at m/44'/60'/0' -> i => address at m/44'/60'/0'/0/i
export function depositAddresses(xpub){
 const account=HDKey.fromExtendedKey(xpub);
 if(account.privateKey)throw new Error('DEPOSIT_XPUB is a private key. Give the web server the xpub only');
 if(account.depth!==3)throw new Error('DEPOSIT_XPUB must be the account-level key (m/44\'/60\'/0\'), depth 3');
 const external=account.deriveChild(0);
 return index=>{
  if(!Number.isInteger(index)||index<0||index>=2**31)throw new Error('bad address index');
  return addressOf(external.deriveChild(index).publicKey);
 };
}

// The address a public key (33 bytes, compressed) has on this network.
export function addressOfKey(publicKey,chain){
 const family=chain.family||'evm';
 if(family==='evm')return addressOf(publicKey);
 if(family==='utxo')return utxoAddress(publicKey,chain);
 if(family==='tron')return tronAddress(publicKey);
 throw new Error('unknown family '+family);
}
// Deposit addresses of a utxo or tron network from its account xpub (chain.path), public derivation only.
export function chainAddresses(xpub,chain){
 if((chain.family||'evm')==='evm')return depositAddresses(xpub);
 const account=HDKey.fromExtendedKey(xpub);
 if(account.privateKey)throw new Error(`${chain.xpubEnv} is a private key. Give the web server the xpub only`);
 if(account.depth!==3)throw new Error(`${chain.xpubEnv} must be the account-level key (${chain.path}), depth 3`);
 const external=account.deriveChild(0);
 return index=>{
  if(!Number.isInteger(index)||index<0||index>=2**31)throw new Error('bad address index');
  return addressOfKey(external.deriveChild(index).publicKey,chain);
 };
}

// BIP-39 seed from a mnemonic (the standard PBKDF2 recipe; no passphrase).
export const seedOf=mnemonic=>pbkdf2Sync(Buffer.from(mnemonic.normalize('NFKD'),'utf8'),Buffer.from('mnemonic','utf8'),2048,64,'sha512');

// Offline tools only: the account key from the deposit mnemonic.
// path: the account path of the network (ACCOUNT_PATH for EVM, chains.json path for the others).
export function depositAccount(mnemonic,path=ACCOUNT_PATH){
 const account=HDKey.fromMasterSeed(seedOf(mnemonic)).derive(path);
 return {xpub:account.publicExtendedKey,
  // the HD node of deposit address i: {privateKey, publicKey} as bytes
  node:index=>account.deriveChild(0).deriveChild(index),
  // private key of deposit address i, for sweeping
  key:index=>'0x'+Buffer.from(account.deriveChild(0).deriveChild(index).privateKey).toString('hex')};
}
