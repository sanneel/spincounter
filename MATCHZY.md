# MatchZy test integration
No real payments. Requires explicit operator control of one or two dedicated DatHost CS2 test servers. Using this adapter can start an already-rented server and incur usage. Do not turn it on without approval.

## Environment
- `PROVIDER_MODE=matchzy` (default remains mock)
- `MATCHZY_ACK_DEDICATED_TEST=yes`
- `MATCHZY_SMOKE_TWO_PLAYERS=yes`: one 1v1, requires only slot 1; unset for four seats, two parallel semis, and final.
- `MATCHZY_ONE_SERVER=yes` optional: four players on one server. Semifinal A plays first, semifinal B waits in a queue and starts after it, then the final, all on server slot 1. Slower, but no second server is needed.
- `MATCH_TIMEOUT_MINUTES` optional, default 60 (10-240): a single match that runs longer is cancelled, test points are refunded and the server is stopped.
- `DATHOST_EMAIL`, `DATHOST_PASSWORD`, `DATHOST_SERVER_1_ID`, plus `DATHOST_SERVER_2_ID` in four-player mode with two servers.
- "Cancel match" refunds the entries and stops the server(s). The operator can always use it. The player who created a 1v1 or 5v5 match can use it until play begins. After the wheel has spun only the operator can cancel, so nobody can undo a bad result. Before a match is full any seated player can leave the table.
- No-shows: in a one-server SpinCounter bracket and in 1v1 a player who is not on the server in time forfeits (5 minutes, 2 minutes for later bracket matches). This is done by the SpinBracket plugin, 0.4.0 or newer; see plugin/README.md.
- `MATCHZY_MAP` optional, default de_dust2. Official names (`de_`, `cs_`) and aim-style names (`aim_`, `awp_`, `fy_`) that are installed on the server.
- `MATCHZY_WORKSHOP_MAP_ID` optional: numeric Steam Workshop ID of a 1v1 map (e.g. an aim map). Wins over `MATCHZY_MAP`; MatchZy loads it with `host_workshop_map`. Try it once on the server console (`host_workshop_map <id>`) before relying on it.
- `MATCHZY_CVARS` optional: match rules sent inside each match config, `name value` pairs separated by `;` or new lines, e.g. `mp_maxrounds 24; mp_startmoney 16000; mp_buy_anywhere 1; mp_roundtime 1.5`. MatchZy re-applies them right after `live.cfg`, so they win over the server's config files. Built-in 1v1 defaults: `mp_maxrounds 16`, `mp_overtime_enable 1`, `mp_halftime 1`, `bot_quota 0`, `mp_autoteambalance 0`, `mp_limitteams 0`. Passwords, rcon, `get5_*`, remote-log and map-changing settings are refused at startup. The knife round is already skipped: player 1 always starts CT. Steam access list and canonical public HTTPS Render origin follow README.
- Turn on MetaMod, CounterStrikeSharp, and MatchZy on those specific servers; keep native DatHost Match API and Retakes disabled. Confirm the installed MatchZy release against this protocol before starting both servers. Follow the host's terms and configure the dedicated game servers appropriately, including restricting access.

## Server pool
- `GAME_SERVERS="serverId:region:slots, serverId:region:slots"` (e.g. `abc123:de:12, def456:de:5`) adds any number of DatHost servers. It replaces `DATHOST_SERVER_1_ID` / `_2_ID`. region is a short code (`de`, `tr`, `us`, …); slots is the player limit bought for that server.
- A match goes to the smallest free server that fits it in the table's region: 5v5 needs 10 slots, 2v2 needs 4, a one-server Spin bracket 4, a duel 2. With two or more regions the table creator picks one.
- Every server in the pool needs MetaMod, CounterStrikeSharp and MatchZy; servers that may host a one-server bracket also need SpinBracket.

## FACEIT levels, stats and smurf checks
- `FACEIT_API_KEY` (a server-side key from the FACEIT developer portal) turns on FACEIT: every player sees their level, ELO and lifetime stats (matches, win rate, K/D, headshots, ADR), players see each other's level, and a creator can allow any level range (for example up to level 6). Without the key the feature is hidden.
- `LEETIFY_API_KEY` (free, from leetify.com/app/developer) adds a second source: how many CS2 matches an account has outside FACEIT. csstats.gg has no API and answers servers with a Cloudflare challenge, so it is not used. Leetify allows 60 requests a minute; the site keeps to 50 and caches answers for 12 hours.
- Players are matched to FACEIT by their Steam ID. No CS2 FACEIT profile means they cannot join a limited table. Answers are cached for 10 minutes.
- Smurf checks (risk.mjs), each threshold set in the back office under Smurf rules: a **warning** when FACEIT stats are far above the average for the player's level (K/D alone, or two of win rate, headshots and ADR); a **"new account" tag** when the account has few matches on FACEIT and on Leetify; an automatic **ban** when a warned or tagged account keeps winning here (default: 70% or more of at least 10 matches). Level averages start as estimates and switch to measured ones once 10 checked players of a level have 20+ FACEIT matches. Lifting a ban by hand marks the player reviewed, so the automatic ban does not return.
- Check FACEIT's developer terms for your use before turning this on in public.

## Tables (multi-table lobby)
- Players create tables from the site: Spin Counter or a plain table (winner side takes the pot), format 1v1, 2v2, 5v5 or 1v1 AWP, any stake from 1 to 1000 test points.
- Challenge a friend opens a private 1v1: for one friend only, or for whoever opens the link first. It uses a server like any other table and closes after OPEN_MATCH_MINUTES if nobody accepts.
- While a match runs, the match room shows the round score from the server's round events. It never decides a match: only the match result does.
- The Spin Counter wheel (wheel.mjs) spins when all four seats are ready and sets the prize as a multiple of one entry. Default: five slices, 3x 85%, 4x 7.6%, 5x 5.6%, 10x 1.5%, 50x 0.3%, so 3.434 of the 4 entries are paid back on average (85.85%) and the house keeps 14.15%. The operator changes it in the back office (/admin, Wheel); matches already open keep the wheel they opened with. Every spin is HMAC-SHA256(seed, match id) with the seed's hash shown before the spin and the seed after it, so players can check it.
- Ready check: once a match is full, players have READY_SECONDS (default 90) to press Ready; anyone who has not is removed with their entry refunded. An open match with no change for OPEN_MATCH_MINUTES (default 45) closes and refunds.
- Back office protection: `ADMIN_STEAMID` is required on the live site (a reset database never hands the host role to the first visitor). Anyone but the signed-in host gets a plain 404 for /admin, its files and /api/admin/*, the same answer as a page that does not exist, so a scan cannot tell it is there; the pages carry X-Robots-Tag noindex. The host then unlocks it with a 6-digit authenticator code (`ADMIN_TOTP_SECRET`, made with `node admin-totp.mjs`, kept only in the Render dashboard and the authenticator app). It stays unlocked for `ADMIN_UNLOCK_MINUTES` (default 30) idle minutes; each code works once; 5 wrong codes in 15 minutes lock it for 15 minutes; every unlock and wrong code is in the Log. Approving a crypto withdrawal asks for a fresh code every time. Without `ADMIN_TOTP_SECRET` the back office stays locked on the live site (a local test run opens without a code).
- Back office at /admin (host only): profit, margin and entries for today, 7 and 30 days; wheel results against the set chances; every live match with close-and-refund; game servers (unblock after checking by hand); players with search, FACEIT and Leetify numbers next to their level's average, ban and lift; the watchlist of flagged players; the wheel and smurf rule editors; and a log of every operator and automatic action.
- One DatHost server runs one match at a time. With only DATHOST_SERVER_1_ID set, ready tables wait in a queue; add DATHOST_SERVER_2_ID for two matches at once. 5v5 needs a server with at least 10 slots.
- MATCHZY_PREWARM (default on, set no to disable): the server is booted as soon as someone opens or joins a table, so a match loads in seconds instead of waiting ~2 minutes. It stays on while tables are open and stops after SERVER_IDLE_STOP_MINUTES (default 10) with no open tables.
- MATCHZY_ADOPT_RUNNING (default on): a server that is already running is taken over instead of refusing to start. Set no to require a stopped server.
- Maps are per table: maps.json lists the maps for each format (official names or workshop IDs; `"kinds": ["spin"]` keeps a map for SpinCounter only); the creator picks one, or pastes any workshop link (turn that off with MAPS_ALLOW_CUSTOM=no). MATCHZY_MAP / MATCHZY_WORKSHOP_MAP_ID are only the fallback when a format has no map in the list.
- 1v1 AWP: everyone spawns with an AWP, buying is off. Optional MATCHZY_AWP_MAP or MATCHZY_AWP_WORKSHOP_MAP_ID picks a separate map for it.
- Round rules: 1v1, 2v2 and 1v1 AWP use a 2 s freeze time and 2 s between rounds (no team intro). Spin Counter matches are first to 13 round wins (mp_maxrounds 25, no halftime or overtime); set SPIN_FIRST_TO (1 to 16) on Render to change it, e.g. 3 for short tests. A cup has its own first to N (see CUPS.md). Anything set in MATCHZY_CVARS overrides these.
- MatchZy match IDs are 10-digit numbers below 2147483647 (MatchZy rejects larger ones).

Skin packs have their own settings, see PACKS.md.

## Server flow
The adapter starts the configured CS2 instances and does not order new services. It uses the console API to load a redeemable per-match JSON over HTTPS. The config is not public: it requires its own per-match authorization header. The result callback uses a different per-match authorization header. No passwords are returned to the browser. Share the game address only after the configured instance boots and MatchZy reports series_start. For match completion the adapter checks going_live, an authenticated map_result with the exact roster and consistent score, and series_end. The website rejects duplicate settlements. A no-winner event or unresolved match does not settle any award. If setup times out or an API POST outcome is ambiguous, inspect the DatHost panel and verify stopped state before retrying.
Balances, sign-ins and results are in the database, but tables and queues are in RAM: a restart refunds every held entry, ends running matches and can leave rented instances running. Use autostop as a backstop and check off status in the panel after every first test. Before any broader launch use a lasting disk, explicit operator oversight and environment-appropriate secrets. This build was fixture-tested, not verified against live DatHost or MatchZy.

## Sources
https://dathost.com/docs/cs2-platform-onboarding
https://dathost.com/reference/cs2-servers-rest-api
https://help.dathost.net/article/133-cs2-practice-and-scrims
https://shobhit-pathak.github.io/MatchZy/match_setup/
https://shobhit-pathak.github.io/MatchZy/configuration/
