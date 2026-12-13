#!/usr/bin/env bash
# SpinCounter signer server: one small Ubuntu VPS (22.04 or 24.04) that holds the
# hot wallet key and the deposit seed, and does nothing else.
#  - Every minute it signs withdrawals the host has approved on the website.
#  - Twice a day it sweeps deposits into the hot wallet.
#  - It accepts no connections except SSH with a key. It only calls out: to your
#    website and to the coin networks' public APIs.
#
# First time, as root, next to the bundle made by deploy/signer/bundle.ps1:
#   bash setup.sh signer-bundle.tgz
# After that the script is installed as `spincounter-signer`:
#   spincounter-signer keygen     make the keys (once; never replaced)
#   spincounter-signer backup     show the seed words and hot key to write on paper
#   spincounter-signer public     what the website needs, and the hot wallet addresses
#   spincounter-signer start      turn signing and sweeping on
#   spincounter-signer stop       turn them off
#   spincounter-signer status     timers and the latest log lines
#   spincounter-signer run        sign approved withdrawals now
#   spincounter-signer sweep      sweep deposits now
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
NEW_TOKEN=

say(){ printf '\n== %s\n' "$*"; }
die(){ printf 'spincounter-signer: %s\n' "$*" >&2; exit 1; }
need_root(){ [ "$(id -u)" -eq 0 ] || die "run as root (sudo spincounter-signer ...)"; }
# run as the service user, from a folder it can read
as_signer(){ (cd / && runuser -u "$SVC" -- "$@"); }
configured(){ [ -s "$KEY" ] && [ -f "$ENVF" ] && ! grep -q 'CHANGE_ME' "$ENVF"; }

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
 apt-get "${o[@]}" install ca-certificates curl xz-utils ufw unattended-upgrades util-linux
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

[Service]
Type=oneshot
User=$SVC
Group=$SVC
EnvironmentFile=$ENVF
Environment=WALLET_FILE=$KEY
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
 [ -s "$KEY" ] || echo "  1. spincounter-signer keygen     make the keys, then: spincounter-signer backup"
 echo "  2. nano $ENVF     set SPINCOUNTER_URL (and anything else marked CHANGE_ME)"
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
 as_signer env CRYPTO_MAINNET=yes "$NODE" "$APP/current/crypto/keygen.mjs" "$KEY"
 chmod 400 "$KEY"
 echo
 echo "Now write the backup on paper: spincounter-signer backup"
}

cmd_backup(){
 [ -s "$KEY" ] || die "no key file yet: spincounter-signer keygen"
 cat <<'EOF'

Write ALL of this on paper. Two copies, kept in two different places.
Never photograph it, never type it into a website, chat or cloud note.
Anyone who has it can take every coin. Without it, a lost server means lost coins.
EOF
 "$NODE" -e '
  const k=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
  const w=k.depositMnemonic.split(" ");
  console.log("\nDeposit seed, "+w.length+" words:");
  for(let i=0;i<w.length;i+=4)console.log("  "+w.slice(i,i+4).map((x,j)=>String(i+j+1).padStart(2)+". "+x.padEnd(9)).join("  "));
  console.log("\nHot wallet key (not part of the words), 64 characters in groups of 4:");
  console.log("  "+k.hotPrivateKey.slice(2).match(/.{4}/g).join(" "));
 ' "$KEY"
 echo
 echo "When done, clear the screen: clear"
}

cmd_public(){
 [ -s "$KEY" ] || die "no key file yet: spincounter-signer keygen"
 "$NODE" -e '
  const k=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
  console.log("\nFor the website settings (public, safe to copy):");
  console.log("HOT_WALLET_PUBKEY="+k.hotPublicKey);
  for(const [env,x] of Object.entries(k.xpubs||{}))console.log(env+"="+x);
  console.log("\nHot wallet addresses (send the float here; on tron also 100-200 TRX for fees):");
  for(const [net,a] of Object.entries(k.hotAddresses||{}))console.log("  "+net.padEnd(12)+" "+a);
 ' "$KEY"
 echo
 echo "Also on the website: SIGNER_TOKEN (same as in $ENVF), CRYPTO_CHAINS, CRYPTO_MAINNET=yes"
}

cmd_start(){
 configured || die "not ready: make the keys (spincounter-signer keygen) and fill every CHANGE_ME in $ENVF"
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
 systemctl list-timers 'spincounter-*' --all --no-pager
 echo
 journalctl -u spincounter-signer -u spincounter-sweeper -n 30 --no-pager -o short-iso
}

cmd_run(){ systemctl start spincounter-signer.service || true; journalctl -u spincounter-signer -n 15 --no-pager -o cat; echo "(no new lines: nothing approved to sign)"; }
cmd_sweep(){ systemctl start spincounter-sweeper.service || true; journalctl -u spincounter-sweeper -n 30 --no-pager -o cat; }

need_root
case "${1:-}" in
 install) cmd_install "${2:-}";;
 update) cmd_update "${2:-}";;
 keygen|backup|public|start|stop|status|run|sweep) "cmd_$1";;
 *.tgz) cmd_install "$1";;
 *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 2;;
esac
