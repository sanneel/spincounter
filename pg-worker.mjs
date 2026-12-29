// The one PostgreSQL connection of pg.mjs. Takes a message, answers it, wakes the main thread.
import {workerData} from 'node:worker_threads';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';

const {port,flag,url,ca,schema,openMs,queryMs}=workerData;
// whole numbers and exact decimals come as text; every amount and time here fits a JS number
for(const type of [20,1700])pg.types.setTypeParser(type,Number);

const host=new URL(url).hostname,here=['localhost','127.0.0.1','[::1]',''].includes(host);
const ssl=here?false:ca?{ca:readFileSync(ca,'utf8')}:true;
const boot=randomUUID(),names=new Map();
let client=null,up=false,opened=false,downUntil=0;

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fatal=message=>Object.assign(new Error(message),{fatal:true});
const drop=()=>{const c=client;client=null;up=false;if(c)c.end().catch(()=>{});};

async function connect(until){
 for(;;){
  const c=new pg.Client({connectionString:url,ssl,connectionTimeoutMillis:5000,query_timeout:queryMs,statement_timeout:queryMs-2000,keepAlive:true,keepAliveInitialDelayMillis:10e3,application_name:'spincounter'});
  let why;
  c.on('error',()=>{if(client===c)up=false;});
  try{
   await c.connect();
   await c.query('SET client_min_messages=warning');
   if(schema){await c.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);await c.query(`SET search_path="${schema}"`);}
   // One server process only: a second one would refund stakes the first still holds.
   if((await c.query("SELECT pg_try_advisory_lock(hashtext('spincounter'),hashtext(current_schema())) AS ok")).rows[0].ok){
    await c.query('CREATE TABLE IF NOT EXISTS server_boot(id INTEGER PRIMARY KEY,boot TEXT NOT NULL)');
    // the one SQLite function the store uses that Postgres lacks: a number out of stored JSON
    if(!opened)await c.query("CREATE OR REPLACE FUNCTION json_extract(j text,p text) RETURNS float8 LANGUAGE sql IMMUTABLE STRICT AS $$SELECT (jsonb_path_query_first(j::jsonb,p::jsonpath)#>>'{}')::float8$$");
    if(!opened)await c.query('INSERT INTO server_boot(id,boot) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET boot=excluded.boot',[boot]);
    else if((await c.query('SELECT boot FROM server_boot WHERE id=1')).rows[0]?.boot!==boot){await c.end();throw fatal('another server used this database while the connection was lost');}
    names.clear();client=c;up=opened=true;return;
   }
   why=new Error('another SpinCounter server is using this database');
  }catch(e){if(e.fatal)throw e;why=e;}
  c.end().catch(()=>{});
  // a wrong password or a missing database does not fix itself
  if(Date.now()>=until||/^(28|3D)/.test(why.code||''))throw new Error('Cannot open the database: '+why.message);
  await sleep(1000);
 }
}

async function work(m){
 if(m.op==='open')return connect(Date.now()+openMs);
 if(m.op==='close'){const c=client;client=null;up=false;await c?.end();return;}
 if(m.op==='drop'){client.connection.stream.destroy();await sleep(50);return;}
 if(!up){
  drop();
  if(m.inTx)throw Object.assign(new Error('The database connection was lost'),{lost:true});
  // while it is down, answer at once instead of making every visitor wait
  if(Date.now()<downUntil)throw Object.assign(new Error('The database cannot be reached'),{offline:true});
  try{await connect(Date.now()+3000);}catch(e){downUntil=Date.now()+2000;throw e.fatal?e:Object.assign(e,{offline:true});}
 }
 const c=client;
 try{
  if(m.op==='exec'){const r=await c.query(m.sql);return {command:Array.isArray(r)?r.at(-1).command:r.command};}
  // a name makes Postgres keep the plan
  let name=names.get(m.sql);if(!name)names.set(m.sql,name=createHash('sha1').update(m.sql).digest('hex'));
  // Postgres text cannot hold a zero byte
  const r=await c.query({name,text:m.sql,values:m.params.map(v=>typeof v==='string'?v.replaceAll('\0',''):v)});
  return {rows:r.rows,count:r.rowCount};
 }catch(e){
  // An error with a severity is Postgres saying no; 57P01-03 are its words for shutting down.
  // Anything else is the connection, and whether the statement ran is unknown.
  if(e.severity&&!/^(57P0|08)/.test(e.code))throw e;
  drop();throw Object.assign(new Error('The database connection was lost: '+e.message),{lost:true});
 }
}

port.on('message',async m=>{
 let reply;
 try{reply={out:await work(m)};}catch(e){reply={error:{message:String(e?.message||e),code:e?.code,lost:Boolean(e?.lost),offline:Boolean(e?.lost||e?.offline),fatal:Boolean(e?.fatal)}};}
 port.postMessage(reply);Atomics.store(flag,0,1);Atomics.notify(flag,0);
});
