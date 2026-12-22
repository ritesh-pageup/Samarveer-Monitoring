#!/usr/bin/env bash
# Local test of the live-view VPS stack. Run from WSL or Git Bash:  bash run.sh [up|down]
# Writes .env and turnserver.conf here (from ../setup.sh's template), starts caddy + signaling, waits for the
# local certificate, starts coturn and checks https://live.localhost:8443/health.
set -euo pipefail
cd "$(dirname "$0")"
DOCKER="$(command -v docker.exe || command -v docker)"
if [[ "${1:-up}" == "down" ]]; then "$DOCKER" compose down -v; rm -f .env turnserver.conf; exit 0; fi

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
sleep 3
echo "health (https via Caddy): $(curl.exe -sk https://$DOMAIN:8443/health 2>/dev/null || curl -sk https://$DOMAIN:8443/health)"
"$DOCKER" compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "HOST_IP=$HOST_IP"
