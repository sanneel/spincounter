// Authenticator codes (TOTP, RFC 6238) for the back office: the 6-digit code from
// Google Authenticator, Authy or 1Password. 30-second steps, HMAC-SHA1, as every app expects.
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS=30;

export function base32Encode(buf){
 let bits=0,value=0,out='';
 for(const byte of buf){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=ALPHABET[(value>>>(bits-5))&31];bits-=5;}}
 if(bits>0)out+=ALPHABET[(value<<(5-bits))&31];
 return out;
}
export function base32Decode(text){
 const clean=String(text||'').toUpperCase().replace(/[\s=-]/g,'');
 if(!clean||/[^A-Z2-7]/.test(clean))return null;
 let bits=0,value=0;const out=[];
 for(const ch of clean){value=(value<<5)|ALPHABET.indexOf(ch);bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}
 return Buffer.from(out);
}

// The secret from ADMIN_TOTP_SECRET: base32, at least 128 bits (the setup script makes 160).
export function parseSecret(text){
 const key=base32Decode(text);
 if(!key||key.length<16)throw new Error('ADMIN_TOTP_SECRET must be a base32 key of at least 26 characters: make one with node admin-totp.mjs');
 return key;
}
export const newSecret=()=>base32Encode(randomBytes(20));

export function codeAt(key,counter){
 const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter));
 const h=createHmac('sha1',key).update(msg).digest(),o=h[h.length-1]&15;
 return String((h.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,'0');
}
export const counterAt=ms=>Math.floor(ms/1000/STEP_SECONDS);

// The step the code belongs to (now, or one step either side for a slow phone clock), or null.
// `after`: the last step already used, so a code cannot be used twice.
export function verify(key,code,{now=Date.now(),window=1,after=-1}={}){
 const given=String(code||'').replace(/\s/g,'');
 if(!/^\d{6}$/.test(given))return null;
 const c=counterAt(now);
 for(let i=-window;i<=window;i++){
  const n=c+i;if(n<=after)continue;
  if(timingSafeEqual(Buffer.from(codeAt(key,n)),Buffer.from(given)))return n;
 }
 return null;
}

export const otpauthUri=(secret,{issuer='SpinCounter',account='back office'}={})=>
 'otpauth://totp/'+encodeURIComponent(issuer+':'+account)+'?secret='+secret+'&issuer='+encodeURIComponent(issuer)+'&algorithm=SHA1&digits=6&period='+STEP_SECONDS;
