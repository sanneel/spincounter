#!/usr/bin/env bash
# SpinCounter signer server: one small Ubuntu VPS (22.04 or 24.04) that holds the
# hot wallet key and the deposit seed, and does nothing else. TESTNETS: the key
# file it makes is marked testnet and is refused on real networks.
#  - Every minute it signs withdrawals approved on the website, within its own
#    24-hour cap, and logs and alerts each payout.
#  - Twice a day it sweeps deposits into the hot wallet, then the hot wallet's
#    balance above its float to your one cold wallet address; each logged and alerted.
#  - The key file is encrypted. Its passphrase is never stored on disk: after a
#    reboot nothing is signed until you run `spincounter-signer unlock`.
#  - It accepts no connections except SSH with a key. It only calls out: to your
#    website, the coin networks' public APIs and your alert channel.
#
# First time, as root, next to the bundle made by deploy/signer/bundle.ps1:
#   bash setup.sh signer-bundle.tgz
# After that the script is installed as `spincounter-signer`:
#   spincounter-signer keygen     make the keys, encrypted (once; never replaced)
#   spincounter-signer unlock     give the passphrase after a reboot (kept in memory only)
#   spincounter-signer lock       forget it: nothing is signed or swept until unlock
#   spincounter-signer backup     show the seed words and hot key to write on paper
#   spincounter-signer public     what the website needs, and the hot wallet addresses
#   spincounter-signer start      turn signing and sweeping on
#   spincounter-signer stop       turn them off
#   spincounter-signer status     timers, lock state, the latest log lines
#   spincounter-signer log        every payout and sweep so far
#   spincounter-signer run        sign approved withdrawals now
#   spincounter-signer sweep      sweep now
#   spincounter-signer update signer-bundle.tgz   new code; keys and settings stay
set -euo pipefail

NODE_MAJOR=24
SVC=spinsigner
APP=/opt/spincounter-signer
CONF=/etc/spincounter-signer
DATA=/var/lib/spincounter-signer
KEY=$DATA/wallet.json
ENVF=$CONF/signer.env
NODE=/usr/local/bin/node
RUN=/run/spincounter-signer
PASS=$RUN/passphrase
LOGDIR=/var/log/spincounter-signer
JOURNAL=$LOGDIR/payouts.jsonl
NEW_TOKEN=

say(){ printf '\n== %s\n' "$*"; }
die(){ printf 'spincounter-signer: %s\n' "$*" >&2; exit 1; }
need_root(){ [ "$(id -u)" -eq 0 ] || die "run as root (sudo spincounter-signer ...)"; }
# run as the service user, from a folder it can read
as_signer(){ (cd / && runuser -u "$SVC" -- "$@"); }
configured(){ [ -s "$KEY" ] && [ -f "$ENVF" ] && ! grep -q 'CHANGE_ME' "$ENVF"; }
unlocked(){ [ -s "$PASS" ]; }
setting(){ sed -n "s/^$1=//p" "$ENVF" 2>/dev/null | tail -n1; }
# asks twice when making a key, once when unlocking; the answer goes to REPLY_PASS
ask_passphrase(){
 local again
 read -r -s -p "Passphrase (12+ characters): " REPLY_PASS; echo
 [ "${#REPLY_PASS}" -ge 12 ] || die "the passphrase must be at least 12 characters"
 if [ "${1:-}" = new ]; then
  read -r -s -p "Again: " again; echo
  [ "$REPLY_PASS" = "$again" ] || die "the two passphrases differ"
 fi
}
# in memory only (/run is tmpfs): gone after a reboot
remember_passphrase(){ install -d -m 700 "$RUN"; (umask 077; printf '%s' "$REPLY_PASS" >"$PASS"); }
# The payout and sweep log counts the 24-hour cap. It is made here, by root, and
# made append-only: the signer can add lines but not shorten, rename or delete it
# (only root can, with chattr -a). The signer refuses to pay when it is missing.
protect_log(){
 install -d -m 700 -o "$SVC" -g "$SVC" "$LOGDIR"
 if [ ! -e "$JOURNAL" ]; then
  [ -s "$KEY" ] && echo "WARNING: the payout log was missing. A new, empty one is made: the 24-hour cap counts from zero again."
  install -m 600 -o "$SVC" -g "$SVC" /dev/null "$JOURNAL"
 fi
 chattr +a "$JOURNAL" 2>/dev/null || echo "WARNING: could not make $JOURNAL append-only (chattr +a): the signer could shorten it."
}
log_protected(){ lsattr "$JOURNAL" 2>/dev/null | awk '{print $1}' | grep -q a; }

check_ssh_key(){
 local f ok=0 files=(/root/.ssh/authorized_keys)
 if [ -n "${SUDO_USER:-}" ]; then files+=("$(getent passwd "$SUDO_USER" | cut -d: -f6)/.ssh/authorized_keys"); fi
 for f in "${files[@]}"; do
  if [ -s "$f" ] && grep -qE '(ssh-(ed25519|rsa)|ecdsa-sha2-|sk-ssh-|sk-ecdsa-)' "$f"; then ok=1; fi
 done
 [ "$ok" = 1 ] || die "no SSH key is set up for root${SUDO_USER:+ or $SUDO_USER}. This script turns password logins off, so add your public key first (your provider's SSH keys setting, or ssh-copy-id), log in with it, and run this again."
}

system_setup(){
 say "System updates (and automatic security updates from now on)"
 export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
 local o=(-y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
 apt-get update -q
 apt-get "${o[@]}" upgrade
 apt-get "${o[@]}" install ca-certificates curl xz-utils ufw unattended-upgrades util-linux e2fsprogs
 printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' >/etc/apt/apt.conf.d/20auto-upgrades
 # TRON transactions expire after 10 minutes: the clock must be right
 timedatectl set-ntp true 2>/dev/null || true

 say "SSH: keys only, no passwords"
 grep -qE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/' /etc/ssh/sshd_config || die "/etc/ssh/sshd_config does not include sshd_config.d; is this Ubuntu 22.04 or newer?"
 mkdir -p /run/sshd
 # sshd keeps the first value it reads, and cloud images ship 50-cloud-init.conf: this file is read before it
 cat >/etc/ssh/sshd_config.d/00-spincounter.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin prohibit-password
X11Forwarding no
AllowAgentForwarding no
MaxAuthTries 3
EOF
 if ! sshd -t; then rm -f /etc/ssh/sshd_config.d/00-spincounter.conf; die "sshd rejected the settings; SSH left as it was"; fi
 systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true

 say "Firewall: nothing comes in except SSH"
 local port; port=$(sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')
 ufw default deny incoming >/dev/null
 ufw default allow outgoing >/dev/null
 ufw limit "${port:-22}/tcp" >/dev/null
 ufw --force enable >/dev/null
}

install_node(){
 local have; have=$("$NODE" -v 2>/dev/null || true)
 if [[ "$have" == v$NODE_MAJOR.* ]]; then return; fi
 say "Node.js $NODE_MAJOR from nodejs.org, checksum verified"
 local arch narch base tmp file dir
 arch=$(dpkg --print-architecture)
 case "$arch" in amd64) narch=x64;; arm64) narch=arm64;; *) die "unsupported CPU: $arch";; esac
 base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
 tmp=$(mktemp -d)
 curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
 file=$(grep -oE "node-v[0-9.]+-linux-$narch\.tar\.xz$" "$tmp/SHASUMS256.txt" | head -n1)
 [ -n "$file" ] || die "no Node $NODE_MAJOR build for linux-$narch"
 curl -fsSL "$base/$file" -o "$tmp/$file"
 (cd "$tmp" && grep -E "  $file\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "the Node download does not match its checksum"
 dir="/opt/${file%.tar.xz}"
 rm -rf "$dir"; mkdir -p "$dir"
 tar -xJf "$tmp/$file" -C "$dir" --strip-components=1 --no-same-owner
 ln -sfn "$dir/bin/node" "$NODE"
 ln -sfn "$dir/bin/npm" /usr/local/bin/npm
 rm -rf "$tmp"
 "$NODE" -v
}

install_code(){
 local bundle=$1 rel
 say "SpinCounter signer code"
 id -u "$SVC" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$DATA" --no-create-home --shell /usr/sbin/nologin "$SVC"
 install -d -m 700 -o "$SVC" -g "$SVC" "$DATA"
 install -d -m 755 "$APP" "$APP/releases"
 install -d -m 700 "$CONF"
 protect_log
 rel="$APP/releases/$(date -u +%Y%m%d-%H%M%S)"
 mkdir "$rel"
 tar -xzf "$bundle" -C "$rel" --no-same-owner
 if [ ! -f "$rel/crypto/signer.mjs" ] || [ ! -f "$rel/package-lock.json" ]; then rm -rf "$rel"; die "the bundle has no crypto/signer.mjs or package-lock.json"; fi
 # exact versions from package-lock.json; no install scripts run
 (cd "$rel" && /usr/local/bin/npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
 # the service user can read the code, not change it
 chown -R root:root "$rel"; chmod -R u=rwX,go=rX "$rel"
 ln -sfn "$rel" "$APP/current"
 # keep the three newest releases
 find "$APP/releases" -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +4 | xargs -r rm -rf
 sed 's/\r$//' "$rel/deploy/signer/setup.sh" >/usr/local/sbin/spincounter-signer
 chmod 755 /usr/local/sbin/spincounter-signer
 if [ ! -f "$ENVF" ]; then
  NEW_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  sed 's/\r$//' "$rel/deploy/signer/signer.env.example" | sed "s/^SIGNER_TOKEN=CHANGE_ME\$/SIGNER_TOKEN=$NEW_TOKEN/" >"$ENVF"
  chmod 600 "$ENVF"
 fi
}

install_units(){
 # The services see the key folder read-only, cannot gain privileges, and see almost nothing else.
 local harden="NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
RestrictSUIDSGID=yes
RestrictRealtime=yes
RestrictNamespaces=yes
LockPersonality=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
SystemCallArchitectures=native
CapabilityBoundingSet=
UMask=0077"
 # signer and sweeper both spend from the hot wallet: the lock on the key folder makes them take turns
 local name script desc
 for name in signer sweeper; do
  if [ "$name" = signer ]; then script="crypto/signer.mjs --quiet"; desc="sign withdrawals the host approved"; else script=crypto/sweeper.mjs; desc="sweep deposits into the hot wallet"; fi
  cat >"/etc/systemd/system/spincounter-$name.service" <<EOF
[Unit]
Description=SpinCounter: $desc
After=network-online.target time-sync.target
Wants=network-online.target
# locked (no passphrase since the last reboot): skipped quietly until spincounter-signer unlock
ConditionPathExists=$PASS

[Service]
Type=oneshot
User=$SVC
Group=$SVC
EnvironmentFile=$ENVF
Environment=WALLET_FILE=$KEY SIGNER_LOG=$JOURNAL
# the passphrase reaches the service as a private copy; the key file is decrypted in memory only
LoadCredential=passphrase:$PASS
# the payout and sweep log: the one place it may write
LogsDirectory=spincounter-signer
LogsDirectoryMode=0700
WorkingDirectory=$APP/current
ExecStart=/usr/bin/flock --wait 900 $DATA $NODE $script
TimeoutStartSec=30min
$harden
EOF
 done
 cat >/etc/systemd/system/spincounter-signer.timer <<'EOF'
[Unit]
Description=SpinCounter: sign approved withdrawals every minute

[Timer]
OnCalendar=*-*-* *:*:00
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
 cat >/etc/systemd/system/spincounter-sweeper.timer <<'EOF'
[Unit]
Description=SpinCounter: sweep deposits twice a day

[Timer]
OnCalendar=*-*-* 03,15:00:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
EOF
 systemctl daemon-reload
}

next_steps(){
 if [ -n "$NEW_TOKEN" ]; then
  say "SIGNER_TOKEN (made for you; put the same value in the website's settings)"
  echo "SIGNER_TOKEN=$NEW_TOKEN"
 fi
 if configured; then
  echo; echo "Ready. Running timers keep running with the new code. First time: spincounter-signer start"
  return
 fi
 say "Next"
 [ -s "$KEY" ] || echo "  1. spincounter-signer keygen     make the encrypted keys, then: spincounter-signer backup"
 echo "  2. nano $ENVF     set SPINCOUNTER_URL, your alert channel, the cold wallet addresses and floats"
 echo "  3. spincounter-signer public     put those lines in the website's settings"
 echo "  4. spincounter-signer start"
}

cmd_install(){
 local bundle=${1:-}
 [ -n "$bundle" ] && [ -f "$bundle" ] || die "usage: bash setup.sh signer-bundle.tgz   (make the bundle on your PC with deploy/signer/bundle.ps1)"
 bundle=$(readlink -f "$bundle")
 command -v apt-get >/dev/null || die "this script is for Ubuntu or Debian"
 check_ssh_key
 system_setup
 install_node
 install_code "$bundle"
 install_units
 next_steps
}

cmd_update(){
 local bundle=${1:-}
 [ -n "$bundle" ] && [ -f "$bundle" ] || die "usage: spincounter-signer update signer-bundle.tgz"
 install_node
 install_code "$(readlink -f "$bundle")"
 install_units
 next_steps
}

cmd_keygen(){
 [ -e "$KEY" ] && die "a key file already exists at $KEY. It is never replaced: every player's deposit address comes from it"
 [ -x "$NODE" ] && [ -f "$APP/current/crypto/keygen.mjs" ] || die "install first: bash setup.sh signer-bundle.tgz"
 echo "Choose the passphrase that encrypts the key file. Keep it apart from the paper backup:"
 echo "it is needed after every reboot (spincounter-signer unlock)."
 ask_passphrase new
 # a testnet key file (no CRYPTO_MAINNET); the passphrase goes in on stdin, never on a command line
 printf '%s' "$REPLY_PASS" | as_signer env -u CRYPTO_MAINNET WALLET_PASSPHRASE_FILE=/dev/stdin "$NODE" "$APP/current/crypto/keygen.mjs" "$KEY"
 chmod 400 "$KEY"
 remember_passphrase
 echo
 echo "Unlocked. Now write the backup on paper: spincounter-signer backup"
}

cmd_backup(){
 [ -s "$KEY" ] || die "no key file yet: spincounter-signer keygen"
 unlocked || die "locked: spincounter-signer unlock"
 cat <<'EOF'

Write ALL of this on paper. Two copies, kept in two different places.
Never photograph it, never type it into a website, chat or cloud note.
Anyone who has it can take every coin. Without it, a lost server means lost coins.
EOF
 WALLET_PASSPHRASE_FILE=/dev/stdin "$NODE" "$APP/current/crypto/keyfile.mjs" backup "$KEY" <"$PASS" || die "could not open the key file"
 echo
 echo "When done, clear the screen: clear"
}

cmd_public(){
 [ -s "$KEY" ] || die "no key file yet: spincounter-signer keygen"
 "$NODE" "$APP/current/crypto/keyfile.mjs" public "$KEY"
 echo
 echo "Also on the website: SIGNER_TOKEN (same as in $ENVF) and CRYPTO_CHAINS (same list)."
}

cmd_unlock(){
 [ -s "$KEY" ] || die "no key file yet: spincounter-signer keygen"
 ask_passphrase
 printf '%s' "$REPLY_PASS" | WALLET_PASSPHRASE_FILE=/dev/stdin "$NODE" "$APP/current/crypto/keyfile.mjs" check "$KEY" >/dev/null || die "wrong passphrase"
 remember_passphrase
 echo "Unlocked until the next reboot or spincounter-signer lock."
}

cmd_lock(){ rm -f "$PASS"; echo "Locked: nothing is signed or swept until spincounter-signer unlock."; }

cmd_start(){
 configured || die "not ready: make the keys (spincounter-signer keygen) and fill every CHANGE_ME in $ENVF"
 unlocked || die "locked: spincounter-signer unlock"
 [ -e "$JOURNAL" ] || die "the payout log $JOURNAL is missing; nothing would be paid. Run: spincounter-signer update <bundle>"
 log_protected || echo "WARNING: $JOURNAL is not append-only. Fix: chattr +a $JOURNAL"
 if [ -z "$(setting ALERT_TELEGRAM_BOT_TOKEN)$(setting ALERT_WEBHOOK_URL)" ]; then echo "WARNING: no alert channel in $ENVF: payouts and sweeps are only logged."; fi
 if [ -z "$(grep -E '^COLD_WALLET_[A-Z0-9_]+=.+' "$ENVF" || true)" ]; then echo "WARNING: no COLD_WALLET_ address in $ENVF: nothing above the float leaves the hot wallet."; fi
 systemctl enable --now spincounter-signer.timer spincounter-sweeper.timer
 say "Checking the website connection"
 systemctl start spincounter-signer.service || true
 journalctl -u spincounter-signer -n 5 --no-pager -o cat
 echo
 echo "On. Withdrawals you approve on the website are signed within a minute."
}

cmd_stop(){
 systemctl disable --now spincounter-signer.timer spincounter-sweeper.timer
 echo "Off. Approved withdrawals wait until: spincounter-signer start"
}

cmd_status(){
 if unlocked; then echo "Key file: unlocked"; else echo "Key file: LOCKED (nothing is signed or swept): spincounter-signer unlock"; fi
 if [ ! -e "$JOURNAL" ]; then echo "Payout log: MISSING (nothing is paid or swept)"; elif log_protected; then echo "Payout log: append-only"; else echo "Payout log: NOT append-only (chattr +a $JOURNAL)"; fi
 systemctl list-timers 'spincounter-*' --all --no-pager
 echo
 if [ -s "$JOURNAL" ]; then echo "Latest payouts and sweeps ($JOURNAL):"; tail -n 8 "$JOURNAL"; echo; fi
 journalctl -u spincounter-signer -u spincounter-sweeper -n 30 --no-pager -o short-iso
}

cmd_run(){ systemctl start spincounter-signer.service || true; journalctl -u spincounter-signer -n 15 --no-pager -o cat; echo "(no new lines: nothing approved to sign)"; }
cmd_log(){ [ -s "$JOURNAL" ] && cat "$JOURNAL" || echo "No payouts or sweeps yet."; }
cmd_sweep(){ systemctl start spincounter-sweeper.service || true; journalctl -u spincounter-sweeper -n 30 --no-pager -o cat; }

need_root
case "${1:-}" in
 install) cmd_install "${2:-}";;
 update) cmd_update "${2:-}";;
 keygen|unlock|lock|backup|public|start|stop|status|log|run|sweep) "cmd_$1";;
 *.tgz) cmd_install "$1";;
 *) sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'; exit 2;;
esac
