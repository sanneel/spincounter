# NOWPayments deposits

Players deposit in 30 coins through NOWPayments: USDT and USDC on several networks, BTC, LTC, ETH, SOL, BNB, TRX, TON, XRP and more. The list is `COINS` in `nowpayments.mjs`. Nothing here sends money out on its own; withdrawals are described at the end.

1 USD = 1 S$. A deposit is a whole amount from 10 to 5000 USD, up to 10 a day per player. Once NOWPayments says `finished`, the player gets the USD amount they asked for.

The player pays NOWPayments' fees on top of that amount (`is_fee_paid_by_user`). NOWPayments then always holds the price for 10 minutes and marks the payment `expired` if nothing arrived. The popup counts the time down and hides the address when it is up. Coins seen after that still move the deposit on.

To add a coin, put its NOWPayments code, name and network into `COINS` and its picture into `public/deposit.js` (`GLYPH`, `DRAW`). It must be switched on in the NOWPayments dashboard and be in `GET /v1/currencies?fixed_rate=true`. The server reads that list every 10 minutes and hides the coins NOWPayments has paused. XRP comes with a destination tag, which the popup shows next to the address. Each coin also has its own smallest payment at NOWPayments, sometimes above 10 USD; then the player is asked for a larger amount. Withdrawals keep their own four coins (`OUT` in `payouts.mjs`).

The popup is only needed to copy the address. The player can close it and use the site; it also closes by itself when the payment is seen. A card in the corner then says how the payment is doing: waiting (with a button back to the address), seen, added to the balance, time is up, or being checked by hand. Someone who left the site sees the result on the next visit in the same browser.

The popup shows a fee for every coin: the 1.5% service fee plus `net` in `nowpayments.mjs`, the part that does not grow with the amount. Each new payment is compared with `/v1/estimate`, which leaves the fees out, and corrects that number.

## Set it up on Render (sandbox first)

On AWS the names and values are the same, and go into Parameter Store: `deploy/aws/README.md`.

1. Make a sandbox account at NOWPayments. In its dashboard, create an API key and an IPN secret. They are separate from the live ones.
2. In Render, open the service, then **Environment**, and add:

   | Variable | Value |
   | --- | --- |
   | `NOWPAYMENTS_API_KEY` | the sandbox API key |
   | `NOWPAYMENTS_IPN_SECRET` | the sandbox IPN secret |
   | `NOWPAYMENTS_BASE_URL` | `https://api-sandbox.nowpayments.io` |
   | `CRYPTO_WITHDRAWALS_ENABLED` | `false` (also the default) |

   All three `NOWPAYMENTS_` values are needed. With only some of them the server refuses to start.
3. The webhook URL is `https://YOUR-SITE/api/webhooks/nowpayments`. The site sends it with every payment, taken from `APP_ORIGIN` or Render's own address. If the dashboard asks for an IPN URL, enter the same one, and turn on repeated notifications so a missed webhook is sent again.
4. Deploy, open `/wallet` and make a deposit. Check that it reaches "Added to your balance" once and that the back office shows it under **Deposits**.

Turning this on puts the site in real-money mode, sandbox included: new accounts start at 0, demo matches stop and skin packs stay off unless `SKIN_PACKS=yes`. A database with test balances is refused: use an empty one, or set `CRYPTO_RESET_TEST_BALANCES=yes` once to zero them.

## Going live

- Use the live key, the live IPN secret and `https://api.nowpayments.io`, plus `CRYPTO_MAINNET=yes` and `PROVIDER_MODE=matchzy`.
- Start from an empty database. One used with the sandbox is refused.
- Render's free plan loses the database on every restart, and with it who paid what. Go live on AWS with PostgreSQL instead: `deploy/aws/README.md`.
- Set an alert channel (`ALERT_TELEGRAM_BOT_TOKEN` and `ALERT_TELEGRAM_CHAT_ID`, or `ALERT_WEBHOOK_URL`) to hear about deposits that need a review.
- The FAQ, Create table and the footer change by themselves: the "no cash value" text only shows without live payments (`.sd-test`, `.sd-live` in `public/index.html`).

## What each status does

| Status | What happens |
| --- | --- |
| `waiting`, `confirming`, `confirmed`, `sending` | Shown to the player, nothing credited |
| `finished` | Checked with `GET /v1/payment/{id}`, then credited once |
| `partially_paid` | Nothing credited, flagged for review |
| `failed`, `expired` | Nothing credited, flagged only if coins arrived |
| `refunded` | Nothing credited. If it was already credited, flagged: the balance is not taken back |

Also flagged: a finished payment whose order, amount or coin is not what was asked for, an overpayment, and a second transfer to an old address. Closing a review only clears the flag. It does not change a balance.

A late or lost webhook does not hold a payment up, because the server also asks NOWPayments itself: at most every 10 seconds while the player has the site open, and on its own for 7 days, every minute at first and then less and less often. The rules in the table are the same.

A webhook with a wrong signature gets 401. If the check with NOWPayments fails, the webhook gets 503 and nothing is credited until it is sent again.

Deposits are in the table `nowpayments_deposits`. The name `deposits` is taken by the self-custody wallet (`CRYPTO.md`).

## Withdrawals

Off unless `CRYPTO_WITHDRAWALS_ENABLED=true`. They also need `ADMIN_STEAMID` and, with live NOWPayments, `ADMIN_TOTP_SECRET`. The code is `payouts.mjs`.

1. The player pastes an address on `/wallet` and enters an amount, 10 to 500 SD. The address says which coin it is: `0x` is USDT on BSC, `T` is USDT on Tron, the rest are LTC or BTC. The SD leaves the balance at once.
2. The host approves it in the back office under Withdrawals with a fresh authenticator code. Until then the player can cancel and gets the SD back.
3. The host sends the coins from Balance in the NOWPayments dashboard. The balance is kept in USDT on Tron, so another coin has to be converted there first. The network fee comes out of the amount.
4. The host marks it paid. Saying no instead gives the SD back; do that only when the coins were not sent.

One open withdrawal per player and 5 requests in 24 hours. Bonus SD cannot be withdrawn. When a withdrawal is approved, accounts that were paid out to the same address become linked: they cannot play against each other (`promotions.mjs`).

### Automatic payouts

Off unless `NOWPAYMENTS_PAYOUT_EMAIL` and `NOWPAYMENTS_PAYOUT_PASSWORD` are both set. With them, steps 3 and 4 above become:

3. After Approve the server prepares the payout and asks for the 6-digit code from NOWPayments, from the 2FA app or their email. Only that code releases the money. It is never stored.
4. The server asks NOWPayments every 30 seconds how the payout is doing. `finished` marks the withdrawal paid with its transaction ID.

Before turning it on, in the NOWPayments dashboard:

- Put the server's outgoing IP address on the whitelist (Settings, Whitelist). It must be fixed and only yours, which Render's free plan does not give. On AWS it is `SiteAddress`, see `deploy/aws/README.md`.
- Ask partners@nowpayments.io to switch off the wallet address whitelist, or payouts to players' addresses are refused.
- Turn on 2FA with an app.
- Set "Withdrawal Fee Paid By" to Receiver in Payment Settings, or the network fee is taken from you and not from the amount.
- Keep money in the coins players ask for. The server does not convert: with too little of a coin it says so, and the host converts under Balance and presses Send.

What keeps a payout from going out twice:

- NOWPayments moves nothing without the code and drops an unconfirmed payout after an hour.
- While a payout exists, the server makes no second one, does not give the SD back and does not accept "Mark as paid", until NOWPayments itself says `rejected`.
- `failed` is not final: they may still send it. Ask their support; the withdrawal waits.

Whoever has the password still cannot send money without the 2FA code, but can see the account. Keep it only in the host's environment settings.
