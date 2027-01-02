import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { parseServers } from './servers.mjs';
import { isBotId } from './tables.mjs';

const base = 'https://dathost.com/api/0.1';
export const MATCHZY_WEBHOOK_PATH = '/api/matchzy/webhook';
export const MATCHZY_CONFIG_PREFIX = '/api/matchzy/config/';
const safeId = /^[A-Za-z0-9_-]{1,128}$/;
const tokenRE = /^[A-Za-z0-9_-]{24,256}$/;
// MatchZy needs a 32-bit match ID (0..2147483647); use 10 digits from 1000000000 up.
const numericID = /^[1-9][0-9]{9}$/;
const validSteam = id => typeof id === 'string' && /^[0-9]{17}$/.test(id) &&
  BigInt(id) >= 76561197960265729n && BigInt(id) <= 76561202255233023n;
const safeToken = t => typeof t === 'string' && tokenRE.test(t);
// Slot = position of a server in the pool, starting at 1.
function slotNum(v, count) {
  const n = v === 'a' || v === 'A' ? 1 : v === 'b' || v === 'B' ? 2 : Number(v);
  if (!Number.isInteger(n) || n < 1 || n > count) throw new Error('Invalid MatchZy server slot.');
  return n;
}
function bearer(header, secret) {
  if (typeof header !== 'string' || !safeToken(secret) || header.length !== secret.length + 7) return false;
  const seen = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + secret);
  return seen.length === expected.length && timingSafeEqual(seen, expected);
}
function addr(server) {
  const h = server.raw_ip || server.ip;
  const p = Number(server.ports?.game);
  if (typeof h !== 'string' || (!isIP(h) && !/^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(h)) ||
      !Number.isInteger(p) || p < 1 || p > 65535) throw new Error('DatHost returned an invalid match address.');
  return (isIP(h) === 6 ? '[' + h + ']' : h) + ':' + p;
}
const score = n => Number.isSafeInteger(n) && n >= 0 && n <= 999;
const opposite = i => (i === 0 ? 1 : 0);

// Map: a Steam Workshop map ID (MatchZy loads numeric entries with host_workshop_map) wins over an official map name.
export function parseMatchZyMap(env = {}) {
  // A full workshop link works too: the number after id= is taken.
  let ws = String(env.MATCHZY_WORKSHOP_MAP_ID ?? '').trim();
  const fromLink = ws.match(/[?&]id=(\d{6,20})/);
  if (fromLink) ws = fromLink[1];
  if (ws) {
    if (!/^\d{6,20}$/.test(ws)) throw new Error('MATCHZY_WORKSHOP_MAP_ID must be the numeric Steam Workshop ID.');
    return ws;
  }
  const map = env.MATCHZY_MAP || 'de_dust2';
  if (!/^(?:de|cs|aim|awp|fy|ar|dz|gd)_[a-z0-9_]{1,24}$/.test(map)) throw new Error('Invalid MatchZy map.');
  return map;
}

// 1v1 defaults; MATCHZY_CVARS overrides or extends them, e.g. "mp_maxrounds 24; mp_startmoney 16000; mp_buy_anywhere 1".
export const DEFAULT_1V1_CVARS = Object.freeze({
  mp_maxrounds: '16', mp_overtime_enable: '1', mp_halftime: '1',
  bot_quota: '0', mp_autoteambalance: '0', mp_limitteams: '0',
  // no floor guns from the map: duels hand out armor and a rifle every round
  mp_weapons_allow_map_placed: '0',
});
const BLOCKED_CVAR = /^(?:rcon_|sv_password$|.*password.*|matchzy_remote_log_|matchzy_loadmatch|matchzy_everyone_is_admin$|get5_|exec$|quit$|changelevel$|map$|host_workshop_map$)/i;
export function parseMatchZyCvars(raw, base = DEFAULT_1V1_CVARS) {
  const out = { ...base };
  for (const part of String(raw ?? '').split(/[;\n]+/).map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^([a-z][a-z0-9_]{1,63})(?:\s+|=)(.*)$/i);
    if (!m) throw new Error('MATCHZY_CVARS entry is not "name value": ' + part.slice(0, 40));
    const [, name, value] = m, v = value.trim().replace(/^"(.*)"$/, '$1');
    if (BLOCKED_CVAR.test(name)) throw new Error('MATCHZY_CVARS may not set ' + name);
    if (!/^[\w.\- :]{0,64}$/.test(v)) throw new Error('MATCHZY_CVARS value for ' + name + ' has unsupported characters');
    out[name.toLowerCase()] = v;
  }
  return out;
}

// Duels skip the long waits: 2 s freeze time, 2 s between rounds, no team intro.
const QUICK_ROUNDS = { mp_freezetime: '2', mp_round_restart_delay: '2', mp_team_intro_time: '0' };
const DUEL_LOADOUT = { mp_free_armor: '2', mp_t_default_primary: 'weapon_ak47', mp_ct_default_primary: 'weapon_ak47' };
// Per-format extras. AWP: everyone spawns with an AWP and buying is off.
export const FORMAT_CVARS = Object.freeze({
  // duels: kevlar and helmet every round, both sides start with an AK (CS2 removes map-placed guns at the match start)
  '1v1': { ...QUICK_ROUNDS, ...DUEL_LOADOUT },
  '2v2': { ...QUICK_ROUNDS, ...DUEL_LOADOUT },
  '5v5': { mp_maxrounds: '24' },
  '1v1awp': { ...QUICK_ROUNDS, mp_ct_default_primary: 'weapon_awp', mp_t_default_primary: 'weapon_awp', mp_buytime: '0', mp_free_armor: '2', mp_startmoney: '0' },
});
// Spin Counter matches are first to N round wins (SPIN_FIRST_TO, default 13), no halftime or overtime.
export const SPIN_FIRST_TO_DEFAULT = 13;
export function parseSpinFirstTo(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return SPIN_FIRST_TO_DEFAULT;
  const n = Number(raw);
  // the SpinBracket plugin accepts 1 to 16
  if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('SPIN_FIRST_TO must be a whole number from 1 to 16.');
  return n;
}
const kindCvars = (kind, firstTo) => kind === 'spin' || kind === 'cup'
  ? { mp_maxrounds: String(firstTo * 2 - 1), mp_match_can_clinch: '1', mp_halftime: '0', mp_overtime_enable: '0' } : {};

export function makeMatchZyProvider({ fetcher = fetch, env = process.env, origin } = {}) {
  if (env.MATCHZY_ACK_DEDICATED_TEST !== 'yes') throw new Error('MatchZy needs explicit dedicated-server test configuration.');
  const { DATHOST_EMAIL: email, DATHOST_PASSWORD: password } = env;
  // The pool: GAME_SERVERS, or DATHOST_SERVER_1_ID / _2_ID. MATCHZY_SMOKE_TWO_PLAYERS / MATCHZY_ONE_SERVER keep only the first.
  const forceOne = env.MATCHZY_SMOKE_TWO_PLAYERS === 'yes' || env.MATCHZY_ONE_SERVER === 'yes';
  const pool = parseServers(env).slice(0, forceOne ? 1 : undefined);
  const oneSlot = pool.length === 1;
  // A dedicated test server that is already running (left on, or booted by hand) is taken over unless this is "no".
  const adopt = env.MATCHZY_ADOPT_RUNNING !== 'no';
  const checkSlot = v => {
    if (oneSlot && Number(v) !== 1) throw new Error('MatchZy with one server permits only server slot 1.');
    return slotNum(v, pool.length);
  };
  if (typeof email !== 'string' || !email || email.includes(':') || typeof password !== 'string' || !password ||
      !pool.length || !pool.every(s => safeId.test(s.id)) || new Set(pool.map(s => s.id)).size !== pool.length) {
    throw new Error('DatHost credentials and distinct dedicated server IDs (GAME_SERVERS or DATHOST_SERVER_1_ID) are required.');
  }
  let publicOrigin;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password ||
        !/^[a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]*$/i.test(parsed.hostname) || parsed.hostname.endsWith('.local')) throw Error();
    publicOrigin = parsed.origin;
  } catch { throw new Error('A public HTTPS origin is required for MatchZy.'); }
  const map = parseMatchZyMap(env);
  const awpMap = env.MATCHZY_AWP_MAP || env.MATCHZY_AWP_WORKSHOP_MAP_ID
    ? parseMatchZyMap({ MATCHZY_MAP: env.MATCHZY_AWP_MAP, MATCHZY_WORKSHOP_MAP_ID: env.MATCHZY_AWP_WORKSHOP_MAP_ID }) : map;
  // Settings typed into MATCHZY_CVARS win over the built-in format and Spin Counter rules (checked here, at startup).
  const envCvars = parseMatchZyCvars(env.MATCHZY_CVARS, {});
  const firstTo = parseSpinFirstTo(env.SPIN_FIRST_TO);
  const mapFor = format => format === '1v1awp' ? awpMap : map;
  const auth = 'Basic ' + Buffer.from(email + ':' + password).toString('base64');
  const claims = new Map();
  const idToClaim = id => [...claims.values()].find(c => c.providerId === id);
  const serverId = slot => pool[slot - 1].id;
  const path = slot => '/game-servers/' + serverId(slot);
  const bootTimeout = 180_000;

  async function api(route, { method = 'GET', fields, json = true } = {}) {
    const options = { method, redirect:'error', signal:AbortSignal.timeout(15000),
      headers:{ Authorization:auth, Accept:'application/json' } };
    if (fields) {
      const form = new FormData();
      for (const [k,v] of Object.entries(fields)) form.append(k,v);
      options.body = form;
    }
    const response = await fetcher(base + route, options);
    if (!response.ok) {
      const error = new Error('DatHost action failed (HTTP ' + response.status + ').');
      error.httpStatus = response.status;
      throw error;
    }
    if (json) return response.json();
  }

  function config(c) {
    const roster = (side, n) => Object.fromEntries(c.rosters[side].map((id, i) => [id, 'Player ' + (n + i)]));
    return {
      matchid: Number(c.providerId),
      num_maps: 1, maplist: [c.map], map_sides: ['team1_ct'], skip_veto: true,
      players_per_team: c.size, min_players_to_ready: c.size, clinch_series: true,
      team1: { id:c.teams[0], name:c.teams[0], players:roster(0, 1) },
      team2: { id:c.teams[1], name:c.teams[1], players:roster(1, c.size + 1) },
      spectators: { players:{} },
      cvars: {
        ...DEFAULT_1V1_CVARS,
        ...(FORMAT_CVARS[c.format] || {}),
        ...kindCvars(c.kind, c.firstTo),
        ...envCvars,
        // a cup's own first to N is a rule of that cup, so a site-wide setting cannot change it
        ...(c.kind === 'cup' ? kindCvars(c.kind, c.firstTo) : {}),
        matchzy_remote_log_url: publicOrigin + MATCHZY_WEBHOOK_PATH,
        matchzy_remote_log_header_key: 'Authorization',
        matchzy_remote_log_header_value: 'Bearer ' + c.eventToken,
      },
    };
  }
  function bracketConfig(c) {
    return {
      bracketid: Number(c.providerId), map: c.map, first_to: c.firstTo, loser_action: 'kick',
      players: [...c.bracketPlayers],
      bots: c.bracketPlayers.filter(isBotId),
      events_url: publicOrigin + MATCHZY_WEBHOOK_PATH, events_auth: 'Bearer ' + c.eventToken,
      cvars: { ...(FORMAT_CVARS[c.format] || {}), ...envCvars },
    };
  }
  function status(c) {
    const active = !c.terminal && !c.error && c.setup && !!c.address;
    return { providerId:c.providerId, address:active ? c.address : null, ready:active,
      joinBy:c.live ? null : c.joinBy ?? null, forfeit:Boolean(c.forfeit), liveScore:c.liveScore ?? null,
      status:c.error ? 'review' : c.canceled ? 'canceled' : c.nobody ? 'noshow' : c.terminal ? 'finished' : c.live && active ? 'running' : active ? 'ready' : 'starting',
      winner:c.winner ?? null, winnerTeam:c.winnerTeam ?? null, scores:c.scores ?? null, cancelReason:c.canceled ? 'MATCHZY_NO_WINNER' : null };
  }
  function finalize(c) {
    if (!c.seriesEnd || !c.mapResult || !c.live || c.terminal || c.error) return;
    if (c.seriesEnd.side !== c.mapResult.side) { c.error = true; return; }
    c.winnerTeam = c.seriesEnd.side;
    c.winner = c.rosters[c.seriesEnd.side][0];
    c.scores = c.mapResult.scores;
    c.terminal = true;
  }
  // SpinBracket plugin events. Each match is checked against the bracket order and the players that must be in it.
  const STAGES = ['semi_a', 'semi_b', 'final'];
  const waitTime = s => Number.isInteger(s) && s >= 1 && s <= 900;
  // The matches that may be played now: the next one in order, or both semifinals at once on the two-arena map.
  const isUp = (c, name) => c.setup && STAGES.includes(name) && !c.done.includes(name) &&
    (name === 'final' ? !!c.finalPair : name === 'semi_a' || c.arenas === 2 || c.done.includes('semi_a'));
  // The semifinals can end in either order. One nobody came to leaves one finalist, who wins, or none.
  function endStage(c, name, winner) {
    c.activeStages.delete(name); c.done.push(name);
    if (name === 'final') { c.winner = winner ?? 'none'; c.terminal = true; return; }
    c.through[name] = winner;
    if (!c.done.includes('semi_a') || !c.done.includes('semi_b')) return;
    const through = [c.through.semi_a, c.through.semi_b].filter(Boolean);
    if (through.length === 2) c.finalPair = through;
    else { c.winner = through[0] ?? 'none'; c.terminal = true; }
  }
  function pairFor(c, name) {
    const p = c.bracketPlayers;
    return name === 'semi_a' ? [p[0], p[1]] : name === 'semi_b' ? [p[2], p[3]] : c.finalPair;
  }
  function bracketEvent(c, body, yes) {
    const no = { accepted: false };
    switch (body.event) {
      case 'spin_bracket_loaded':
        c.setup = true;
        c.arenas = body.arenas === 2 ? 2 : 1;
        return yes;
      case 'spin_match_start': {
        const pair = pairFor(c, body.match);
        if (!isUp(c, body.match) || !pair || !Array.isArray(body.players) ||
            body.players.length !== 2 || body.players[0] !== pair[0] || body.players[1] !== pair[1]) return no;
        c.activeStages.add(body.match); c.live = true;
        return { ...yes, bracketEvent: { type: 'match_start', match: body.match } };
      }
      case 'spin_match_wait':
        if (!isUp(c, body.match) || c.activeStages.has(body.match) || !waitTime(body.seconds)) return no;
        return { ...yes, bracketEvent: { type: 'wait', match: body.match, seconds: body.seconds } };
      case 'spin_round_end': {
        const sc = body.score;
        if (!c.activeStages.has(body.match) || !Array.isArray(sc) || sc.length !== 2 || !sc.every(n => score(n) && n <= c.firstTo)) return yes; // late or odd: only shown to the players
        return { ...yes, bracketEvent: { type: 'score', match: body.match, score: [...sc] } };
      }
      case 'spin_match_void':
        // both players can also leave a running match at the same moment
        if (!isUp(c, body.match)) return no;
        endStage(c, body.match, null);
        return { ...yes, bracketEvent: { type: 'void', match: body.match } };
      case 'spin_match_end': {
        const pair = pairFor(c, body.match);
        const sc = body.score;
        // a forfeit can come before the match started: the opponent never joined
        const played = c.activeStages.has(body.match), walkover = body.forfeit === true && isUp(c, body.match);
        if (!pair || !(played || walkover) || !pair.includes(body.winner) || body.loser !== pair.find(x => x !== body.winner) ||
            !Array.isArray(sc) || sc.length !== 2 || !sc.every(score)) return no;
        const wi = pair.indexOf(body.winner);
        if (body.forfeit !== true && (sc[wi] !== c.firstTo || sc[1 - wi] >= c.firstTo)) return no;
        endStage(c, body.match, body.winner);
        return { ...yes, bracketEvent: { type: 'match_end', match: body.match, winner: body.winner, score: sc.join(' : '), forfeit: body.forfeit === true } };
      }
      case 'spin_bracket_end':
        return yes;
      case 'spin_bracket_error':
        c.error = true;
        return { ...yes, bracketEvent: { type: 'error' } };
      default:
        return yes;
    }
  }
  const side = b => b?.winner?.team === 'team1' ? 0 : b?.winner?.team === 'team2' ? 1 : null;
  const sameRoster = (list, roster) => Array.isArray(list) && list.length === roster.length &&
    new Set(list.map(p => p?.steamid)).size === roster.length && list.every(p => roster.includes(p?.steamid));
  const exactTeam = (body, c, i) => {
    const t = body['team' + (i+1)];
    return t?.id === c.teams[i] && t?.name === c.teams[i];
  };

  return {
    slotCount: pool.length,
    servers: pool.map(({ region, slots }) => ({ region, slots })),
    // SPIN_BRACKET_ONE_SERVER=yes: a Spin Counter 1v1 bracket runs on one server through the SpinBracket plugin.
    bracketOnOneServer: env.SPIN_BRACKET_ONE_SERVER === 'yes',
    // Boot the server ahead of time so a match can load the moment its table is ready.
    async warm({ slot }) {
      slot = checkSlot(slot);
      const prev = claims.get(slot);
      if (prev && !prev.warm && !(prev.terminal && prev.winner)) return { warm:false };
      const server = await api(path(slot));
      if (server.id !== serverId(slot) || server.game !== 'cs2') throw new Error('MatchZy requires a verified CS2 server.');
      if (server.on && !adopt && !prev?.owned) throw new Error('MatchZy server is on but unmanaged.');
      if (!server.on) await api(path(slot)+'/start',{ method:'POST', fields:{allow_host_reassignment:'false'}, json:false });
      claims.set(slot, { warm:true, owned:true, terminal:true, winner:'warm', providerId:null });
      return { warm:true };
    },
    async start({ slot, matchId, players, teams, format = '1v1', kind = 'classic', map: tableMap, webhookToken, bracket = false, firstTo: ownFirstTo }) {
      slot = checkSlot(slot);
      // a cup brings its own first to N; every other match uses SPIN_FIRST_TO
      const matchFirstTo = ownFirstTo === undefined ? firstTo : parseSpinFirstTo(ownFirstTo);
      // A bracket run: 4 players [semi A p1, semi A p2, semi B p1, semi B p2]; the plugin plays both semis and the final.
      if (bracket && (!Array.isArray(players) || players.length !== 4)) throw new Error('Invalid MatchZy match parameters.');
      if (bracket) teams = [[players[0], players[2]], [players[1], players[3]]];
      const rosters = Array.isArray(teams) ? teams.map(x => Array.isArray(x) ? [...x] : []) : Array.isArray(players) ? [[players[0]],[players[1]]] : null;
      const all = rosters?.flat() ?? [];
      if (typeof matchId !== 'string' || !safeId.test(matchId) || !rosters || rosters.length !== 2 || !rosters[0].length ||
          rosters[0].length !== rosters[1].length || rosters[0].length > 5 || new Set(all).size !== all.length ||
          // test bots only in a SpinBracket run: MatchZy itself cannot seat them
          !all.every(id => validSteam(id) || (bracket && isBotId(id))) ||
          !safeToken(webhookToken) || typeof format !== 'string') throw new Error('Invalid MatchZy match parameters.');
      // The table's own map (picked when it was opened); falls back to the env default for the format.
      const matchMap = tableMap === undefined || tableMap === null || tableMap === '' ? mapFor(format)
        : /^\d{6,20}$/.test(tableMap) ? tableMap : parseMatchZyMap({ MATCHZY_MAP: tableMap });
      const prev = claims.get(slot);
      if (prev && (!prev.terminal || !prev.winner || prev.stopping)) throw new Error('MatchZy slot is busy or needs manual reconciliation.');
      let providerId;
      do { providerId = String(randomInt(1_000_000_000,2_147_483_647)); } while (idToClaim(providerId));
      const c = { providerId, matchId, map: matchMap, kind, firstTo: matchFirstTo, rosters, bracket, bracketPlayers: bracket ? [...players] : null, arenas: 1, activeStages: new Set(), done: [], through: {}, finalPair: null, size:rosters[0].length, format, teams:['Spin-'+providerId+'-1','Spin-'+providerId+'-2'],
        eventToken:webhookToken, configToken:randomBytes(32).toString('base64url'), startedAt:Date.now(),
        owned:false, posted:false, submitting:false, submitted:false, setup:false, live:false, terminal:false, error:false, address:null };
      claims.set(slot,c);
      try {
        const server = await api(path(slot));
        const mine = prev?.owned || adopt;
        if (server.id !== serverId(slot) || server.game !== 'cs2' || typeof server.on !== 'boolean' ||
            (!mine && (server.on || server.booting !== false))) {
          throw new Error('MatchZy requires a verified CS2 server; a new slot must be stopped.');
        }
        c.posted = true;
        // Already running or booting (warm-up): no second start call; the config loads as soon as it is up.
        if (!server.on) await api(path(slot)+'/start',{ method:'POST', fields:{allow_host_reassignment:'false'}, json:false });
        c.owned = true;
        return { providerId, address:null, ready:false };
      } catch (e) {
        if (!c.posted || [400,401,403,404,409,422,507].includes(e.httpStatus)) {
          if (prev) claims.set(slot,prev); else claims.delete(slot);
          throw e;
        }
        c.error = true;
        throw Object.assign(new Error('MatchZy boot outcome uncertain; inspect the dedicated DatHost server before retrying.'),{uncertain:true});
      }
    },
    async poll({slot,providerId}) {
      slot = checkSlot(slot);
      const c = claims.get(slot);
      if (!c || c.providerId !== providerId) throw new Error('Unknown MatchZy reservation.');
      if (c.terminal || c.error || c.stopping || !c.owned || c.submitting) return status(c);
      // a bracket also has to change to the workshop map before the plugin reports in
      if (Date.now() - c.startedAt > (c.bracket ? bootTimeout * 2 : bootTimeout) && !c.setup) {
        c.error = true;
        return status(c);
      }
      const running = await api(path(slot));
      if (claims.get(slot)!==c || c.stopping || c.terminal || c.error || c.submitting) return status(c);
      if (running.id !== serverId(slot) || running.game !== 'cs2') throw new Error('MatchZy server identity changed.');
      if (running.on !== true || running.booting !== false) { c.address=null;return status(c); }
      c.address = addr(running);
      if (!c.submitted) {
        c.submitting = true;
        // Only fixed syntax + vetted HTTPS origin + numeric path + random base64url text is interpolated.
        const command = c.bracket ? 'spin_bracket_load_url' : 'matchzy_loadmatch_url';
        const line = command + ' "' + publicOrigin + MATCHZY_CONFIG_PREFIX + providerId + '.json" "Authorization" "Bearer ' + c.configToken + '"';
        try {
          await api(path(slot)+'/console',{method:'POST',fields:{line},json:false});
          c.submitted = true;
        } catch {
          // Do not fire the console command twice if its outcome is uncertain.
          c.error = true;
        } finally { c.submitting = false; }
      }
      // MatchZy waits forever for a missing player, so the SpinBracket plugin on the same server watches a duel.
      if (c.setup && !c.live && !c.watched && !c.bracket && c.size === 1) {
        c.watched = true;
        const line = 'spin_watch_url "' + publicOrigin + MATCHZY_CONFIG_PREFIX + providerId + '.json" "Authorization" "Bearer ' + c.configToken + '"';
        try { await api(path(slot)+'/console',{method:'POST',fields:{line},json:false}); }
        catch { c.watched = false; }
      }
      return status(c);
    },
    getConfig({providerId,authorization}) {
      if (typeof providerId !== 'string' || !numericID.test(providerId)) return null;
      const c = idToClaim(providerId);
      if (!c || !c.owned || !(c.submitting || c.submitted) || c.terminal || c.error || c.stopping ||
          !bearer(authorization,c.configToken)) return null;
      c.configFetched = true;
      return c.bracket ? bracketConfig(c) : config(c);
    },
    acceptEvent({authorization,body}) {
      if (!Number.isSafeInteger(body?.matchid) || !numericID.test(String(body.matchid))) return {accepted:false};
      const providerId = String(body.matchid), c = idToClaim(providerId);
      if (!c || !c.owned || !c.configFetched || c.stopping || !bearer(authorization,c.eventToken)) return {accepted:false};
      const yes = {accepted:true,providerId};
      if (c.terminal || c.error) return yes; // authenticated repeat cannot change a terminal outcome
      if (c.bracket) return bracketEvent(c, body, yes);
      switch (body.event) {
        case 'series_start':
          if (body.num_maps !== 1 || !exactTeam(body,c,0) || !exactTeam(body,c,1)) return {accepted:false};
          c.setup = true;
          break;
        case 'going_live':
          if (body.map_number !== 0 || !c.setup) return {accepted:false};
          c.live=true;
          break;
        case 'round_end': {
          // only shown to the players; map_result decides the match
          const now = [body.team1?.score,body.team2?.score];
          if (c.live && [0,1].every(i => exactTeam(body,c,i)) && now.every(score)) c.liveScore = now;
          return yes;
        }
        case 'spin_match_wait':
          if (!c.setup || !waitTime(body.seconds)) return {accepted:false};
          c.joinBy = Date.now() + body.seconds * 1000;
          break;
        case 'spin_no_show': {
          const all = c.rosters.flat();
          if (!c.setup || c.size !== 1 || !Array.isArray(body.present) || !body.present.every(id => all.includes(id))) return {accepted:false};
          const here = c.rosters.findIndex(r => body.present.includes(r[0]));
          if (c.live || all.every(id => body.present.includes(id))) return yes;
          if (here < 0) c.nobody = true;
          else { c.winnerTeam = here; c.winner = c.rosters[here][0]; c.forfeit = true; }
          c.terminal = true;
          return yes;
        }
        case 'map_result': {
          const winning = side(body), scores = [body.team1?.score,body.team2?.score];
          if (body.map_number !== 0 || !c.setup || !c.live || winning===null ||
              ![0,1].every(i => exactTeam(body,c,i) && sameRoster(body['team'+(i+1)].players, c.rosters[i])) ||
              !scores.every(score) || scores[winning] <= scores[opposite(winning)]) return {accepted:false};
          if (c.mapResult && (c.mapResult.side!==winning || c.mapResult.scores.some((n,i)=>n!==scores[i]))) c.error=true;
          else c.mapResult={side:winning,scores};
          break;
        }
        case 'series_end': {
          if (!c.setup) return {accepted:false};
          if (body.winner?.team==='none') {
            c.canceled=true;c.terminal=true;return yes;
          }
          const winning = side(body), scores = [body.team1_series_score,body.team2_series_score];
          if (winning===null || scores[winning]!==1 || scores[opposite(winning)]!==0) return {accepted:false};
          if (c.seriesEnd && c.seriesEnd.side!==winning) c.error=true;
          else c.seriesEnd={side:winning};
          break;
        }
        default:
          return yes; // authenticated routine MatchZy events need not be stored
      }
      finalize(c);
      return yes;
    },
    async stop({slot}) {
      slot=checkSlot(slot);
      const c=claims.get(slot);
      if (c && !c.owned && c.posted) throw new Error('MatchZy boot outcome unknown; verify this DatHost server manually.');
      if (!c?.owned || c.stopping) return {stopped:false};
      c.stopping=true;
      try {
        await api(path(slot)+'/stop',{method:'POST',json:false});
        if (claims.get(slot)===c) claims.delete(slot);
        return {stopped:true};
      } finally { c.stopping=false; }
    },
  };
}
