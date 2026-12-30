# SpinCounter

CS2 wagering lobby. Players sign in with Steam, sit at tables, play on DatHost servers through MatchZy or our SpinBracket plugin, and the site settles the stakes. `render.yaml` runs it on test points. Crypto payments exist, are off by default and have only been set up for testnets.

Node 22.13 or newer, ES modules, no framework and no build step. The browser code is plain HTML, CSS and JS in `public/`.

## Commands
- Install: `npm ci`
- All tests: `npm test`
- One file: `node --test security.test.mjs`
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
| `store.mjs` | SQLite: balances, holds, ledger, bonus, sessions, results, bans, player reports, admin log |
| `playerkey.mjs` | The key players see instead of someone's SteamID |
| `friends.mjs` | Friend requests and friends lists |
| `wheel.mjs` | Wheel odds and the provably fair spin |
| `packs.mjs`, `packs.json` | Skin packs: chances from live prices, opening, selling back, sending to Steam |
| `csboard.mjs` | CSBoard, the skin supplier: prices without a key, buying with one |
| `promotions.mjs` | Bonus offers, wagering, daily pack, referrals, linked accounts |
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
| `public/deposit.js`, `public/deposit.css` | The top up window: every link to `/wallet` opens it, except the menu's Wallet link. Its frame is also the withdraw window's |
| `payouts.mjs` | Withdrawal requests for the NOWPayments money; the host sends the coins by hand, or releases an automatic payout |
| `public/qr.js` | Draws the QR code of a payment address |
| `public/terms.html` | Terms and Conditions at `/terms`. The owner's text for the planned skins and Points model; do not reword it. The draft notice stays until the site works that way (no wheel, no packs) and the brackets are filled in |
| `public/packs.js`, `public/packs.css` | Pack page with the tear, My skins. No page links to them: packs are off the site for now |
| `public/alerts.js`, `public/ticker.js` | Sound, browser notifications, tab title and the timer that keeps running in a hidden tab |

More detail: `MATCHZY.md` (game servers, all settings), `PACKS.md` (skin packs and CSBoard), `CRYPTO.md` (payments), `NOWPAYMENTS.md` (NOWPayments deposits, setup on Render), `deploy/signer/README.md` (signer machine), `plugin/README.md`, `CLIPS.md`. `README.md`, `START_HERE.txt` and `CRYPTO.md` are in Georgian; keep them in Georgian.

## Rules for money
- Every balance change goes through `store.mjs` inside `tx()` and writes a ledger row. Never update a balance on its own. `tx()` cannot be nested.
- A stake is held before the player gets the seat. A table settles or refunds once, never both.
- Balances are whole S$. Bonus S$ is separate, can hold cents and only pays for wheel entries.
- Once the wheel has spun, only the operator can cancel. A refund a player can trigger after seeing the result breaks the odds.
- No-shows forfeit; see `no-show.test.mjs`. When nobody is left in a SpinCounter match the prize is split, never refunded.
- Challenges (private 1v1 tables, `t.private`) settle like any 1v1 but stay out of the lobby, Quick Play, recent results and the leaderboard, so friends cannot pass points to each other to climb it.
- Packs give back 90% of their price on average (`PACK_RETURN`). If a price or chance moved since the player saw it, the opening is refused and nothing is taken. Bonus S$ never pays for packs.
- A skin is marked `sending` before CSBoard is called. An unclear answer stays `sending`: never buy again and never hand the skin back while the order could still exist.
- The odds a player saw when joining do not change for that table (wheel and commission).

## Rules for security
- The web server never holds a private key. The signer does not trust the website: it checks every payout against its own limits and its own journal.
- Withdrawals are off unless `CRYPTO_WITHDRAWALS_ENABLED=true`.
- A NOWPayments deposit is credited only after the signature check and `GET /v1/payment/{id}`, once, with the `credited` flag set in the same `tx()`.
- Withdrawals need a person and a fresh authenticator code. An automatic NOWPayments payout also needs the code from NOWPayments: never store that 2FA secret on the server.
- A real skin leaves only with real payments, an approved KYC, the host's fresh code and the player's own trade link. Never for test points.
- For anyone but the host, `/admin` and `/api/admin/*` answer with the same 404 as a page that does not exist.
- Throw `fail(status, message)` for errors the player should see. Any other error becomes "Server error" and is logged without details for the visitor.
- The content security policy blocks inline scripts, inline styles and `onclick=` style attributes. Put them in the js and css files.
- Escape or use `textContent` for anything that comes from a player, Steam or FACEIT.
- Never send a player someone else's SteamID, balance or party codes. Use `keyOf(id)` from `playerkey.mjs`; profiles (`/api/player/:key`) show no money.
- A new file in `public/` is served only after it is added to `PUBLIC` (pages: `assets`) in `server.mjs`. A new style sheet for the lobby goes in `LOBBY_CSS` there: the lobby loads them all as `/site.css`.
- Webhooks are checked with a separate token per match. Keep the exact roster and score checks.
- Secrets live in the Render dashboard or on the signer machine. Never in the code, the docs, the tests or a log line.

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
- Setting `SKIN_DELIVERY=yes` or `CSBOARD_API_KEY` anywhere, or buying a skin.
- Deploying, or changing `render.yaml`.
- Deleting or migrating data in an existing database.

## Known gaps
- No-shows are forfeits only on servers with SpinBracket 0.4.0. SpinCounter tables without `SPIN_BRACKET_ONE_SERVER=yes` still refund when a match never starts or runs past the time limit, so keep it on for real money.
- A SpinCounter match that runs past `MATCH_TIMEOUT_MINUTES` is refunded, which a losing player could try to reach by stalling.
- Tables, queues and parties live in memory. A restart refunds held stakes but ends running matches, and can leave a rented server on.
- No limit on what the house can lose: a stake of 1000 with a 100x slice pays 100,000.
- Render's free plan has no disk, so balances and sign-ins are lost on every restart there.
- The live score comes from `spin_round_end` (SpinBracket) and `round_end` (MatchZy) and is only for show. The MatchZy field names are assumed to match `map_result`; if they differ, no score appears.
- Reading CSBoard prices, listings and balance was checked against the live site. Buying was tested against fakes only, no real skin has been bought yet.
- CSBoard money is bought by hand. If its balance runs out, sending is refused and the player keeps the skin.
- Alerts need the page to stay open. Phones may pause it in the background.
- NOWPayments was tested against fakes only, not yet against its sandbox. A deposit whose webhook never arrives stays uncredited until NOWPayments sends it again.
- Nothing has been checked against live DatHost, MatchZy or the plugin on a real server.
