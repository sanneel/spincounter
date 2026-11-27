import assert from 'node:assert/strict';
import test from 'node:test';
import { makeProvider, parseDatHostWebhook, verifyDatHostWebhook } from './provider.mjs';

const origin = 'https://test-lobby.onrender.com';
const env = {
  DATHOST_EMAIL: 'test@example.com', DATHOST_PASSWORD: 'test-only',
  DATHOST_SERVER_1_ID: 'server-a', DATHOST_SERVER_2_ID: 'server-b',
  DATHOST_ACK_UNSUPPORTED_1V1: 'yes',
};
const a = '76561198000000101', b = '76561198000000102',
      c = '76561198000000103', d = '76561200000000104';
const webhookToken = 'token-only-for-test1234567890';
const inputs = (slot, matchId, players) => ({ slot, matchId, players, webhookToken });
function fixtures() {
  const bank = new Map();
  const servers = new Map(['server-a', 'server-b'].map((id, i) => [id, {
    id, game: 'cs2', on: false, booting: false, raw_ip: '192.0.2.' + (i + 10), ports: { game: 27015 },
  }]));
  const calls = [];
  const json = (v, status = 200) => Response.json(v, { status });
  let fault = null;
  const fetcher = async (url, req) => {
    assert.equal(new URL(url).origin, 'https://dathost.com');
    assert.equal(req.redirect, 'error');
    assert.equal(req.headers.Authorization, 'Basic ' + Buffer.from('test@example.com:test-only').toString('base64'));
    const route = new URL(url).pathname.replace(/^\/api\/0.1/, '');
    calls.push([req.method, route]);
    if (route === '/cs2-matches' && req.method === 'POST') {
      const body = JSON.parse(req.body);
      assert.equal(body.settings.team_size, 1);
      assert.equal(body.settings.enable_plugin, true);
      assert.equal(body.webhooks.authorization_header, 'Bearer ' + webhookToken);
      assert.equal(body.webhooks.event_url, origin + '/api/dathost/webhook');
      assert.deepEqual(body.players.map(p => p.team), ['team1','team2']);
      const srv = servers.get(body.game_server_id);
      const id = 'provider-match-' + (bank.size + 1);
      const match = { id, game_server_id: srv.id, players: body.players, events: [{ event: 'booting_server' }],
        finished: false, cancel_reason: null, team1: { stats: { score: 0 } }, team2: { stats: { score: 0 } } };
      if (fault === 400) return json({}, 400);
      bank.set(id, match);
      srv.on = srv.booting = true;
      if (fault === 503) return json({}, 503);
      return json(match);
    }
    if (route.startsWith('/cs2-matches/') && req.method === 'GET') return json(bank.get(route.split('/')[2]) ?? {}, bank.has(route.split('/')[2]) ? 200 : 404);
    if (route.startsWith('/game-servers/')) {
      const [, , id, action] = route.split('/');
      const srv = servers.get(id);
      if (!action && req.method === 'GET') return json(srv ?? {}, srv ? 200 : 404);
      if (action === 'stop' && req.method === 'POST' && srv) {
        srv.on = srv.booting = false;
        return new Response(null, { status: 200 });
      }
    }
    throw new Error('Unexpected call: ' + req.method + ' ' + route);
  };
  return { fetcher, bank, servers, calls, setFault(n) { fault = n; } };
}

test('mock is network-free, Steam IDs stay strings, and the two slots differ', async () => {
  const m = makeProvider({ fetcher: () => assert.fail('mock made network request') });
  const [x,y] = await Promise.all([m.start(inputs(1,'semi-a',[a,b])),m.start(inputs('b','semi-b',[c,d]))]);
  assert.equal(x.ready, true);
  assert.notEqual(x.address,y.address);
  assert.match(x.providerId,/^[a-f0-9-]{36}$/);
  assert.equal((await m.poll({ slot:2, providerId:y.providerId })).ready,true);
  assert.deepEqual(await m.stop({ slot:1 }), { stopped:true });
  await assert.rejects(m.start(inputs(1,'duplicate',[a,a])),/distinct/);
  await assert.rejects(m.start(inputs(1,'not-string',[Number(a),b])),/SteamID64/);
});

test('live exact roster, parallel starts, verified readiness, next match, and stop', async () => {
  const f = fixtures();
  const p = makeProvider({ mode:'dathost', env, origin, fetcher:f.fetcher });
  assert.deepEqual(await p.stop({slot:1}), {stopped:false});
  const [x,y] = await Promise.all([p.start(inputs(1,'semi-a',[a,b])),p.start(inputs(2,'semi-b',[c,d]))]);
  assert.equal(x.address,null);
  assert.notEqual(x.providerId,y.providerId);
  await assert.rejects(p.start(inputs(1,'bad-overlap',[a,d])),/slot is busy/);
  assert.equal((await p.poll({ slot:1, providerId:x.providerId })).ready,false);
  const xLive = f.bank.get(x.providerId);
  xLive.events.push({ event:'server_ready_for_players', timestamp:35 });
  assert.equal((await p.poll({ slot:1, providerId:x.providerId })).ready,false);
  f.servers.get('server-a').booting = false;
  const ready = await p.poll({ slot:1, providerId:x.providerId });
  assert.equal(ready.address,'192.0.2.10:27015');
  assert.equal(ready.status,'ready');
  assert.deepEqual(parseDatHostWebhook(xLive),{ providerId:x.providerId,gameServerId:'server-a',type:'server_ready_for_players',timestamp:35 });
  assert(verifyDatHostWebhook('Bearer ' + webhookToken,webhookToken));
  assert(!verifyDatHostWebhook('Bearer ' + webhookToken + 'x',webhookToken));
  assert(!verifyDatHostWebhook('Basic ' + webhookToken,webhookToken));
  xLive.finished = true;
  xLive.events.push({event:'match_ended'});
  assert.equal((await p.poll({ slot:1, providerId:x.providerId })).status,'review');
  xLive.team1.stats.score=13;
  xLive.team2.stats.score=5;
  assert.equal((await p.poll({ slot:1, providerId:x.providerId })).winner,a);
  const yLive = f.bank.get(y.providerId);
  yLive.cancel_reason='MISSING_PLAYERS:76561198000000103';
  assert.equal((await p.poll({ slot:2, providerId:y.providerId })).cancelReason,'MISSING_PLAYERS');
  const final = await p.start(inputs(1,'final',[a,d]));
  await assert.rejects(p.poll({ slot:1, providerId:x.providerId }),/no longer owns/);
  assert.notEqual(final.providerId,x.providerId);
  assert.deepEqual(await p.stop({slot:1}),{stopped:true});
  assert.deepEqual(await p.stop({slot:2}),{stopped:true});
  assert.equal(f.servers.get('server-a').on,false);
  assert(f.calls.every(([method,path]) => method==='GET'||path==='/cs2-matches'||/\/stop$/.test(path)));
});

test('live stays off without approval, rejects unmanaged online servers and locks ambiguous POST', async () => {
  const f=fixtures();
  assert.throws(() => makeProvider({ mode:'dathost', env:{...env,DATHOST_ACK_UNSUPPORTED_1V1:'no'}, origin, fetcher:f.fetcher }),/explicit/);
  assert.throws(() => makeProvider({ mode:'dathost', env, origin:'http://localhost:3000', fetcher:f.fetcher }),/HTTPS/);
  const p=makeProvider({mode:'dathost',env,origin,fetcher:f.fetcher});
  f.servers.get('server-a').on=true;
  await assert.rejects(p.start(inputs(1,'unmanaged',[a,b])),/stopped/);
  assert.equal(f.calls.filter(([verb])=>verb==='POST').length,0);
  f.servers.get('server-a').on=false;
  f.setFault(400);
  await assert.rejects(p.start(inputs(1,'rejected',[a,b])),/HTTP 400/);
  f.setFault(503);
  await assert.rejects(p.start(inputs(1,'maybe-started',[a,b])),{uncertain:true});
  await assert.rejects(p.start(inputs(1,'dangerous-retry',[a,b])),/uncertain/);
  await assert.rejects(p.stop({slot:1}),/manually/);
});

test('finished result must match roster and event history',async()=>{
  const f=fixtures(), p=makeProvider({mode:'dathost',env,origin,fetcher:f.fetcher});
  const x=await p.start(inputs(1,'semi-a',[a,b])), m=f.bank.get(x.providerId);
  m.finished=true; m.team1.stats.score=13; m.team2.stats.score=2;
  assert.equal((await p.poll({slot:1,providerId:x.providerId})).winner,null);
  m.events.push({event:'match_ended'});
  m.players[0].steam_id_64=c;
  assert.equal((await p.poll({slot:1,providerId:x.providerId})).winner,null);
  m.game_server_id='server-b';
  await assert.rejects(p.poll({slot:1,providerId:x.providerId}),/binding/);
});
