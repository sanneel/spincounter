# Top-ups with CS2 skins

A second way to pay in the top up window. CSBoard buys the player's skins, and the player gets SD for what CSBoard pays us. The code is `skin-deposits.mjs`; the calls to CSBoard are in `csboard.mjs`. CSBoard's own guide: https://api.csboard.com/guides/instant-sell

Off unless `SKIN_DEPOSITS=yes`. Even then players see it only while CSBoard says that our key may sell; the server asks every 5 minutes, and the back office shows the reason under Top-ups when it is closed. Top-ups already under way go on.

## What happens

1. The player pastes their Steam trade link once. It must belong to the account they signed in with.
2. The window lists the skins CSBoard buys, with the exact price for each. Prices last about 2 minutes.
3. The player chooses skins worth 10 to 5000 USD, up to 50 at a time. CSBoard's bot sends one Steam trade offer. The window shows its number and the bot's name, so a fake offer can be told apart. Until the player accepts, they can cancel it.
4. The skins are on hold for about 7 days, because Steam can reverse a CS2 trade until then. Nothing is credited yet.
5. CSBoard pays us, and the player gets the SD: 1 USD = 1 SD. Cents that do not make a whole SD are kept for the player's next skin top-up. The first top-up bonus and the top up wheel count from this moment.

One open trade offer per player and 10 skin top-ups in 24 hours. CSBoard allows 10 price lists a minute for the whole site; the server stops at 9 and asks players to try again in a minute. One player gets at most 6 in 10 minutes, so nobody can use them up for the others.

## Settings

| Variable | Meaning |
| --- | --- |
| `SKIN_DEPOSITS` | `yes` turns it on. It needs the NOWPayments settings (`NOWPAYMENTS.md`). |
| `CSBOARD_API_KEY` | Needed with live payments. CSBoard must have turned on instant sell for it. |
| `CSBOARD_WEBHOOK_SECRET` | Optional, starts with `csb_whsec_`. Without it the server finds everything out by asking, only later. |

With the NOWPayments sandbox the skins are made up and CSBoard is never asked, even if a key is set. A sale then goes through by itself in about half a minute, and the SD arrives a minute or two later.

## Going live

1. In the CSBoard merchant panel open **Sell**, paste your own trade link and press **Show skins**. If it lists your skins, the account can sell. The key needs its own yes from CSBoard support: until it has one, the back office says "CSBoard has not turned on instant sell for this key".
2. Get CSBoard's written yes to a site with real-money games, and ask who pays when a trade is reversed after they paid us.
3. Panel, **Developers**, **Add webhook**: `https://YOUR-SITE/api/webhooks/csboard`. Copy the secret at once, it is shown only one time.
4. On the same page, limit the key to the server's outgoing IP address.
5. Set the three variables where the site runs and restart it.
6. Make the first top-up yourself with skins worth a little over 10 USD, and wait for the hold to end before you tell players.

Money from sales goes to the CSBoard balance and can be withdrawn there once settled, 5 to 5000 USD at a time. Players' withdrawals are paid from NOWPayments, so move money over in time.

## What each status does

| Status | What happens |
| --- | --- |
| `creating` | Sent to CSBoard without a clear answer. It is looked up by our id and never sent twice. After an hour without a trace it ends |
| `pending`, `offer_sent` | The player sees the offer, nothing credited |
| `received` | On hold, nothing credited |
| `completed` | Credited once, never more than CSBoard paid |
| `cancelled`, `failed` | Nothing credited, the player keeps or gets back the skins |

Flagged for the host under Top-ups in the back office, with an alert if one is set up: CSBoard paid nothing or another amount than the player was shown, a sale reversed after it was credited, a hold that ended 3 days ago without payment, and an answer about another sale. Closing a review only clears the flag. It does not change a balance.

The server asks about open trade offers every minute and about skins on hold every hour, every 10 minutes once the hold is over, for 30 days. After a top-up was credited it asks once a day for 3 more days, so a reversal is found without a webhook too. A webhook only makes it ask at once: the amount always comes from CSBoard's own answer. A webhook with a wrong or old signature gets 401.

Pictures and rarity colours come from the player's public Steam inventory and are kept in memory for everybody. When Steam does not answer, a skin nobody has shown yet is listed without them.
