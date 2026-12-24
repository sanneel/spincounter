export const net=(pot,d)=>pot-Math.floor(pot*d.cut/100);
export const CHECK=`const seed="PASTE THE SEED", id="tiger", size=100000;
const text=new TextEncoder();
const key=await crypto.subtle.importKey("raw",text.encode(seed),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,text.encode(id)));
console.log([...bytes.slice(0,6)].reduce((n,b)=>n*256+b,0)%size);`;
export const SETUP=`bot_quota 0; bot_kick; mp_autoteambalance 0; mp_limitteams 0
mp_freezetime 2; mp_round_restart_delay 2
mp_free_armor 2; mp_t_default_primary weapon_ak47; mp_ct_default_primary weapon_ak47
mp_maxrounds 16; mp_overtime_enable 1
mp_warmup_end; mp_restartgame 1`;
