import {pathToFileURL} from 'node:url';
const api='https://dathost.com/api/0.1';
const safeId=/^[A-Za-z0-9_-]{1,128}$/;
export async function preflight(env=process.env,fetcher=fetch){
 const {DATHOST_EMAIL:email,DATHOST_PASSWORD:password}=env;
 if(!email||email.includes(':')||!password)throw Error('Set DATHOST_EMAIL and DATHOST_PASSWORD as secrets first.');
 const ids=[env.DATHOST_SERVER_1_ID,env.DATHOST_SERVER_2_ID].filter(Boolean);
 if(!ids.length||new Set(ids).size!==ids.length||!ids.every(x=>safeId.test(x)))throw Error('Supply one or two distinct dedicated server IDs.');
 const authorization='Basic '+Buffer.from(email+':'+password).toString('base64');
 return Promise.all(ids.map(async (id,i)=>{
  const got=await fetcher(api+'/game-servers/'+encodeURIComponent(id),{method:'GET',headers:{Authorization:authorization,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!got.ok)throw Error('DatHost slot '+(i+1)+' returned HTTP '+got.status);
  const d=await got.json();
  if(d.id!==id||!['cs2','csgo'].includes(d.game)||!d.cs2_settings)throw Error('Slot '+(i+1)+' is not a verified CS2 server.');
  const settings=d.cs2_settings;
  return {slot:i+1,game:'CS2',online:d.on===true,booting:d.booting===true,stopped:d.on===false&&d.booting===false,
   location:typeof d.location==='string'?d.location:null,slots:Number.isInteger(settings.slots)?settings.slots:null,
   autostop:typeof d.autostop==='boolean'?d.autostop:null,metamod:typeof settings.enable_metamod==='boolean'?settings.enable_metamod:null,
   matchzy:'Verify in DatHost console with css_plugins list'};
 }));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{console.log(JSON.stringify(await preflight(),null,2));}
 catch(e){console.error(e.message);process.exitCode=1;}
}
