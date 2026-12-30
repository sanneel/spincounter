import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {settings} from './deploy/aws/settings.mjs';

const base={login:{username:'spin',password:'a/b@c'},domain:'example.com',dbHost:'db.example'};

test('AWS settings: names from Parameter Store, the server decides its own address and database',()=>{
 const out=settings({...base,parameters:[{Name:'/spincounter/ADMIN_STEAMID',Value:' 76561198000000101\n'},{Name:'/spincounter/APP_ORIGIN',Value:'https://wrong.example'}]});
 assert.equal(out.ADMIN_STEAMID,'76561198000000101');assert.equal(out.APP_ORIGIN,'https://example.com');assert.equal(out.LISTEN_HOST,'127.0.0.1');
 const url=new URL(out.DATABASE_URL);assert.equal(decodeURIComponent(url.password),'a/b@c');assert.equal(url.hostname,'db.example');
 assert.throws(()=>settings({...base,parameters:[{Name:'/spincounter/admin id',Value:'1'}]}),/Not a setting name/);
});

test('scripts for the AWS server have Unix line endings',()=>{
 for(const f of ['setup.sh','check.sh','Caddyfile','spincounter.yaml','systemd/spincounter.service'])assert.ok(!readFileSync(new URL('./deploy/aws/'+f,import.meta.url),'utf8').includes('\r'),f);
});
