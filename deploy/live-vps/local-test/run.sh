#!/usr/bin/env bash
# Local test of the VPS stack. Run from WSL or Git Bash:  bash run.sh [up|up panel|down]
#   up panel: also builds the panel from the pack.ps1 bundle (dist/samarveer-vps.tar.gz) and serves it on
#             https://panel.localhost:8443 with the dev settings (admin-web/.env.local, localhost -> Docker host).
# Writes .env and turnserver.conf here (from ../setup.sh's template), starts caddy + signaling, waits for the
# local certificate, starts coturn and checks https://live.localhost:8443/health.
set -euo pipefail
cd "$(dirname "$0")"
DOCKER="$(command -v docker.exe || command -v docker)"
if [[ "${1:-up}" == "down" ]]; then "$DOCKER" compose --profile panel down -v; rm -rf .env turnserver.conf panel.env .bundle; exit 0; fi
WITH_PANEL=$([[ "${2:-}" == "panel" ]] && echo 1 || true)

# The LAN address of the adapter with the internet gateway (not WSL / Docker virtual adapters).
HOST_IP="${HOST_IP:-$(powershell.exe -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { \$_.IPv4DefaultGateway } | Select-Object -First 1).IPv4Address.IPAddress" | tr -d '\r')}"
DOMAIN=live.localhost
SIG="$(openssl rand -hex 24)"; TURN="$(openssl rand -hex 24)"
printf 'LIVE_SIGNALING_SECRET=%s\nLIVE_TURN_SECRET=%s\nHOST_IP=%s\n' "$SIG" "$TURN" "$HOST_IP" > .env

# turnserver.conf exactly as setup.sh writes it, then the local differences.
CERT_DIR="/caddy-data/caddy/certificates/local/$DOMAIN"
awk '/^cat > turnserver.conf <<EOF$/{f=1;next} /^EOF$/{if(f){exit}} f' ../setup.sh \
  | sed -e "s#\$PUBLIC_IP#$HOST_IP#g; s#\$DOMAIN#$DOMAIN#g; s#\$LIVE_TURN_SECRET#$TURN#g; s#\$CERT_DIR#$CERT_DIR#g" \
  | sed -e 's/^min-port=.*/min-port=49160/; s/^max-port=.*/max-port=49180/' \
  | grep -vE '^denied-peer-ip=(10\.|172\.16\.|192\.168\.|127\.)' > turnserver.conf
echo "allow-loopback-peers" >> turnserver.conf

"$DOCKER" compose up -d --build caddy signaling
for i in $(seq 1 30); do
  "$DOCKER" compose exec -T caddy test -f "/data/caddy/certificates/local/$DOMAIN/$DOMAIN.crt" && break
  sleep 2
done
"$DOCKER" compose up -d coturn
if [[ -n "$WITH_PANEL" ]]; then
  [[ -f ../../../dist/samarveer-vps.tar.gz ]] || { echo "Run deploy/live-vps/pack.ps1 first (dist/samarveer-vps.tar.gz)." >&2; exit 1; }
  rm -rf .bundle && mkdir .bundle && tar -xzf ../../../dist/samarveer-vps.tar.gz -C .bundle
  # Dev settings, with this PC's services reached from inside Docker.
  tr -d '\r' < ../../../admin-web/.env.local | grep -vE '^(LIVE_|KVS_)' \
    | sed -E 's#(localhost|127\.0\.0\.1)#host.docker.internal#g' \
    | sed -E 's#^ENROLLMENT_KEY=.*#ENROLLMENT_KEY=local-test-only-enrollment-key-0000#' > panel.env   # production needs >= 24 chars
  "$DOCKER" compose --profile panel build panel
  "$DOCKER" compose --profile panel up -d panel
  for i in $(seq 1 60); do curl.exe -skf https://panel.localhost:8443/api/health >/dev/null 2>&1 && break; sleep 3; done
  echo "panel (https via Caddy): $(curl.exe -sk -o /dev/null -w '%{http_code}' https://panel.localhost:8443/login)"
fi
sleep 3
echo "health (https via Caddy): $(curl.exe -sk https://$DOMAIN:8443/health 2>/dev/null || curl -sk https://$DOMAIN:8443/health)"
"$DOCKER" compose --profile panel ps --format 'table {{.Service}}\t{{.Status}}'
echo "HOST_IP=$HOST_IP"
