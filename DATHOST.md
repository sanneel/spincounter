# DatHost optional test adapter

**No longer used.** `server.mjs` accepts only `PROVIDER_MODE=mock` or `matchzy` and does not load `provider.mjs`. Kept for reference; for game servers see `MATCHZY.md`.

Default provider is `mock` and makes no DatHost requests. It returns UUID reservations and TEST-NET-1 addresses only. This repo deliberately does **not** buy, clone, delete, or configure any server. No real-money flow is implemented.

## Live preconditions (only after approval)

- Two existing, dedicated, **stopped** CS2 servers on the same DatHost account; not two slots on one instance and not shared with other matches. Each configured ID must represent real control-panel property belonging to the account, already usable for this test. DatHost bills while a server is running even after match end or cancellation. Enable inactivity autostop on both servers as a fail-safe through the account owner's authorized process.
- Match API is primarily for 5v5. DatHost says 1v1 can work if competitive rules are preserved, but is not officially supported. Preconfigure both servers for round-based play, no bots, working halves, an even `mp_maxrounds`, and a suitable map; live-test roster enforcement, readiness, scoring and teardown before relying on it. Avoid workshop maps until tested. This adapter sets one player per team and uses DatHost's own match plugin; enabling it can permanently enable Metamod on those test servers. Do not run MatchZy and DatHost Match API control simultaneously on either server.
- Separate phase if the existing MatchZy setup is the desired authority: use DatHost as a plain game server host, not the native CS2 Match API, and separately review the authorized MatchZy version/config and result-event channel. This adapter does not implement MatchZy provisioning, console/RCON access, or MatchZy ingestion.
- Use one backend instance and dedicated test servers. State/reservations are in memory, not distributed or durable. On restarts, timeouts, ambiguous POSTs or failed cleanup, inspect the DatHost console/control panel manually rather than retrying as if no match exists; the provider refuses to acquire a server it cannot verify as stopped, and never stops a server whose ownership it cannot establish. Never run two app instances against the same pair simultaneously.
- Backend origin must be HTTPS and publicly reachable by DatHost. Ingest `POST /api/dathost/webhook` as a signal only, validate the exact per-match bearer token, then poll DatHost. Provide connection details only to authorized members of that specific match.

Set these privately in the backend environment, never in frontend, Git, or chat:

```dotenv
PROVIDER_MODE=dathost
APP_ORIGIN=https://your-service.onrender.com
DATHOST_EMAIL=your-account-email
DATHOST_PASSWORD=your-account-password
DATHOST_SERVER_1_ID=your-first-dedicated-cs2-server-id
DATHOST_SERVER_2_ID=your-second-dedicated-cs2-server-id
DATHOST_ACK_UNSUPPORTED_1V1=yes
DATHOST_MAP=de_dust2
```

APP_ORIGIN can also be derived from RENDER_EXTERNAL_URL by the application. The match API restarts any server already on the selected match slot, so only reuse a slot after the earlier match is finished and verified. If GOTV or demo retention is required, wait for documented GOTV shutdown before reusing or stopping that slot; this test does not promise demo retention. Stop both active slots on completion and handle cleanup errors. No DatHost or Render account authorization, live provisioning, real CS2 client connection, or charges were tested.

## API and tests

`makeProvider({fetcher, mode, env, origin})` exposes:

- `start({slot, matchId, players, webhookToken})` → `{providerId,address,ready}`. The two players are ordered SteamID64 strings. Live mode validates the selected existing server, then creates a match with `team_size: 1` and assigns input order as team1/team2. It returns no connection address until readiness is independently confirmed. The match webhook sets `authorization_header` to `Bearer <token>`.
- `poll({slot,providerId,players?})` → `{providerId,address,ready,status,winner,scores,cancelReason}`. Live final results require the expected provider match/server IDs, original roster and team assignments, a recorded `match_ended` event, completion flag, no cancel reason and a non-tied final score. `winner` is a SteamID64 string or null. Result ambiguity is `review`, not a win. Readiness requires the documented map-ready or match-start event plus single-server GET confirming running and no longer booting.
- `stop({slot})` stops only a verified server reservation owned by this provider instance. A start with an uncertain outcome is deliberately not retried and requires operator reconciliation. It does not buy, cancel subscriptions, stop unrelated servers, or delete servers.
- `verifyDatHostWebhook(header, token)` authenticates a header. `parseDatHostWebhook(body)` extracts the documented match object ID, server ID, and newest event as a polling hint. Neither trusts webhook scores.

Run `node --test provider.test.mjs`; all live-path fixtures inject a fake fetch. They never call DatHost.

Primary sources: [DatHost CS2 platform onboarding](https://dathost.com/docs/cs2-platform-onboarding), [supported formats](https://dathost.readme.io/docs/cs2-match-api-introduction), [start match](https://dathost.com/reference/post_api-0-1-cs2-matches), [retrieve match](https://dathost.com/reference/get_api-0-1-cs2-matches-match-id), [webhooks](https://dathost.readme.io/docs/cs2-match-api-webhooks), [server GET](https://dathost.com/reference/get_game_server_item), [server stop](https://dathost.com/reference/post_game_server_stop).
