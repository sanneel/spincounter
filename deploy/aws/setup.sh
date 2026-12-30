#!/usr/bin/env bash
# Puts one release of the site live. Runs on the web server as root, from
# spincounter-update (made by spincounter.yaml), which has unpacked the release
# into /opt/spincounter/releases/RELEASE.new and loaded /etc/spincounter.conf.
# Installs what is missing (Node, Caddy, the services), starts the release and
# waits for the health check. If it fails, the release that was live comes back.
set -euo pipefail

NODE_MAJOR=24
CADDY=2.11.9
ROOT=/opt/spincounter
RELEASE=$1
DIR=$ROOT/releases/$RELEASE
export PATH=/usr/local/bin:$PATH

say(){ printf '\n== %s\n' "$*"; }
die(){ printf 'setup: %s\n' "$*" >&2; exit 1; }
[ "$(uname -m)" = aarch64 ] || die "this script is for arm64 servers"

install_node(){
 [[ "$(node -v 2>/dev/null || true)" == v$NODE_MAJOR.* ]] && return
 say "Node.js $NODE_MAJOR from nodejs.org, checksum verified"
 local base=https://nodejs.org/dist/latest-v$NODE_MAJOR.x tmp file
 tmp=$(mktemp -d)
 curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
 file=$(grep -oE 'node-v[0-9.]+-linux-arm64\.tar\.xz$' "$tmp/sums" | head -n1)
 [ -n "$file" ] || die "no Node $NODE_MAJOR for linux-arm64"
 curl -fsSL "$base/$file" -o "$tmp/$file"
 (cd "$tmp" && grep -E "  $file\$" sums | sha256sum -c --quiet -) || die "the Node download does not match its checksum"
 mkdir -p "/opt/${file%.tar.xz}"
 tar -xJf "$tmp/$file" -C "/opt/${file%.tar.xz}" --strip-components=1 --no-same-owner
 ln -sfn "/opt/${file%.tar.xz}/bin/node" /usr/local/bin/node
 ln -sfn "/opt/${file%.tar.xz}/bin/npm" /usr/local/bin/npm
 rm -rf "$tmp"
}

install_caddy(){
 [[ "$(caddy version 2>/dev/null || true)" == v$CADDY* ]] && return
 say "Caddy $CADDY, checksum verified"
 local base=https://github.com/caddyserver/caddy/releases/download/v$CADDY file=caddy_${CADDY}_linux_arm64.tar.gz tmp
 tmp=$(mktemp -d)
 curl -fsSL "$base/caddy_${CADDY}_checksums.txt" -o "$tmp/sums"
 curl -fsSL "$base/$file" -o "$tmp/$file"
 (cd "$tmp" && grep -E "  $file\$" sums | sha512sum -c --quiet -) || die "the Caddy download does not match its checksum"
 tar -xzf "$tmp/$file" -C "$tmp" caddy
 install -m 755 "$tmp/caddy" /usr/local/bin/caddy
 rm -rf "$tmp"
}

user(){ id -u "$1" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir "$2" --shell /sbin/nologin "$1"; }

services(){
 say "Services"
 user spincounter /var/lib/spincounter
 user caddy /var/lib/caddy
 curl -fsSL "https://truststore.pki.rds.amazonaws.com/$AWS_DEFAULT_REGION/$AWS_DEFAULT_REGION-bundle.pem" -o /etc/spincounter-db-ca.pem.new
 mv /etc/spincounter-db-ca.pem.new /etc/spincounter-db-ca.pem
 mkdir -p /etc/caddy
 local other=www.$DOMAIN
 case $DOMAIN in www.*) other=${DOMAIN#www.};; esac
 sed "/^#/!{s/DOMAIN/$DOMAIN/g;s/OTHER/$other/g}" "$DIR/deploy/aws/Caddyfile" >/etc/caddy/Caddyfile
 install -m 755 "$DIR/deploy/aws/check.sh" /usr/local/bin/spincounter-check
 install -m 644 "$DIR"/deploy/aws/systemd/* /etc/systemd/system/
 # logs stay on this server: journalctl -u spincounter
 mkdir -p /etc/systemd/journald.conf.d /var/log/journal
 printf '[Journal]\nStorage=persistent\nSystemMaxUse=1G\n' >/etc/systemd/journald.conf.d/spincounter.conf
 systemctl restart systemd-journald
 systemctl daemon-reload
 systemctl enable -q spincounter caddy
 systemctl enable -q --now spincounter-check.timer spincounter-patch.timer
 # Caddy keeps running through an update; only its settings are read again
 if systemctl is-active -q caddy; then systemctl reload caddy; else systemctl start caddy; fi
}

# up to 2 minutes: the old process answers its last requests first, then lets go of the database
healthy(){
 local i
 for ((i=0;i<60;i++)); do curl -fsS -m 3 -o /dev/null http://127.0.0.1:3000/healthz 2>/dev/null && return; sleep 2; done
 return 1
}

install_node
install_caddy
say "Release $RELEASE"
(cd "$DIR.new" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
before=$(readlink -f "$ROOT/current" || true)
if [ "$before" = "$DIR" ]; then
 # the live release again (a setting changed): its files stay
 rm -rf "$DIR.new"
else
 rm -rf "$DIR"; mv "$DIR.new" "$DIR"
fi
services
ln -sfn "$DIR" "$ROOT/current"
systemctl restart spincounter
if ! healthy; then
 journalctl -u spincounter -n 30 --no-pager -o cat || true
 if [ -d "$before" ] && [ "$before" != "$DIR" ]; then
  ln -sfn "$before" "$ROOT/current"; systemctl restart spincounter
  healthy && die "$RELEASE did not start. The release from before is live again."
 fi
 die "$RELEASE did not start"
fi
# keep the last five
find "$ROOT/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | tail -n +6 | cut -d' ' -f2- | while read -r old; do [ "$old" = "$DIR" ] || rm -rf "$old"; done
say "$RELEASE is live"
