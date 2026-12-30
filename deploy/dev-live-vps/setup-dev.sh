#!/usr/bin/env bash
# Samarveer Monitoring - set up the DEV deployment next to production on the same VPS (see docker-compose.yml).
#
#   sudo bash setup-dev.sh srv2302222.hstgr.cloud
#
# Needs: the VPS's Traefik (/docker/traefik, already used by production), the bundle from pack.ps1 (../live-server,
# ../admin-web, ../server-core, ../.dockerignore) and ./panel.env = your admin-web/.env.local (the DEV database).
# Production is not touched, except that Traefik gets two more entry points (:8082, :8083) and restarts (~2 s).
# Safe to run again: it keeps its secrets (.env) - also to update the dev panel after copying a new bundle.
set -euo pipefail

DOMAIN="${1:-}"
TRAEFIK_DIR="${TRAEFIK_DIR:-/docker/traefik}"
PANEL_PORT=8082
S3_PORT=8083
# Default: the Samarveer DEV backend on this VPS (sap-backend-dev, :8085). Set DEV_SAMARVEER_API_URL in .env to use another.
DEV_SAMARVEER_API_URL_DEFAULT="https://$DOMAIN:8085"
if [[ -z "$DOMAIN" || "$DOMAIN" == *"/"* || "$DOMAIN" == *":"* || "$DOMAIN" == -* ]]; then
  echo "Usage: sudo bash setup-dev.sh <name>   e.g. sudo bash setup-dev.sh srv2302222.hstgr.cloud" >&2; exit 1
fi
if [[ $EUID -ne 0 ]]; then echo "Run as root (sudo)." >&2; exit 1; fi
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
for f in ../live-server/server.js ../admin-web/Dockerfile ../server-core/src/index.js ../.dockerignore; do
  [[ -e "$f" ]] || { echo "$f not found: unpack the bundle from pack.ps1 (see README.md)." >&2; exit 1; }
done
[[ -f panel.env ]] || { echo "panel.env not found: copy your admin-web/.env.local here as panel.env (see README.md)." >&2; exit 1; }
for k in DATABASE_URL SESSION_SECRET; do grep -q "^$k=." panel.env || { echo "panel.env is missing $k" >&2; exit 1; }; done
chmod 600 panel.env
TC="$TRAEFIK_DIR/docker-compose.yml"
[[ -f "$TC" ]] || { echo "Traefik not found at $TC (set TRAEFIK_DIR=...)." >&2; exit 1; }

step() { echo; echo "== $*"; }
port_owner() { ss -Hltnp "sport = :$1" | grep -o 'users:((\"[^\"]*' | head -1 | cut -d'"' -f2; }
port_used() { ss -Hltn "sport = :$1" | grep -q .; }
port_used_udp() { ss -Hlun "sport = :$1" | grep -q .; }

step "Ports"
for p in $PANEL_PORT $S3_PORT; do
  if port_used "$p" && [[ "$(port_owner "$p" || true)" != traefik ]]; then echo "Port $p is in use by $(port_owner "$p" || echo '?')." >&2; exit 1; fi
done
for p in 3480 5352; do
  if (port_used "$p" || port_used_udp "$p") && ! docker ps --format '{{.Names}}' | grep -q '^dev-live-vps-coturn'; then
    echo "Port $p is in use (the dev TURN server needs it)." >&2; exit 1
  fi
done
echo "Free."

step "Traefik entry points :$PANEL_PORT (dev panel) and :$S3_PORT (dev screenshots)"
changed=""
for ep in "devmonitoring:$PANEL_PORT" "devs3:$S3_PORT"; do
  name="${ep%%:*}"; port="${ep##*:}"
  if ! grep -q -- "--entrypoints.$name.address=:$port" "$TC"; then
    [[ -n "$changed" ]] || cp "$TC" "$TC.bak-$(date +%Y%m%d%H%M%S)"
    sed -i "/--entrypoints\.$name\.address=/d" "$TC"
    sed -i "s#^\([[:space:]]*\)- --entrypoints.websecure.address=:443#&\n\1- --entrypoints.$name.address=:$port#" "$TC"
    grep -q -- "--entrypoints.$name.address=:$port" "$TC" || { echo "Could not add $name to $TC" >&2; exit 1; }
    changed=1
  fi
done
if [[ -n "$changed" ]]; then
  (cd "$TRAEFIK_DIR" && docker compose up -d) >/dev/null
  echo "Added to $TC (backup next to it); Traefik restarted."
fi
for i in $(seq 1 20); do [[ "$(port_owner $PANEL_PORT || true)" == traefik && "$(port_owner $S3_PORT || true)" == traefik ]] && break; sleep 1; done
for p in $PANEL_PORT $S3_PORT; do [[ "$(port_owner "$p" || true)" == traefik ]] || { echo "Traefik is not listening on :$p ('cd $TRAEFIK_DIR && docker compose logs')." >&2; exit 1; }; done
TRAEFIK_CID="$(cd "$TRAEFIK_DIR" && docker compose ps -q | head -1)"
ACME_DIR="$(sed -n 's#.*acme\.storage=\(.*\)/[^/]*$#\1#p' "$TC" | head -1)"; ACME_DIR="${ACME_DIR:-/letsencrypt}"
ACME_VOLUME="$(docker inspect "$TRAEFIK_CID" --format "{{range .Mounts}}{{if eq .Destination \"$ACME_DIR\"}}{{.Name}}{{end}}{{end}}" 2>/dev/null || true)"
[[ -n "$ACME_VOLUME" ]] || { echo "Can't find Traefik's certificate volume." >&2; exit 1; }
echo "Traefik is up; certificates in volume $ACME_VOLUME."

step "Firewall (ufw)"
if command -v ufw >/dev/null 2>&1; then
  ufw allow $PANEL_PORT/tcp >/dev/null; ufw allow $S3_PORT/tcp >/dev/null
  ufw allow 3480 >/dev/null; ufw allow 5352 >/dev/null; ufw allow 40000:44999/udp >/dev/null
  echo "Opened $PANEL_PORT/tcp, $S3_PORT/tcp, 3480 + 5352 (tcp/udp), 40000-44999/udp."
fi
echo "Open the same in Hostinger's panel firewall too if you use it."

step "Secrets (.env, kept on re-runs)"
get() { [[ -f .env ]] && sed -n "s/^$1=//p" .env || true; }
rnd() { openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-"$1"; }
DEV_SIGNALING_SECRET="$(get DEV_SIGNALING_SECRET)"; DEV_SIGNALING_SECRET="${DEV_SIGNALING_SECRET:-$(rnd 48)}"
DEV_TURN_SECRET="$(get DEV_TURN_SECRET)";           DEV_TURN_SECRET="${DEV_TURN_SECRET:-$(rnd 48)}"
DEV_S3_ACCESS_KEY="$(get DEV_S3_ACCESS_KEY)";       DEV_S3_ACCESS_KEY="${DEV_S3_ACCESS_KEY:-dev$(rnd 17)}"
DEV_S3_SECRET_KEY="$(get DEV_S3_SECRET_KEY)";       DEV_S3_SECRET_KEY="${DEV_S3_SECRET_KEY:-$(rnd 40)}"
DEV_SAMARVEER_API_URL="$(get DEV_SAMARVEER_API_URL)"; DEV_SAMARVEER_API_URL="${DEV_SAMARVEER_API_URL:-$DEV_SAMARVEER_API_URL_DEFAULT}"
# Enrollment key: panel.env's if it is long enough (a production-mode panel needs >= 24 characters), else a new one.
KEY_FROM_ENV="$(sed -n 's/^ENROLLMENT_KEY=//p' panel.env | tr -d '\r"' | head -1)"
DEV_ENROLLMENT_KEY="$(get DEV_ENROLLMENT_KEY)"
if [[ ${#KEY_FROM_ENV} -ge 24 ]]; then DEV_ENROLLMENT_KEY="$KEY_FROM_ENV"; else DEV_ENROLLMENT_KEY="${DEV_ENROLLMENT_KEY:-$(rnd 32)}"; fi
PUBLIC_IP="$(curl -fsS4 https://api.ipify.org || curl -fsS4 https://ifconfig.me)"
umask 077
cat > .env <<EOF
DEV_DOMAIN=$DOMAIN
PUBLIC_IP=$PUBLIC_IP
DEV_SIGNALING_SECRET=$DEV_SIGNALING_SECRET
DEV_TURN_SECRET=$DEV_TURN_SECRET
DEV_S3_ACCESS_KEY=$DEV_S3_ACCESS_KEY
DEV_S3_SECRET_KEY=$DEV_S3_SECRET_KEY
DEV_ENROLLMENT_KEY=$DEV_ENROLLMENT_KEY
DEV_SAMARVEER_API_URL=$DEV_SAMARVEER_API_URL
TRAEFIK_ACME_VOLUME=$ACME_VOLUME
EOF
cat > s3.json <<EOF
{ "identities": [ { "name": "monitoring-dev", "credentials": [ { "accessKey": "$DEV_S3_ACCESS_KEY", "secretKey": "$DEV_S3_SECRET_KEY" } ],
    "actions": ["Admin", "Read", "Write", "List", "Tagging"] } ] }
EOF
umask 022
chmod 644 s3.json   # SeaweedFS reads it as its own user; the folder is root's

step "turnserver.conf (dev TURN: 3480 / 5352, relay 40000-44999)"
cat > turnserver.conf <<EOF
# Generated by setup-dev.sh - run it again instead of editing.
listening-port=3480
tls-listening-port=5352
alt-listening-port=3481
alt-tls-listening-port=5353
external-ip=$PUBLIC_IP
min-port=40000
max-port=44999
realm=$DOMAIN
server-name=$DOMAIN
fingerprint
use-auth-secret
static-auth-secret=$DEV_TURN_SECRET
cert=/edge-certs/$DOMAIN/certificate.crt
pkey=/edge-certs/$DOMAIN/privatekey.key
no-multicast-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=240.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
user-quota=12
total-quota=300
stale-nonce=600
proc-user=nobody
proc-group=nogroup
log-file=stdout
simple-log
EOF
chmod 600 turnserver.conf

step "Screenshot store"
docker compose up -d s3
for i in $(seq 1 30); do
  docker compose exec -T s3 sh -c 'echo "s3.bucket.list" | weed shell -master=localhost:9333' 2>/dev/null | grep -q . && break; sleep 2
done
if ! docker compose exec -T s3 sh -c 'echo "s3.bucket.list" | weed shell -master=localhost:9333' 2>/dev/null | grep -q monitoring-dev-shots; then
  docker compose exec -T s3 sh -c 'echo "s3.bucket.create -name monitoring-dev-shots" | weed shell -master=localhost:9333' >/dev/null
fi
docker compose exec -T s3 sh -c 'echo "s3.bucket.list" | weed shell -master=localhost:9333' 2>/dev/null | grep -q monitoring-dev-shots \
  && echo "Bucket monitoring-dev-shots ready." || { echo "Could not create the bucket ('docker compose logs s3')." >&2; exit 1; }

step "Dev panel image (building: a few minutes)"
docker compose build panel signaling

step "Signaling + panel + certificate copier"
docker compose up -d signaling panel certs
echo "Waiting for the certificate copy (up to 3 min)..."
for i in $(seq 1 36); do
  docker compose run --rm --no-deps -T --entrypoint test coturn -f "/edge-certs/$DOMAIN/certificate.crt" >/dev/null 2>&1 && { echo "Certificate ready."; break; }
  [[ $i -eq 36 ]] && { echo "No certificate yet: 'docker compose logs certs' and Traefik's logs." >&2; exit 1; }
  sleep 5
done

step "Dev TURN (coturn)"
docker compose up -d --force-recreate coturn
echo "0 4 * * 0 root cd $HERE && docker compose restart coturn >/dev/null 2>&1" > /etc/cron.d/samarveer-dev-coturn

step "Check"
URL="https://$DOMAIN:$PANEL_PORT"
for i in $(seq 1 60); do curl -fsS "$URL/api/health" >/dev/null 2>&1 && break; [[ $i -eq 60 ]] && { echo "The dev panel did not answer: 'docker compose logs panel'." >&2; exit 1; }; sleep 5; done
echo "$URL/api/health: ok"
curl -fsS "$URL/live-health" >/dev/null && echo "$URL/live-health: ok" || echo "WARNING: live-health did not answer"
code="$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN:$S3_PORT/monitoring-dev-shots/x")"
[[ "$code" == 403 ]] && echo "https://$DOMAIN:$S3_PORT: reachable, refuses unsigned access (403) as it should" || echo "WARNING: screenshot store answered $code (expected 403)"
docker compose ps

cat <<EOF

========================================================================================================
 DEV deployment is up:   panel  $URL      (logins: $DEV_SAMARVEER_API_URL)
                         live   wss://$DOMAIN:$PANEL_PORT/signal  + TURN $DOMAIN:3480 / 5352
                         shots  https://$DOMAIN:$S3_PORT (bucket monitoring-dev-shots)
 Production (:8081) is unchanged.

 Dev agents: in dev_dist\\install-agent.cmd set
   SERVER=$URL
   ENROLLMENTKEY=$DEV_ENROLLMENT_KEY
 Keep it private. All dev secrets are in $HERE/.env (root only).
 Update the dev panel later: copy a new bundle, then run this again.
========================================================================================================
EOF
