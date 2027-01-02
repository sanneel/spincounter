// A local demo of cups with made-up players: node cups-demo.mjs, then open the address it prints.
// Nothing leaves this computer: the game server, the players and the money are made up, and the database is a new temporary file each time.
import {createServer} from 'node:http';
import {rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
import {build} from './server.mjs';
import {openStore} from './store.mjs';
import {makeLobby,parseMapPool} from './tables.mjs';
import {makeCups,berlinDay,berlinClock} from './cups.mjs';
import {DEMO_NAMES} from './demo.mjs';

const PORT=Number(process.env.PORT||4100),MIN=60e3,DAY=24*60*MIN,quiet={log(){},error:console.error,warn(){}};
const origin='http://127.0.0.1:'+PORT,file=join(tmpdir(),'spincounter-cups-demo-'+PORT+'.db');
for(const end of ['','-wal','-shm'])rmSync(file+end,{force:true});
const HOST='76561198000000101',ME='76561198000000102',CREATOR='76561198000000103',OTHER='76561198000000104';
const names=[...DEMO_NAMES,'vano_b','sopo.hs','kaxa_awp','elene.t','zaza_1g','nutsa.ct','temo_rush','ilia.wall','maka_p','gega_ak'],FAKE=names.map((_,i)=>String(76561198000000201n+BigInt(i)));
const pick=list=>list[randomInt(list.length)],some=(list,n)=>{const a=[...list],out=[];while(out.length<n&&a.length)out.push(a.splice(randomInt(a.length),1)[0]);return out;};
// players have a strength, so the same ones tend to win
const skill=u=>u===ME||u===CREATOR?70:30+(Number(u.slice(-2))*37)%60,wins=(a,b)=>randomInt(1000)/1000<skill(a)/(skill(a)+skill(b));

// A game server that plays by itself. beat: milliseconds per round; 0 finishes at once (for the days before today).
// decide: the player who pressed Simulate a win (or a loss), and the side that wins.
const decide=new Map();
function fakeServers(slots,beat){
 const runs=new Map();let n=0,lobby=()=>null;
 const tell=(id,ev)=>lobby()?.event(id,ev).catch(e=>console.error('[demo]',e.message)),sleep=ms=>new Promise(r=>setTimeout(r,ms).unref?.());
 async function play(run,a,b,firstTo,say){
  const mine=[a,b].includes(ME),told=()=>mine&&decide.has(ME);if(mine)decide.delete(ME);
  if(beat){say('wait');for(let i=mine?24:2+randomInt(4);i>0&&run.on&&!told();i--)await sleep(beat);}
  const score=[0,0];if(!run.on)return null;say('start');
  while(Math.max(...score)<firstTo){if(told()){score[decide.get(ME)]=firstTo;score[1-decide.get(ME)]%=firstTo;decide.delete(ME);break;}score[wins(a,b)?0:1]++;if(beat){await sleep(beat);if(!run.on)return null;say('score',score);}}
  const w=score[0]>score[1]?a:b;say('end',score,w);return w;
 }
 const provider={slotCount:slots,servers:Array.from({length:slots},()=>({region:'eu',players:10})),bracketOnOneServer:true,
  async start({slot,players,teams,firstTo,bracket}){
   const id=String(++n),run={on:true,status:{ready:true,address:'192.0.2.'+(10+slot)+':27015',status:'ready'},own:(players||teams.flat()).includes(ME)};runs.set(id,run);run.slot=slot;
   setTimeout(async()=>{
    if(bracket){
     const stage=(match,a,b)=>play(run,a,b,firstTo,(what,score,w)=>tell(id,what==='wait'?{type:'wait',match,seconds:300}:what==='start'?{type:'match_start',match}:what==='score'?{type:'score',match,score:[...score]}:{type:'match_end',match,winner:w,score:score.join(' : '),forfeit:false}));
     const [x,y]=await Promise.all([stage('semi_a',players[0],players[1]),stage('semi_b',players[2],players[3])]);if(x&&y)await stage('final',x,y);
    }else await play(run,teams[0][0],teams[1][0],firstTo,(what,score,w)=>{
     Object.assign(run.status,what==='wait'?{joinBy:Date.now()+300e3}:what==='start'?{status:'running',joinBy:null}:what==='score'?{liveScore:[...score]}:{status:'finished',winnerTeam:w===teams[0][0]?0:1,scores:[...score]});tell(id);});
   },beat).unref?.();
   return {providerId:id,address:run.status.address,ready:true};
  },
  async poll({providerId}){return runs.get(providerId).status;},
  async stop({slot}){for(const r of runs.values())if(r.slot===slot)r.on=false;}};
 return {provider,use:f=>{lobby=f;}};
}

// The last two weeks, played in a moment with the same code as the real thing.
async function past(store){
 const real=Date.now();let now=real-14*DAY;const {provider,use}=fakeServers(4,0),people=new Map(FAKE.map((u,i)=>[u,names[i]]));let cups;
 const lobby=makeLobby({provider,mapPool:parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8'))),slotCount:4,ledger:store.ledger,profiles:new Map(),log:quiet,prewarm:false,now:()=>now,canPlay:u=>cups.busy(u)});use(()=>lobby);
 const make=()=>makeCups({store,lobby,mapPool:parseMapPool(JSON.parse(readFileSync(new URL('./maps.json',import.meta.url),'utf8'))),person:u=>({name:people.get(u)}),keyOf:()=>'x',now:()=>now,log:quiet});
 cups=make();cups.saveDaily(HOST,{on:true});
 const settle=async c=>{for(let i=0;i<4000&&!c.ended;i++)await new Promise(r=>setTimeout(r,1));};
 async function run(c,players){for(const u of players)try{cups.signUp(c,u);}catch{}for(const at of ['opens','closes','starts']){now=Math.max(now,c[at]);cups.tick();if(at==='opens')for(const p of c.players.keys())if(randomInt(12))try{cups.checkIn(c,p);}catch{}}await settle(c);}
 const paid=u=>store.saveResult({tableId:'seed-'+u+now,kind:'classic',format:'1v1',stake:5,prize:9,each:9,pot:10,score:'7 : 4',finishedAt:now,players:[u,pick(FAKE)],winners:[u],times:null,private:true});
 for(let day=0;day<14;day++){
  const c=cups.open('DAILY');if(c.starts>real-30*MIN)break;
  now=c.starts-3*60*MIN;for(const u of some(FAKE,12))paid(u);
  await run(c,some(FAKE,day===5?6:10+randomInt(14)));now+=90*MIN;for(const u of some(FAKE,6))paid(u);
 }
 const id=cups.save(HOST,{name:'Winter Cup',size:16,day:berlinDay(now=real-2*DAY),time:berlinClock(now+60*MIN),code:'WINTER'});cups.publish(HOST,id);await run(cups.open('WINTER'),some(FAKE,19));
}

const seeded=openStore(file,{startBalance:1000,log:quiet});
FAKE.forEach((u,i)=>{seeded.ledger.ensure(u);seeded.saveProfile(u,{name:names[i],avatar:null});});
for(const [u,name] of [[HOST,'sandro_host'],[ME,'you_player'],[CREATOR,'gio_stream'],[OTHER,'second_player']]){seeded.ledger.ensure(u);seeded.saveProfile(u,{name,avatar:null});}
await past(seeded);seeded.close();

const servers=fakeServers(3,2500),app=build({LOCAL_TEST_LOGIN:'yes',APP_ORIGIN:origin,DATABASE_PATH:file,DEMO_MATCHES:'off'},{provider:servers.provider});
servers.use(()=>app.lobby);app.lobby.mockResult=(user,team)=>{decide.set(user,team);};
await new Promise(r=>app.server.listen(PORT,'127.0.0.1',r));
const post=(cookie,path,body)=>fetch(origin+path,{method:'POST',headers:{origin,'x-spin-action':'1',cookie},body:JSON.stringify(body)});
const sign=async id=>(await post('','/api/test-login',{id})).headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');

// a creator with a code, whose cup is running; a second cup in check-in; the daily one open for sign-up
const c=app.cups,host=await sign(HOST),creator=await sign(CREATOR);
for(const [who,path,body] of [[creator,'/api/partners/apply',{channels:['https://www.youtube.com/@gio_stream'],contact:'discord: gio'}],[host,'/api/admin/partners/decide',{user:CREATOR,status:'approved',code:'GIOSTREAM',share:10}]]){
 const r=await post(who,path,body);if(!r.ok)throw new Error(path+': '+await r.text());
}
function cup(name,code,minutes,raw={}){const at=Date.now()+minutes*MIN,id=c.save(HOST,{name,code,day:berlinDay(at),time:berlinClock(at),...raw});c.publish(HOST,id);return c.open(code);}
const signAll=(x,list)=>{for(const u of list)try{c.signUp(x,u);}catch{}};
let round=0;
function liveCup(){
 const code='LIVE'+(round||''),x=cup(['Friday Cup','Saturday Cup','Sunday Cup'][round%3],round?code:'LIVE',7,{creator:CREATOR,boss:CREATOR});round++;
 // The start is now, not in 7 minutes: this is a demo.
 x.opens=Date.now();c.tick();signAll(x,[ME]);signAll(x,some(FAKE.slice(12),20));x.closes=x.starts=x.planned=Date.now();c.tick();return x;
}
const evening=cup('Evening Cup','EVENING',19);c.tick();signAll(evening,some(FAKE.slice(0,12),11));
signAll(c.open('DAILY'),some(FAKE,9));
let current=liveCup();
setInterval(()=>{if(current.ended&&Date.now()-current.ended>4*MIN)current=liveCup();},5000).unref();

// Signs a browser in as one of the made-up people: cookies do not depend on the port, so this small page can set them.
createServer(async(req,res)=>{
 const who={'/host':[HOST,'/admin#cups'],'/player':[OTHER,'/cup/EVENING'],'/live':[ME,'/cup/'+current.code],'/daily':[ME,'/cup/daily']}[req.url];
 if(who){const r=await post('','/api/test-login',{id:who[0]});res.writeHead(303,{'Set-Cookie':r.headers.getSetCookie(),Location:origin+who[1]});return res.end();}
 res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
 res.end('<!doctype html><title>Cups demo</title><body style="background:#050505;color:#fff;font:18px/2 sans-serif;padding:40px"><p>Cups demo on this computer</p><p><a style="color:#ff8849" href="/host">Back office, as the host</a><br><a style="color:#ff8849" href="/live">A running cup, as a player in it</a><br><a style="color:#ff8849" href="/player">A cup in check-in, as a player</a><br><a style="color:#ff8849" href="/daily">Daily Champion, as a player</a></p>');
}).listen(PORT+1,'127.0.0.1',()=>console.log('Cups demo: http://127.0.0.1:'+(PORT+1)));
