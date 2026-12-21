// Players see each other under a key instead of a SteamID64: the ID encrypted with a secret kept in the database.
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {isBotId} from './tables.mjs';

export function makePlayerKeys(store){
 if(!store.meta('player_key'))store.setMeta('player_key',randomBytes(32).toString('hex'));
 const secret=Buffer.from(store.meta('player_key'),'hex'),known=new Map();
 function keyOf(id){
  if(!/^\d{17}$/.test(id)||isBotId(id))return null;
  if(known.has(id))return known.get(id);
  const block=Buffer.alloc(16);block.writeBigUInt64BE(BigInt(id),8);
  const c=createCipheriv('aes-256-ecb',secret,null).setAutoPadding(false),key=Buffer.concat([c.update(block),c.final()]).toString('base64url');
  if(known.size>50000)known.clear();
  known.set(id,key);return key;
 }
 // null for anything this server did not make: the first half of the block has to come back as zeros
 function idOf(key){
  if(!/^[\w-]{22}$/.test(key))return null;
  const d=createDecipheriv('aes-256-ecb',secret,null).setAutoPadding(false),block=Buffer.concat([d.update(Buffer.from(key,'base64url')),d.final()]);
  return block.readBigUInt64BE(0)===0n?String(block.readBigUInt64BE(8)):null;
 }
 return {keyOf,idOf};
}
