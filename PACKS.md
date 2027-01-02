# Cases

The site says cases; the code, the database and the settings say packs. A player pays SD, opens a case and gets one real CS2 skin. They can sell it for SD at once, keep it, or later have it sent to Steam. It works alone and on a phone, so the site has something to do when no table is waiting.

## Where the skins come from
- `packs.json` lists 48 lasting cases (0.10 to 500 SD, each at its own price) and the limited ones, with seven or ten skins each: the exact market name, picture and rarity. `usd` is the price on the day the case was made, for local tests only.
- A lasting case has a `category`: `budget`, `weapons`, `knives` or `classic`. The page groups and filters by it.
- Prices come from CSBoard (https://csboard.com/v1/public/prices). This needs no key, but it also counts slow offers and runs a few percent low. With `CSBOARD_API_KEY` set, the price is the cheapest offer that can be bought and sent right now, and a skin with no such offer leaves the case until there is one. Each skin is then one request, about 470 in all. CSBoard allows 100 a minute unless it raised the key's limit; over that the site waits as long as CSBoard says, so the first prices after a restart can take five minutes. Prices are read every 10 minutes. If they are older than 6 hours, cases go off sale until prices are back.
- The pictures are Valve's, kept in `public/assets/skins` as AVIF. Steam's own are PNGs about ten times as large, so do not link to them.

## Chances
- A skin is worth its CSBoard price in USD, to the cent.
- Chances are worked out again every time the prices are read, with nobody's help. A skin CSBoard has no price for leaves the case and comes back with its price. So does a skin so dear that its chance would be under 0.001%. A case with fewer than three skins, or one whose skins can no longer average 90%, goes off sale until the prices fit.
- Chances are worked out from those values so that a case gives back 90% of its price on average. Dearer skins are rarer. The house keeps 10%.
- The case page shows every skin, its value and its chance. If they change while the player is looking, the opening is refused and nothing is taken.
- Before opening, the player sees the SHA-256 of a secret seed. After opening they see the seed, so anyone can check the result.
- A skin keeps the value it had when it was won.
- Up to five cases open at once. They share one seed: the first is drawn for `tiger`, the next for `tiger:2` and so on. Each case is its own payment in the ledger.
- Demo plays the reel in the browser with the same chances. Nothing is paid and nothing is won.
- The reel is only for show. The server has already picked the skin, and the skins rolling past are drawn with the same chances. Tap it to skip.

## Pictures
`public/assets/cases/<id>.webp` is drawn in Blender by `art/cases/case.py`. After adding one, run `python art/cases/web.py`: it makes `<id>-sm.avif`, the light picture the cards use, and turns new skin pictures into AVIF. A new case needs a look of its own in `art/cases/themes.py`; the box, latches and padlock stay the same. The 16 budget, weapon and knife cases are the first ones in new colours, painted by `art/cases/recolor.py`. The 24 after them have patterns, metal and stencils of their own, drawn over the same 3D cases by `art/cases/wrap.py`; add a line there for a new one.

## Limited cases
A case with `"until"` in `packs.json` is limited: the page shows LIMITED and the time left, grouped under its `"season"`. The server stops opening it at that moment, whatever the page shows. Skins won from it stay with their owners. Ranks and missions never give a limited case.

The New Year special (Xmas, Gingerbread, Lights, Gift, Santa, Midnight) ends at `2027-01-14T20:00:00Z`, midnight in Tbilisi after the Old New Year. To bring a case back, set a new date; to end it early, set a past one.

## Live wins
The strip on top shows the last 20 skins won, with the player's Steam name. It never holds a SteamID or the id of the skin. `GET /api/drops` is the same list.

## Free cases: weekly missions and ranks
`progress.mjs` gives free cases for playing matches, never for paying in. They are set in the back office under Promotions.
- Missions: three a week, from Monday 00:00 UTC. One is always "play 50 SD of entries"; the other two change every week. All three give one Recruit case (2 SD). Fifty SD on the wheel keep about 7 SD for the house.
- Ranks: 1 XP is one cent the house keeps from the player's entry, from Silver I to The Global Elite. Every rank gives a case. All of them together never cost more than the share set in the back office (20%) of what the house kept.
- Challenges between friends, demo matches and matches without a commission do not count, so two accounts cannot pass points back and forth for cases.
- A free case opens once, with the same chances as a paid one. It writes no payment to the ledger; the skin is a cost when it is sold or sent.

## Settings
| Setting | Meaning |
| --- | --- |
| `SKIN_PACKS` | On by default with test points, `no` turns cases off, and weekly missions and ranks with them. With real payments on, cases stay off until this is `yes`. |
| `CSBOARD_API_KEY` | CSBoard key with trading turned on. Gives the real buying prices, the CSBoard balance in the back office, and buys skins when sending is on. Keep it in the Render dashboard. |
| `SKIN_DELIVERY` | `yes` lets players ask for the real skin. The server refuses to start with it unless cases and real payments are on and the key is set. |
| `PACK_PRICES` | Local test login only: `live` reads CSBoard instead of the saved prices in `packs.json`. |

## Sending a skin
1. The player pastes their Steam trade link. It must belong to the account they signed in with.
2. The skin appears in the back office under Skins. The host checks it and enters a fresh authenticator code. The player needs an approved KYC.
3. The site buys that exact skin on CSBoard for its value plus at most 5% (3 cents for cheap skins), since prices move after the skin is won, and the seller sends it straight to the player.
4. If CSBoard says no, the skin goes back to the player. If the answer is unclear, the order is checked every minute and is never sent twice. After an hour the host can give the skin back, but only if CSBoard has no such order.

## Before real money
- Lock the key to the server's address and keep a settled balance there.
- Paid random cases are gambling in most countries. Get a licence and legal advice first.
- The host needs a disk for the database. Without one, players lose their skins on every restart.
