// Every test again, on a real PostgreSQL instead of SQLite: npm run test:pg [files]
// The server comes from the embedded-postgres package, runs only on this computer and is deleted afterwards.
import EmbeddedPostgres from 'embedded-postgres';
import {spawn} from 'node:child_process';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const port=await new Promise(ok=>{const s=createServer().listen(0,'127.0.0.1',()=>{const {port:p}=s.address();s.close(()=>ok(p));});});
const dir=mkdtempSync(join(tmpdir(),'spin-pg-'));
const pg=new EmbeddedPostgres({databaseDir:join(dir,'data'),user:'spin',password:'test',port,persistent:true,onLog(){},onError(){},
 initdbFlags:['--encoding=UTF8','--locale=C'],
 // nothing here has to survive a power cut
 postgresFlags:['-c','max_connections=300','-c','fsync=off','-c','listen_addresses=127.0.0.1']});
let code=1;
try{
 await pg.initialise();await pg.start();
 const files=process.argv.slice(2);
 if(!files.length)files.push(...readdirSync('.').filter(f=>f.endsWith('.test.mjs')||f==='test.mjs'));
 const test=files[0].endsWith('.test.mjs')||files[0]==='test.mjs';
 code=await new Promise(ok=>spawn(process.execPath,[...(test?['--test']:[]),...files],{stdio:'inherit',env:{...process.env,TEST_DATABASE_URL:`postgres://spin:test@127.0.0.1:${port}/postgres`}}).on('exit',ok));
}finally{
 await pg.stop().catch(()=>{});
 try{rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200});}catch(e){console.error('could not delete',dir,e.message);}
}
// the package keeps the process open, so end it here
process.exit(code??1);
