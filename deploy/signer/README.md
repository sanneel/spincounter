# Signer server (testnets)

A small Ubuntu VPS that holds the hot wallet key and the deposit seed. It runs on **Bitcoin testnet4, Litecoin testnet and Tron Nile only**: the key file it makes is marked testnet, and the signer and sweeper refuse it on any real network. Rent it from a **different company** than the website.

What it does:
- **Every minute** it signs the withdrawals the website has approved, checking each against its own limits:
  - per payout: `SIGNER_MAX_*`
  - per 24 hours: `SIGNER_DAILY_MAX_*`. Every signed payout counts, whatever withdrawal id the website gives it. A Tron payout signed again after it expired counts twice
  - a withdrawal that comes back with another address, amount, token or network is refused, with an alert
- **Twice a day** it moves deposits into the hot wallet. Then it sends everything above the float (`HOT_FLOAT_*`) to your one cold wallet address per network (`COLD_WALLET_*`).
- **It writes down every payout and sweep** in `/var/log/spincounter-signer/payouts.jsonl` and sends you an alert for each one (Telegram, or a Discord or Slack webhook). It also alerts you about anything it holds back, about a changed cold address, and about a failed sweep. The 24-hour cap is counted from this log, so the log is **append-only**: the signer can add lines but can't shorten, rename or delete it (only root can). If the log is missing, nothing is paid or swept, and you get one alert.
- **The key file is encrypted** with a passphrase that is never stored on disk. After a reboot, nothing is signed until you run `spincounter-signer unlock`. While it's unlocked, anyone with root on the server can read the passphrase. The setup only allows SSH logins with keys, so keep your key safe, and run `spincounter-signer lock` when you won't be watching the alerts.

## Setup

1. **Rent the server.** Pick Ubuntu 24.04 on the smallest plan. Add your SSH key when you create it (on Windows, `ssh-keygen -t ed25519` makes one). Turn on 2FA for the cloud account.
2. **Make the bundle on your PC:** `powershell -ExecutionPolicy Bypass -File deploy\signer\bundle.ps1`
3. **Upload and install:**
   ```
   scp signer-bundle.tgz deploy\signer\setup.sh root@SERVER_IP:
   ssh root@SERVER_IP
   bash setup.sh signer-bundle.tgz
   ```
   It prints a `SIGNER_TOKEN`. Put the same value in the website's settings.
4. **Make the keys** with `spincounter-signer keygen`. It asks for the passphrase twice. Then run `spincounter-signer backup` and write the words **and** the hot key on paper. Keep the passphrase somewhere other than the paper.
5. **Fill in the signer settings** with `nano /etc/spincounter-signer/signer.env`:
   - `SPINCOUNTER_URL`
   - an alert channel
   - one `COLD_WALLET_*` address per network, from a wallet that is not on this server
   - the `HOT_FLOAT_*` amounts
   - the payout limits
6. **Fill in the website settings.** Copy the lines from `spincounter-signer public`, then add:
   ```
   CRYPTO_PAYMENTS=on
   CRYPTO_WITHDRAWALS_ENABLED=true
   CRYPTO_CHAINS=btcTestnet4,ltcTestnet,tronNile
   SIGNER_TOKEN=…
   ADMIN_STEAMID=…
   AUTO_APPROVE_MAX=25
   AUTO_APPROVE_DAILY=200
   ALERT_TELEGRAM_BOT_TOKEN=…
   ALERT_TELEGRAM_CHAT_ID=…
   ```
   Withdrawals up to `AUTO_APPROVE_MAX` S$ are approved by themselves, until `AUTO_APPROVE_DAILY` S$ have been auto-approved in 24 hours. Larger ones wait for you on `/wallet`, and the website sends you an alert.
7. **Fund the hot wallet with testnet coins** from faucets. The addresses are in `spincounter-signer public`. Tron also needs 100–200 test TRX for fees.
8. **Turn it on** with `spincounter-signer start`. Test each network: make a deposit, a small withdrawal and a large one, then run `spincounter-signer sweep`.

## Day to day

| Command | What it does |
|---|---|
| `spincounter-signer status` | Lock state, timers, latest payouts and sweeps |
| `spincounter-signer log` | Every payout and sweep so far |
| `spincounter-signer unlock` / `lock` | Unlock after a reboot / stop everything at once |
| `spincounter-signer stop` / `start` | Turn the timers off / on |
| `spincounter-signer update signer-bundle.tgz` | New code; keys, settings and the log stay |

**Changing the cold address:** edit `COLD_WALLET_*` in `signer.env`. The next sweep uses the new address, records the change and alerts you. If you get that alert without having made the change, run `spincounter-signer lock` right away.

**Litecoin testnet:** the public API (litecoinspace.org/testnet) was down in December 2026. If it still is, set `RPC_URL_LTC_TESTNET` to your own Litecoin testnet electrs, on both the website and the signer.
