# Signer server

A small Ubuntu VPS that holds the hot wallet key and the deposit seed. It signs the withdrawals you approve on the website (every minute) and sweeps deposits (twice a day). Rent it from a **different company** than the website, so one hacked account can't reach both.

1. **Rent the server.** Pick Ubuntu 24.04 on the smallest plan. Add your SSH key when you create it. To make a key on Windows, run `ssh-keygen -t ed25519` and paste the `.pub` file into the provider's form. Turn on 2FA for the cloud account.
2. **Make the bundle on your PC:** `powershell -ExecutionPolicy Bypass -File deploy\signer\bundle.ps1`
3. **Upload and install:**
   ```
   scp signer-bundle.tgz deploy\signer\setup.sh root@SERVER_IP:
   ssh root@SERVER_IP
   bash setup.sh signer-bundle.tgz
   ```
   The install prints a `SIGNER_TOKEN`. Put the same value in the website's settings.
4. **Make the keys** with `spincounter-signer keygen`. Then run `spincounter-signer backup` and write the words **and** the hot key on paper, two copies. The hot key is not part of the words.
5. **Settings:** run `nano /etc/spincounter-signer/signer.env` and set `SPINCOUNTER_URL`.
6. **Website settings:** run `spincounter-signer public` and copy its lines to the website, together with `SIGNER_TOKEN`, `CRYPTO_CHAINS` and `CRYPTO_MAINNET=yes`.
7. **Fund the hot wallet.** The addresses come from `spincounter-signer public`. Send a small float, plus 100–200 TRX on Tron.
8. **Turn it on** with `spincounter-signer start`. Test with $5 on each network.

Day to day:
- `spincounter-signer status` shows the timers and the latest log lines.
- `spincounter-signer stop` and `spincounter-signer start` turn signing and sweeping off and on.
- For new code, make a new bundle, upload it, then run `spincounter-signer update signer-bundle.tgz`. Keys and settings stay.
