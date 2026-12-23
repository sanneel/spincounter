# Skin packs

A player pays SD, opens a pack and gets one real CS2 skin. They can sell it for SD at once, keep it, or later have it sent to Steam. It works alone and on a phone, so the site has something to do when no table is waiting.

## Where the skins come from
- `packs.json` lists six packs with seven skins each: the exact market name, picture and rarity.
- Prices come from CSBoard (https://csboard.com/v1/public/prices). This needs no key, but it also counts slow offers and runs a few percent low. With `CSBOARD_API_KEY` set, the price is the cheapest offer that can be bought and sent right now, and a skin with no such offer leaves the pack until there is one. Prices are read every 10 minutes. If they are older than 6 hours, packs go off sale until prices are back.
- The pictures in `public/assets/skins` are Valve's.

## Chances
- A skin is worth its CSBoard price in USD, rounded down to whole SD.
- Chances are worked out from those values so that a pack gives back 90% of its price on average. Dearer skins are rarer. The house keeps 10%.
- The pack page shows every skin, its value and its chance. If they change while the player is looking, the opening is refused and nothing is taken.
- Before opening, the player sees the SHA-256 of a secret seed. After opening they see the seed, so anyone can check the result.
- A skin keeps the value it had when it was won.
- The reel is only for show. The server has already picked the skin, and the skins rolling past are drawn with the same chances. Tap it to skip.

## Settings
| Setting | Meaning |
| --- | --- |
| `SKIN_PACKS` | On by default with test points, `no` turns packs off. With crypto payments on, packs stay off until this is `yes`. |
| `CSBOARD_API_KEY` | CSBoard key with trading turned on. Gives the real buying prices, the CSBoard balance in the back office, and buys skins when sending is on. Keep it in the Render dashboard. |
| `SKIN_DELIVERY` | `yes` lets players ask for the real skin. The server refuses to start with it unless packs and real payments are on and the key is set. |
| `PACK_PRICES` | Local test login only: `live` reads CSBoard instead of the saved prices in `packs.json`. |

## Sending a skin
1. The player pastes their Steam trade link. It must belong to the account they signed in with.
2. The skin appears in the back office under Skins. The host checks it and enters a fresh authenticator code. The player needs an approved KYC.
3. The site buys that exact skin on CSBoard for its value plus at most 5%, since prices move after the skin is won, and the seller sends it straight to the player.
4. If CSBoard says no, the skin goes back to the player. If the answer is unclear, the order is checked every minute and is never sent twice. After an hour the host can give the skin back, but only if CSBoard has no such order.

## Before real money
- Lock the key to the server's address and keep a settled balance there.
- Paid random packs are gambling in most countries. Get a licence and legal advice first.
- The host needs a disk for the database. Without one, players lose their skins on every restart.
