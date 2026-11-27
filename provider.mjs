import { randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const base = 'https://dathost.com/api/0.1';
const identifier = /^[A-Za-z0-9_-]{1,128}$/;
const steamID = /^[0-9]{17}$/;
const minSteam = 76561197960265729n;
const maxSteam = 76561202255233023n;
export const DATHOST_WEBHOOK_PATH = '/api/dathost/webhook';

function validSteam(v) {
  return typeof v === 'string' && steamID.test(v) && BigInt(v) >= minSteam && BigInt(v) <= maxSteam;
}
function slotNumber(slot) {
  if ([1, '1', 'a', 'A'].includes(slot)) return 1;
  if ([2, '2', 'b', 'B'].includes(slot)) return 2;
  throw new Error('Invalid provider slot.');
}
function validateRoster(players) {
  if (!Array.isArray(players) || players.length !== 2 || !players.every(validSteam) || players[0] === players[1]) {
    throw new Error('Exactly two distinct SteamID64 strings are required.');
  }
}
function checkedAddress(s) {
  const h = s.raw_ip || s.ip;
  const p = Number(s.ports?.game);
  if (typeof h !== 'string' || (!isIP(h) && !/^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(h)) ||
    !Number.isInteger(p) || p < 1 || p > 65535) throw new Error('DatHost returned an unusable game address.');
  return (isIP(h) === 6 ? '[' + h + ']' : h) + ':' + p;
}
function hasEvent(match, name) {
  return Array.isArray(match.events) && match.events.some(e => e?.event === name);
}
function sameRoster(actual, expected) {
  if (!expected || !Array.isArray(actual)) return false;
  const combatants = actual.filter(p => p?.team === 'team1' || p?.team === 'team2');
  return combatants.length === 2 && expected.every((id, i) =>
    combatants.some(p => p.steam_id_64 === id && p.team === 'team' + (i + 1)));
}
function decodeFinished(match, expected) {
  const scores = [match.team1?.stats?.score, match.team2?.stats?.score];
  const usable = scores.every(s => Number.isSafeInteger(s) && s >= 0);
  const winner = usable && scores[0] !== scores[1] && hasEvent(match, 'match_ended') &&
    sameRoster(match.players, expected) ? expected[scores[0] > scores[1] ? 0 : 1] : null;
  return { scores: usable ? scores : null, winner };
}

export function verifyDatHostWebhook(header, token) {
  if (typeof header !== 'string' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{24,256}$/.test(token)) return false;
  const received = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + token);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
// Parse only identifying/routing hints; verify authorization separately and confirm state with poll.
export function parseDatHostWebhook(body) {
  if (!body || typeof body.id !== 'string' || !identifier.test(body.id) ||
      typeof body.game_server_id !== 'string' || !identifier.test(body.game_server_id) || !Array.isArray(body.events))
    return null;
  const event = body.events.at(-1);
  if (!event || typeof event.event !== 'string') return null;
  return { providerId: body.id, gameServerId: body.game_server_id, type: event.event, timestamp: event.timestamp ?? null };
}

export function makeProvider({ fetcher = fetch, mode = 'mock', env = process.env, origin } = {}) {
  if (!['mock', 'dathost'].includes(mode)) throw new Error('Unknown provider mode.');
  const slots = new Map();
  const mockAddress = slot => (slot === 1 ? '192.0.2.11' : '192.0.2.12') + ':27015';
  if (mode === 'mock') return {
    async start({ slot, matchId, players }) {
      slot = slotNumber(slot);
      validateRoster(players);
      if (typeof matchId !== 'string' || !identifier.test(matchId)) throw new Error('Invalid match ID.');
      const providerId = randomUUID();
      slots.set(slot, providerId);
      return { providerId, address: mockAddress(slot), ready: true };
    },
    async poll({ slot, providerId }) {
      slot = slotNumber(slot);
      if (slots.get(slot) !== providerId) throw new Error('Unknown mock provider slot/match.');
      return { providerId, address: mockAddress(slot), ready: true, status: 'ready', winner: null, scores: null, cancelReason: null };
    },
    async stop({ slot }) { return { stopped: slots.delete(slotNumber(slot)) }; },
  };

  if (env.DATHOST_ACK_UNSUPPORTED_1V1 !== 'yes') throw new Error('DatHost 1v1 testing needs explicit configuration.');
  const email = env.DATHOST_EMAIL;
  const password = env.DATHOST_PASSWORD;
  const servers = [null, env.DATHOST_SERVER_1_ID, env.DATHOST_SERVER_2_ID];
  if (typeof email !== 'string' || !email || email.includes(':') || typeof password !== 'string' || !password ||
    !servers.slice(1).every(x => typeof x === 'string' && identifier.test(x)) || servers[1] === servers[2]) {
    throw new Error('DatHost credentials and two distinct dedicated server IDs are required.');
  }
  let hook;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/' ||
      !u.hostname.includes('.') || isIP(u.hostname) || u.hostname === 'localhost' || u.hostname.endsWith('.local')) throw Error();
    hook = new URL(DATHOST_WEBHOOK_PATH, u).href;
  } catch { throw new Error('A public HTTPS origin is required for DatHost.'); }
  const auth = 'Basic ' + Buffer.from(email + ':' + password).toString('base64');
  const map = env.DATHOST_MAP || 'de_dust2';
  if (!/^(?:[a-z][a-z0-9_]{1,31}|workshop\/[1-9][0-9]{0,19})$/.test(map)) throw new Error('Invalid DatHost map.');
  const svrPath = slot => '/game-servers/' + encodeURIComponent(servers[slot]);
  const matchPath = providerId => '/cs2-matches/' + encodeURIComponent(providerId);
  async function api(path, { method = 'GET', payload, decode = true } = {}) {
    const response = await fetcher(base + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(16000),
      headers: { Authorization: auth, Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (!response.ok) {
      const err = new Error('DatHost request failed (HTTP ' + response.status + ').');
      err.httpStatus = response.status;
      throw err;
    }
    if (decode) return response.json();
  }

  return {
    async start({ slot, matchId, players, webhookToken }) {
      slot = slotNumber(slot);
      validateRoster(players);
      if (typeof matchId !== 'string' || !identifier.test(matchId)) throw new Error('Invalid match ID.');
      if (typeof webhookToken !== 'string' || !/^[A-Za-z0-9_-]{24,256}$/.test(webhookToken)) throw new Error('A strong match webhook token is required.');
      const prev = slots.get(slot);
      if (prev && (!prev.terminal || prev.stopping)) throw new Error('DatHost slot is busy or a previous start is uncertain.');
      const claim = { matchId, players: [...players], providerId: null, terminal: false, owned: Boolean(prev?.owned), stopping: false };
      slots.set(slot, claim); // Synchronous per-process guard before first await.
      let posted = false;
      try {
        const srv = await api(svrPath(slot));
        if (srv.id !== servers[slot] || srv.game !== 'cs2')
          throw new Error('Configured DatHost server is not verifiably a CS2 server.');
        if (!prev?.owned && (srv.on !== false || srv.booting !== false))
          throw new Error('Newly claimed DatHost server must be verifiably stopped.');
        const payload = {
          game_server_id: servers[slot],
          players: players.map((steam_id_64, i) => ({ steam_id_64, team: 'team' + (i + 1) })),
          settings: { map, connect_time: 300, match_begin_countdown: 15, team_size: 1, enable_plugin: true },
          webhooks: { event_url: hook, enabled_events: ['server_ready_for_players', 'match_started', 'match_ended', 'match_canceled'],
            authorization_header: 'Bearer ' + webhookToken },
        };
        posted = true;
        const match = await api('/cs2-matches', { method: 'POST', payload });
        if (typeof match.id !== 'string' || !identifier.test(match.id) || match.game_server_id !== servers[slot])
          throw new Error('DatHost response did not verify the new match.');
        claim.providerId = match.id;
        claim.owned = true;
        return { providerId: match.id, address: null, ready: false };
      } catch (error) {
        if (!posted || [400, 401, 403, 404, 422].includes(error.httpStatus)) {
          if (prev) slots.set(slot, prev); else slots.delete(slot);
        } else {
          const uncertain = new Error('DatHost match creation outcome is uncertain. Inspect the dedicated server manually before retrying.');
          uncertain.uncertain = true;
          throw uncertain;
        }
        if (posted && error.httpStatus) throw error;
        if (!posted && error.httpStatus) throw error;
        if (!posted && error.message.startsWith('Configured DatHost server')) throw error;
        if (!posted && error.message.startsWith('Newly claimed DatHost server')) throw error;
        throw new Error('Could not verify the dedicated DatHost server.');
      }
    },
    async poll({ slot, providerId, players } = {}) {
      slot = slotNumber(slot);
      if (typeof providerId !== 'string' || !identifier.test(providerId)) throw new Error('Invalid DatHost match reference.');
      const claim = slots.get(slot);
      if (claim && claim.providerId !== providerId) throw new Error('DatHost match no longer owns this slot.');
      const expected = claim?.players ?? players;
      if (expected) validateRoster(expected);
      const match = await api(matchPath(providerId));
      if (match.id !== providerId || match.game_server_id !== servers[slot]) throw new Error('DatHost match/server binding did not match.');
      const result = { providerId, address: null, ready: false, status: 'starting', winner: null, scores: null, cancelReason: null };
      if (match.cancel_reason || hasEvent(match, 'match_canceled')) {
        if (claim) claim.terminal = true;
        result.status = 'canceled';
        // MISSING_PLAYERS may include Steam IDs; expose only its category.
        result.cancelReason = typeof match.cancel_reason === 'string' ? match.cancel_reason.split(':')[0] : 'UNKNOWN';
        return result;
      }
      if (match.finished === true) {
        Object.assign(result, decodeFinished(match, expected));
        result.status = result.winner ? 'finished' : 'review';
        if (claim && result.winner) claim.terminal = true;
        return result;
      }
      if (!sameRoster(match.players, expected)) return result;
      if (hasEvent(match, 'server_ready_for_players') || hasEvent(match, 'match_started')) {
        const srv = await api(svrPath(slot));
        if (srv.id !== servers[slot]) throw new Error('DatHost address did not match server ID.');
        if (srv.on === true && srv.booting === false) {
          result.address = checkedAddress(srv);
          result.ready = true;
          result.status = hasEvent(match, 'match_started') ? 'running' : 'ready';
        }
      }
      return result;
    },
    async stop({ slot }) {
      slot = slotNumber(slot);
      const claim = slots.get(slot);
      if (claim && !claim.providerId) throw new Error('DatHost slot outcome unknown; manually verify/stop this dedicated server.');
      if (!claim?.owned || claim.stopping) return { stopped: false };
      claim.stopping = true;
      try {
        await api(svrPath(slot) + '/stop', { method: 'POST', decode: false });
        if (slots.get(slot) === claim) slots.delete(slot);
        return { stopped: true };
      } finally { claim.stopping = false; }
    },
  };
}
