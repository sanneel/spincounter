# SpinCounter

CS2 wagering lobby. Players sign in with Steam, sit at tables, play on DatHost servers through MatchZy or our SpinBracket plugin, and the site settles the stakes. `render.yaml` runs it on test points; `deploy/aws/` is for the live site. Crypto payments exist, are off by default and have only been set up for testnets.

Node 22.13 or newer, ES modules, no framework and no build step. The browser code is plain HTML, CSS and JS in `public/`.

## Commands
- Install: `npm ci`
- All tests: `npm test`
- One file: `node --test security.test.mjs`
- The same tests on a real PostgreSQL, started on this computer: `npm run test:pg`, or `npm run test:pg store.test.mjs`. Run it after any change to SQL
- Run locally: `LOCAL_TEST_LOGIN=yes PORT=3000 npm start`, then open http://127.0.0.1:3000. This gives ten fake Steam accounts, a mock game server and `/admin` without a code. The first account is the host.
- Load test: `node loadtest.mjs`

Tests use fake Steam, DatHost, FACEIT and chain clients. They need no network and no keys, and must stay that way.

## Where things are
| File | What it does |
| --- | --- |
| `server.mjs` | HTTP routes, Steam sign-in, sessions, admin access, static files, settings from the environment |
| `static.mjs` | Sends the files in `public/`: compressed once, `?v=<hash>` added to every link so browsers keep them for a year |
| `telemetry.mjs` | Times every route and outside call; the back office's Speed tab and OpenTelemetry |
| `tables.mjs` | Tables, seats, ready check, server queue, brackets, settlement, parties |
| `pg.mjs`, `pg-worker.mjs` | PostgreSQL behind the same calls as `node:sqlite` |
| `deploy/aws/` | The AWS server and database, the update script, the guide |
| `store.mjs` | The database: balances, holds, ledger, bonus, sessions, results, bans, player reports, admin log |
| `playerkey.mjs` | The key players see instead of someone's SteamID |
| `friends.mjs` | Friend requests and friends lists |
| `wheel.mjs` | Wheel odds and the provably fair spin |
| `packs.mjs`, `packs.json` | Cases (packs in the code): chances from live prices, opening up to five at once, latest wins, selling back, sending to Steam |
| `progress.mjs` | Weekly missions and ranks: free cases for playing. Off when cases are off |
| `csboard.mjs` | CSBoard: skin prices without a key, buying skins and selling players' skins with one |
| `skin-deposits.mjs` | Top-ups with CS2 skins: prices, the trade offer, the hold, credit, reviews |
| `promotions.mjs` | The creator code's bonus, wagering, daily pack, referrals, linked accounts, and the settings of missions and ranks |
| `cups.mjs` | Free 1v1 cups and the Daily Champion: sign-up, bracket, prizes, back office. Rules in `CUPS.md`; `node cups-demo.mjs` shows them with fake players |
| `partners.mjs` | Creators: applications, their codes, their share of what the house keeps, views, payouts |
| `matchzy-provider.mjs`, `servers.mjs` | DatHost control, MatchZy and SpinBracket configs and webhooks |
| `faceit.mjs`, `leetify.mjs`, `risk.mjs` | Player levels and smurf checks |
| `totp.mjs`, `admin-totp.mjs` | Authenticator codes for the back office |
| `crypto/wallet.mjs`, `crypto/monitor.mjs` | Deposits, withdrawals and KYC on the web server |
| `nowpayments.mjs` | Deposits through NOWPayments: create, webhook, credit, reviews |
| `crypto/signer.mjs`, `crypto/sweeper.mjs`, `crypto/journal.mjs` | Run on the separate signer machine that holds the keys |
| `plugin/SpinBracket` | C# plugin for CounterStrikeSharp; the built dll is in `plugin/dist` |
| `public/style.css`, `public/lobby.css` | Colours, fonts and shared parts of every page; the menu, top bar and dialogs. New pages use these, with no colours of their own |
| `public/app.js`, `public/admin.js` | Lobby and back office pages |
| `public/lobby-wallet.js` | The Wallet page in the lobby and the withdraw window (NOWPayments money) |
| `public/wallet.js` | The `/wallet` page for the own-chain money in `crypto/`; without it, `/wallet` goes to the lobby's Wallet |
| `public/deposit.js`, `public/deposit.css` | The top up window: every link to `/wallet` opens it, except the menu's Wallet link. Its frame is also the withdraw window's. Also the cards in the corner that say how a top-up is doing after the window is closed |
| `payouts.mjs` | Withdrawal requests for the NOWPayments money; the host sends the coins by hand, or releases an automatic payout |
| `art/cases/` | Draws the pictures of the cases in Blender: the box in `case.py`, one look per case in `themes.py`; `recolor.py` paints finished pictures in new colours |
| `public/qr.js` | Draws the QR code of a payment address |
| `public/terms.html` | Terms and Conditions at `/terms`. The owner's text for the planned skins and Points model; do not reword it. The draft notice stays until the site works that way (no wheel, no packs) and the brackets are filled in |
| `public/cups.js`, `public/cups.css`, `public/admin-cups.js` | The cup page, the champion in the lobby, the Cups tab of the back office |
| `public/packs.js`, `public/packs.css` | Cases: the list, a case with its reel, the row on the home page, My skins. Links with `data-cases` hide when cases are off |
| `public/alerts.js`, `public/ticker.js` | Sound, browser notifications, tab title and the timer that keeps running in a hidden tab |

More detail: `MATCHZY.md` (game servers, all settings), `PACKS.md` (cases, missions, ranks and CSBoard), `CRYPTO.md` (payments), `NOWPAYMENTS.md` (NOWPayments deposits, setup on Render), `SKIN-DEPOSITS.md` (top-ups with skins), `deploy/aws/README.md` (AWS), `deploy/signer/README.md` (signer machine), `plugin/README.md`, `CLIPS.md`. `README.md`, `START_HERE.txt`, `CRYPTO.md` and `deploy/aws/README.md` are in Georgian; keep them in Georgian.

## Rules for money
- Every balance change goes through `store.mjs` inside `tx()` and writes a ledger row. Never update a balance on its own. `tx()` cannot be nested.
- A stake is held before the player gets the seat. A table settles or refunds once, never both.
- Balances hold cents, since cases cost from 0.10 and skins sell for cents. Round to cents before comparing or adding (`credit` does). Entries, top-ups and withdrawals stay whole S$. Bonus S$ is separate and only pays for wheel entries.
- Once the wheel has spun, only the operator can cancel. A refund a player can trigger after seeing the result breaks the odds.
- No-shows forfeit; see `no-show.test.mjs`. When nobody is left in a SpinCounter match the prize is split, never refunded.
- Challenges (private 1v1 tables, `t.private`) settle like any 1v1 but stay out of the lobby, Quick Play, recent results and the leaderboard, so friends cannot pass points to each other to climb it.
- Free cases are paid out of what the house earned: XP is what it kept from an entry in cents, and only matches with a house share count, never challenges. Keep it that way, or two accounts can farm them.
- Packs give back 90% of their price on average (`PACK_RETURN`). If a price or chance moved since the player saw it, the opening is refused and nothing is taken. Bonus S$ never pays for packs.
- A skin is marked `sending` before CSBoard is called. An unclear answer stays `sending`: never buy again and never hand the skin back while the order could still exist.
- The odds a player saw when joining do not change for that table (wheel and commission).

## Database
- `DATABASE_URL` (postgres://) uses PostgreSQL, `DATABASE_PATH` a SQLite file. The live site is on PostgreSQL; SQLite is for this computer and the tests.
- Write SQL that runs on both: `ON CONFLICT` instead of `INSERT OR`, `GREATEST` instead of `MAX(a,b)`, `IS DISTINCT FROM`, `COUNT(*) FILTER`, every selected column in `GROUP BY`, `db.columns(table)` instead of `PRAGMA`. Column types are SQLite's; `toPg()` in `pg.mjs` changes them. An amount that can hold cents is `NUMERIC`, never `INTEGER`.
- Queries are synchronous on purpose: nothing runs between reading a balance and changing it. The site waits for each one, so keep them few and fast, and the database in the same zone.
- Postgres can be away for a moment. Then a change throws an error with `offline: true` and nothing is saved. What a finished match owes goes through `store.surely()` and is written when the database is back. If a COMMIT gets no answer, the process ends and the next start reads what was saved.
- One server process per database. A second one is refused.

## Rules for security
- The web server never holds a private key. The signer does not trust the website: it checks every payout against its own limits and its own journal.
- Withdrawals are off unless `CRYPTO_WITHDRAWALS_ENABLED=true`.
- A NOWPayments deposit is credited only after the signature check and `GET /v1/payment/{id}`, once, with the `credited` flag set in the same `tx()`.
- A skin deposit is credited only when CSBoard itself answers `completed` (`GET /v1/sell/orders/{id}`), once, with the `credited` flag set in the same `tx()`. Never during the hold, and never from what a webhook says.
- Withdrawals need a person and a fresh authenticator code. An automatic NOWPayments payout also needs the code from NOWPayments: never store that 2FA secret on the server.
- A real skin leaves only with real payments, an approved KYC, the host's fresh code and the player's own trade link. Never for test points.
- For anyone but the host, `/admin` and `/api/admin/*` answer with the same 404 as a page that does not exist.
- Throw `fail(status, message)` for errors the player should see. Any other error becomes "Server error" and is logged without details for the visitor.
- The content security policy blocks inline scripts, inline styles and `onclick=` style attributes. Put them in the js and css files.
- Escape or use `textContent` for anything that comes from a player, Steam or FACEIT.
- Never send a player someone else's SteamID, balance or party codes. Use `keyOf(id)` from `playerkey.mjs`; profiles (`/api/player/:key`) show no money.
- A new file in `public/` is served only after it is added to `PUBLIC` (pages: `assets`) in `server.mjs`. A new style sheet for the lobby goes in `LOBBY_CSS` there: the lobby loads them all as `/site.css`.
- Webhooks are checked with a separate token per match. Keep the exact roster and score checks.
- Secrets live in the Render dashboard, in AWS Parameter Store or on the signer machine. Never in the code, the docs, the tests or a log line.

## Working here
- Match the code around you: short names, one space of indentation, few helper layers, no new dependency without a good reason.
- Comment only when the reason is not clear from the code. Plain words, no double hyphens.
- A bug fix comes with a test that fails without it. Security tests go in `security.test.mjs`.
- Check visual changes in a browser at desktop and phone width.
- If a rule players can see changes, update the FAQ in `public/index.html` and the matching .md file.
- Changes in `crypto/signer.mjs`, `sweeper.mjs`, `journal.mjs` or `utxo.mjs` reach the signer machine only after `deploy/signer/bundle.ps1` and `spincounter-signer update`.
- The plugin needs the .NET 10 SDK (`apt-get install dotnet-sdk-10.0` on Ubuntu 24.04). If you change the C# code and cannot build it, say so: the dll in `plugin/dist` is then out of date.

## Ask first
- Starting a real DatHost server or using `PROVIDER_MODE=matchzy` with real credentials (it costs money).
- Turning on `CRYPTO_PAYMENTS` or `CRYPTO_MAINNET` anywhere, or sending any transaction.
- Setting any `NOWPAYMENTS_` key anywhere, or `CRYPTO_WITHDRAWALS_ENABLED=true`.
- Setting `SKIN_DELIVERY=yes`, `SKIN_DEPOSITS=yes` with live payments, or `CSBOARD_API_KEY` anywhere, or buying or selling a skin.
- Deploying, changing `render.yaml`, or creating or changing anything on AWS.
- Deleting or migrating data in an existing database.

## Known gaps
- No-shows are forfeits only on servers with SpinBracket 0.4.0 or newer. SpinCounter tables without `SPIN_BRACKET_ONE_SERVER=yes` still refund when a match never starts or runs past the time limit, so keep it on for real money.
- The two-arena map (`aim_spin_switch`, workshop 3866356163, SpinCounter's map in `maps.json`) needs SpinBracket 0.6.0 on every server that runs a bracket; an older plugin would play both semifinals wrongly on it. The site accepts two semifinals at once only when the plugin reports `arenas: 2`. It was run in a simulator with a fake CounterStrikeSharp, never on a real server.
- A SpinCounter match that runs past `MATCH_TIMEOUT_MINUTES` is refunded, which a losing player could try to reach by stalling.
- Tables, queues and parties live in memory. A restart refunds held stakes but ends running matches, and can leave a rented server on.
- No limit on what the house can lose: a stake of 1000 with the 50x slice pays 50,000.
- `deploy/aws/` was checked with linters and the database connection with a local PostgreSQL. It has not run on AWS yet.
- Render's free plan has no disk, so balances and sign-ins are lost on every restart there.
- The live score comes from `spin_round_end` (SpinBracket) and `round_end` (MatchZy) and is only for show. The MatchZy field names are assumed to match `map_result`; if they differ, no score appears.
- Reading CSBoard prices, listings and balance was checked against the live site. Buying was tested against fakes only, no real skin has been bought yet.
- Skin deposits were tested against fakes only. No real skin has been sold through CSBoard yet.
- CSBoard money is bought by hand. If its balance runs out, sending is refused and the player keeps the skin.
- Cups ran with fake servers only: a first to N per match, groups on the two-arena map and a 32 player evening on a few servers were never tried on a real one.
- Alerts need the page to stay open. Phones may pause it in the background.
- NOWPayments was tested against fakes only, not yet against its sandbox. If a webhook never arrives, the server finds the payment by asking about it for 7 days; after that it stays uncredited.
- Nothing has been checked against live DatHost, MatchZy or the plugin on a real server.
