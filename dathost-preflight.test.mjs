import test from 'node:test';
import assert from 'node:assert/strict';
import {preflight} from './dathost-preflight.mjs';
test('DatHost preflight only reads and omits returned credentials',async()=>{
 const env={DATHOST_EMAIL:'user@example.test',DATHOST_PASSWORD:'fixture',DATHOST_SERVER_1_ID:'server1'};
 const rows=await preflight(env,async (url,req)=>{
  assert.equal(url,'https://dathost.com/api/0.1/game-servers/server1');
  assert.equal(req.method,'GET');
  assert.equal(req.headers.Authorization,'Basic '+Buffer.from('user@example.test:fixture').toString('base64'));
  return Response.json({id:'server1',game:'cs2',on:false,booting:false,autostop:true,location:'istanbul',cs2_settings:{slots:5,rcon:'redacted',enable_metamod:true}});
 });
 assert.equal(rows[0].stopped,true);assert.equal(rows[0].slots,5);
 assert.ok(!JSON.stringify(rows).includes('redacted'));
});
