#!/usr/bin/env bash
# Samarveer Monitoring - set up the VPS on Ubuntu (22.04 / 24.04): self-hosted live view, and optionally the admin
# panel too (moving it off Azure).
#
#   sudo bash setup.sh live.example.com                          live view only (signaling + TURN)
#   sudo bash setup.sh live.example.com monitor.example.com      live view + the panel on its own domain
#   sudo bash setup.sh srv123.hstgr.cloud --panel                 both on ONE name (no own domain: e.g. the VPS's
#                                                                 Hostinger hostname): the panel at /, signaling at /signal
#   ... --panel-port=8081                                         also serve the panel with HTTPS on this port
#   sudo bash setup.sh srv123.hstgr.cloud --panel --edge=traefik --panel-port=8081
#        share the VPS with other Docker projects: Traefik (/docker/traefik, as Hostinger installs it) keeps ports 80/443
#        and the certificates; this project lives only on https://<name>:8081 (panel at /, live view at /signal).
#
# Run it from this folder, unpacked from the bundle that pack.ps1 makes (see README.md): ../live-server, and for the
# panel also ../admin-web, ../server-core, ../.dockerignore and ./panel.env (your admin-web/.env.production.local).
# Safe to run again (also to switch between Caddy and Traefik): it keeps the secrets it generated the first time.
set -euo pipefail

DOMAIN="${1:-}"
PANEL_DOMAIN="${2:-}"
PANEL_PORT=""
EDGE="caddy"
TRAEFIK_DIR="${TRAEFIK_DIR:-/docker/traefik}"
for a in "${@:3}"; do
  case "$a" in
    --panel-port=*) PANEL_PORT="${a#--panel-port=}" ;;
    --edge=caddy|--edge=traefik) EDGE="${a#--edge=}" ;;
    *) echo "Unknown option: $a" >&2; exit 1 ;;
  esac
done
[[ "$PANEL_DOMAIN" == "--panel" ]] && PANEL_DOMAIN="$DOMAIN"   # one name for both
SHARED=$([[ -n "$PANEL_DOMAIN" && "$PANEL_DOMAIN" == "$DOMAIN" ]] && echo 1 || true)
bad_domain() { [[ -z "$1" || "$1" == *"/"* || "$1" == *":"* || "$1" == *" "* || "$1" == -* ]]; }
if bad_domain "$DOMAIN" || { [[ -n "$PANEL_DOMAIN" ]] && bad_domain "$PANEL_DOMAIN"; }; then
  echo "Usage: sudo bash setup.sh <live-domain> [<panel-domain> | --panel] [--panel-port=N] [--edge=traefik]" >&2
  echo "   e.g. sudo bash setup.sh live.example.com monitor.example.com   (two names, each with a DNS A record to this VPS)" >&2
  echo "        sudo bash setup.sh srv123.hstgr.cloud --panel            (one name for both: panel at /, signaling at /signal)" >&2
  echo "        sudo bash setup.sh srv123.hstgr.cloud --panel --edge=traefik --panel-port=8081   (behind Traefik, only on :8081)" >&2
  exit 1
fi
if [[ "$EDGE" == "traefik" ]]; then
  [[ -n "$SHARED" ]] || { echo "--edge=traefik needs one name for both: <name> --panel" >&2; exit 1; }
  PANEL_PORT="${PANEL_PORT:-8081}"
  [[ -f "$TRAEFIK_DIR/docker-compose.yml" ]] || { echo "Traefik not found at $TRAEFIK_DIR/docker-compose.yml (set TRAEFIK_DIR=...)" >&2; exit 1; }
fi
if [[ -n "$PANEL_PORT" ]] && ! [[ "$PANEL_PORT" =~ ^[0-9]+$ && $PANEL_PORT -ge 1024 && $PANEL_PORT -le 65535 && $PANEL_PORT -ne 3478 && $PANEL_PORT -ne 5349 ]]; then
  echo "--panel-port must be a free port number from 1024 to 65535 (not 3478 / 5349)" >&2; exit 1
fi
[[ -n "$PANEL_PORT" && -z "$PANEL_DOMAIN" ]] && { echo "--panel-port needs the panel (a panel domain or --panel)" >&2; exit 1; }
if [[ $EUID -ne 0 ]]; then echo "Run as root (sudo)." >&2; exit 1; fi
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
if [[ ! -f ../live-server/server.js ]]; then
  echo "../live-server not found: unpack the bundle from pack.ps1 (see README.md)." >&2
  exit 1
fi
if [[ -n "$PANEL_DOMAIN" ]]; then
  for f in ../admin-web/Dockerfile ../server-core/src/index.js ../.dockerignore; do
    [[ -e "$f" ]] || { echo "$f not found: the panel needs the full bundle from pack.ps1 (see README.md)." >&2; exit 1; }
  done
  if [[ ! -f panel.env ]]; then
    echo "panel.env not found: copy your admin-web/.env.production.local here as panel.env (see README.md)." >&2
    exit 1
  fi
  missing=""
  for k in DATABASE_URL SESSION_SECRET ENROLLMENT_KEY SAMARVEER_API_URL AWS_REGION SQS_QUEUE_URL S3_BUCKET; do
    grep -q "^$k=." panel.env || missing="$missing $k"
  done
  if [[ -n "$missing" ]]; then echo "panel.env is missing:$missing" >&2; exit 1; fi
  chmod 600 panel.env
fi

step() { echo; echo "== $*"; }
# Where browsers and agents reach this project: Caddy on 443 (and optionally PANEL_PORT); Traefik only on PANEL_PORT.
if [[ "$EDGE" == "traefik" ]]; then PUBLIC_HOST="$DOMAIN:$PANEL_PORT"; else PUBLIC_HOST="$DOMAIN"; fi
PANEL_URL="https://$( [[ "$EDGE" == "traefik" ]] && echo "$PANEL_DOMAIN:$PANEL_PORT" || echo "$PANEL_DOMAIN" )"
LIVE_HEALTH="https://$PUBLIC_HOST/$([[ -n "$SHARED" ]] && echo live-health || echo health)"
COMPOSE=(docker compose --profile caddy --profile traefik --profile panel)   # every service, for stop/remove

step "Public IP and DNS"
PUBLIC_IP="$(curl -fsS4 https://api.ipify.org || curl -fsS4 https://ifconfig.me)"
echo "This VPS: $PUBLIC_IP"
for name in "$DOMAIN" $([[ -n "$SHARED" ]] || echo "$PANEL_DOMAIN"); do
  # Ask public DNS (Google DNS over HTTPS): the VPS's own name resolves to 127.0.1.1 locally (/etc/hosts).
  DNS_IP="$(curl -fsS "https://dns.google/resolve?name=$name&type=A" 2>/dev/null | grep -o '"data":"[0-9.]*"' | head -1 | cut -d'"' -f4 || true)"
  [[ -n "$DNS_IP" ]] || DNS_IP="$(getent ahostsv4 "$name" | awk 'NR==1{print $1}' || true)"
  if [[ "$DNS_IP" != "$PUBLIC_IP" ]]; then
    echo "WARNING: $name resolves to '${DNS_IP:-nothing}', not $PUBLIC_IP."
    echo "         Add a DNS A record $name -> $PUBLIC_IP first; its HTTPS certificate can't be issued until it points here."
    read -r -p "Continue anyway? [y/N] " ok
    [[ "$ok" == "y" || "$ok" == "Y" ]] || exit 1
  fi
done

step "Clock"
# TURN credentials, connect tokens and panel sessions expire on the clock: keep it synced (on by default on Ubuntu).
timedatectl set-ntp true 2>/dev/null || true
date -u

step "Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null

MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [[ -n "$PANEL_DOMAIN" && $MEM_MB -lt 6000 ]] && ! swapon --show | grep -q .; then
  step "Swap (the panel's build needs more memory than this VPS has: ${MEM_MB} MB)"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "2 GB swap added."
fi

# Who listens on a TCP port: "" (free) or the process name.
port_owner() { ss -Hltnp "sport = :$1" | grep -o 'users:((\"[^\"]*' | head -1 | cut -d'"' -f2; }
port_used() { ss -Hltn "sport = :$1" | grep -q .; }

if [[ "$EDGE" == "traefik" ]]; then
  step "Traefik (keeps 80/443; this project gets the entry point :$PANEL_PORT)"
  # Our own Caddy (Caddy mode, an earlier run) would hold 80/443: remove it.
  "${COMPOSE[@]}" rm -sf caddy >/dev/null 2>&1 || true
  owner="$(port_owner "$PANEL_PORT" || true)"
  if port_used "$PANEL_PORT" && [[ "$owner" != traefik ]]; then
    echo "Port $PANEL_PORT is in use by ${owner:-another program}. Pick another --panel-port." >&2; exit 1
  fi
  TC="$TRAEFIK_DIR/docker-compose.yml"
  if ! grep -q -- "--entrypoints.monitoring.address=:$PANEL_PORT" "$TC"; then
    cp "$TC" "$TC.bak-$(date +%Y%m%d%H%M%S)"
    sed -i '/--entrypoints\.monitoring\.address=/d' "$TC"
    sed -i "s#^\([[:space:]]*\)- --entrypoints.websecure.address=:443#&\n\1- --entrypoints.monitoring.address=:$PANEL_PORT#" "$TC"
    grep -q -- "--entrypoints.monitoring.address=:$PANEL_PORT" "$TC" \
      || { echo "Could not add the entry point to $TC (no '- --entrypoints.websecure.address=:443' line?)" >&2; exit 1; }
    echo "Added entry point 'monitoring' (:$PANEL_PORT) to $TC (backup next to it)."
  fi
  (cd "$TRAEFIK_DIR" && docker compose up -d) >/dev/null
  for i in $(seq 1 20); do [[ "$(port_owner 80 || true)" == traefik ]] && break; sleep 1; done
  for port in 80 443 "$PANEL_PORT"; do
    [[ "$(port_owner "$port" || true)" == traefik ]] || { echo "Traefik is not listening on :$port: 'cd $TRAEFIK_DIR && docker compose logs'." >&2; exit 1; }
  done
  echo "Traefik is up on 80, 443 and $PANEL_PORT."
  # The volume the running Traefik really stores acme.json in (asked from the container: a name search can match
  # another, older volume).
  TRAEFIK_CID="$(cd "$TRAEFIK_DIR" && docker compose ps -q | head -1)"
  ACME_DIR="$(sed -n 's#.*acme\.storage=\(.*\)/[^/]*$#\1#p' "$TC" | head -1)"
  ACME_DIR="${ACME_DIR:-/letsencrypt}"
  ACME_VOLUME="$(docker inspect "$TRAEFIK_CID" --format "{{range .Mounts}}{{if eq .Destination \"$ACME_DIR\"}}{{.Name}}{{end}}{{end}}" 2>/dev/null || true)"
  [[ -n "$ACME_VOLUME" ]] || { echo "Can't find the volume Traefik keeps its certificates in ($ACME_DIR)." >&2; exit 1; }
  echo "Traefik's certificates: volume $ACME_VOLUME" 
else
  step "Ports 80 and 443"
  # Caddy needs both (HTTPS + certificates). Hostinger OS templates can come with a web server already on them.
  busy=""
  for port in 80 443 $PANEL_PORT; do
    if port_used "$port"; then
      owner="$(port_owner "$port" || true)"
      if [[ -n "$owner" && "$owner" != docker-proxy ]] || ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^live-vps-caddy'; then
        busy="$busy $port(${owner:-unknown})"
      fi
    fi
  done
  if [[ -n "$busy" ]]; then
    echo "In use:$busy. Caddy needs ports 80 and 443 for HTTPS." >&2
    echo "Find it:   ss -ltnp 'sport = :80'     then stop it, e.g.: systemctl disable --now nginx   (or apache2 / lsws)" >&2
    echo "           docker ps                  (a container publishing 80/443: docker stop <name> && docker rm <name>)" >&2
    echo "Sharing the VPS with other projects behind Traefik? Use --edge=traefik instead." >&2
    exit 1
  fi
  echo "Free."
  "${COMPOSE[@]}" rm -sf certs >/dev/null 2>&1 || true   # from an earlier Traefik-mode run
fi

step "Firewall (ufw)"
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  [[ -n "$PANEL_PORT" ]] && ufw allow "$PANEL_PORT/tcp" >/dev/null   # the panel's HTTPS port
  ufw allow 3478 >/dev/null              # STUN/TURN, UDP + TCP
  ufw allow 5349 >/dev/null              # TURN over TLS
  ufw allow 49152:65535/udp >/dev/null   # TURN relay ports
  ufw --force enable >/dev/null
  ufw status | sed 's/^/  /'
else
  echo "ufw not installed: open 80/tcp, 443/tcp, 3478 tcp+udp, 5349 tcp+udp, 49152-65535/udp yourself."
fi
echo "Also open the same ports in Hostinger's panel firewall (VPS > Security > Firewall) if you use it${PANEL_PORT:+ (and $PANEL_PORT/tcp)}."

step "Secrets (.env)"
# Re-runs keep the secrets from the first run (only those: the domains, IP and mode are taken fresh).
if [[ -f .env ]]; then
  LIVE_SIGNALING_SECRET="$(sed -n 's/^LIVE_SIGNALING_SECRET=//p' .env)"
  LIVE_TURN_SECRET="$(sed -n 's/^LIVE_TURN_SECRET=//p' .env)"
  echo "Keeping the existing secrets."
fi
LIVE_SIGNALING_SECRET="${LIVE_SIGNALING_SECRET:-$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)}"
LIVE_TURN_SECRET="${LIVE_TURN_SECRET:-$(openssl rand -base64 48 | tr -d '\n/+=' | cut -c1-48)}"
PROFILES="$EDGE${PANEL_DOMAIN:+,panel}"
umask 077
cat > .env <<EOF
LIVE_DOMAIN=$DOMAIN
PANEL_DOMAIN=$PANEL_DOMAIN
PUBLIC_IP=$PUBLIC_IP
LIVE_PUBLIC_HOST=$PUBLIC_HOST
LIVE_SIGNALING_SECRET=$LIVE_SIGNALING_SECRET
LIVE_TURN_SECRET=$LIVE_TURN_SECRET
COMPOSE_PROFILES=$PROFILES
EDGE=$EDGE
PANEL_PORT_MAP=$([[ "$EDGE" == caddy && -n "$PANEL_PORT" ]] && echo "$PANEL_PORT:$PANEL_PORT" || true)
TRAEFIK_ENABLE=$([[ "$EDGE" == traefik ]] && echo true || echo false)
TRAEFIK_ENTRYPOINT=monitoring
TRAEFIK_ACME_VOLUME=${ACME_VOLUME:-traefik_traefik-letsencrypt}
EOF
umask 022

if [[ "$EDGE" == "caddy" ]]; then
  step "Caddyfile"
  if [[ -n "$SHARED" ]]; then
    cat > Caddyfile <<EOF
# Generated by setup.sh - run it again instead of editing. One name: live-view signaling at /signal, the panel at /.
$DOMAIN {
	handle /signal* {
		reverse_proxy signaling:8080
	}
	handle /live-health {
		rewrite * /health
		reverse_proxy signaling:8080
	}
	handle {
		encode zstd gzip
		reverse_proxy panel:3100
	}
}
EOF
  else
    cat > Caddyfile <<EOF
# Generated by setup.sh - run it again instead of editing.
$DOMAIN {
	handle /signal* {
		reverse_proxy signaling:8080
	}
	handle /health {
		reverse_proxy signaling:8080
	}
	handle {
		respond "Not found" 404
	}
}
EOF
    if [[ -n "$PANEL_DOMAIN" ]]; then
      cat >> Caddyfile <<EOF

$PANEL_DOMAIN {
	encode zstd gzip
	reverse_proxy panel:3100
}
EOF
    fi
  fi
  if [[ -n "$PANEL_PORT" ]]; then
    # The same panel with HTTPS on an extra port (same certificate: it is per name, not per port).
    cat >> Caddyfile <<EOF

$PANEL_DOMAIN:$PANEL_PORT {
	encode zstd gzip
	reverse_proxy panel:3100
}
EOF
  fi
  CERT_FILE="/caddy-data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$DOMAIN/$DOMAIN.crt"
  KEY_FILE="/caddy-data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$DOMAIN/$DOMAIN.key"
else
  # Traefik's certificate, written out of acme.json as files by the "certs" service (traefik-certs-dumper).
  CERT_FILE="/edge-certs/$DOMAIN/certificate.crt"
  KEY_FILE="/edge-certs/$DOMAIN/privatekey.key"
fi

step "turnserver.conf"
cat > turnserver.conf <<EOF
# Generated by setup.sh - run it again instead of editing.
listening-port=3478
tls-listening-port=5349
external-ip=$PUBLIC_IP
min-port=49152
max-port=65535
realm=$DOMAIN
server-name=$DOMAIN
fingerprint
# TURN REST API credentials: the panel signs short-lived ones with the same secret (LIVE_TURN_SECRET).
use-auth-secret
static-auth-secret=$LIVE_TURN_SECRET
cert=$CERT_FILE
pkey=$KEY_FILE
# (TLS 1.0/1.1 and the telnet admin console are off by default in current coturn.)
no-multicast-peers
# Never relay into private / local networks (the VPS's own network, cloud metadata, ...).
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
# Limits: live view is one viewer at a time plus small Devices-page cards; these leave room and stop abuse.
user-quota=12
total-quota=300
stale-nonce=600
proc-user=nobody
proc-group=nogroup
log-file=stdout
simple-log
EOF
chmod 600 turnserver.conf   # holds the TURN secret

if [[ -n "$PANEL_DOMAIN" ]]; then
  step "Panel image (building: a few minutes)"
  docker compose build panel
fi

if [[ "$EDGE" == "caddy" ]]; then
  step "HTTPS (Caddy) + signaling${PANEL_DOMAIN:+ + panel}"
  docker compose up -d --build caddy signaling ${PANEL_DOMAIN:+panel}
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true   # re-runs: new Caddyfile
  CERT_TEST=(docker compose exec -T caddy test -f "/data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$DOMAIN/$DOMAIN.crt")
else
  step "Signaling${PANEL_DOMAIN:+ + panel} behind Traefik, and the certificate copier"
  docker compose up -d --build signaling ${PANEL_DOMAIN:+panel}
  docker compose up -d --force-recreate certs   # always with the volume found above
  # Traefik requests the certificate when it sees our routers; it lands in acme.json, the copier writes the files.
  CERT_TEST=(docker compose run --rm --no-deps -T --entrypoint test coturn -f "$CERT_FILE")
fi
echo "Waiting for the Let's Encrypt certificate (up to 3 min)..."
for i in $(seq 1 36); do
  if "${CERT_TEST[@]}" >/dev/null 2>&1; then echo "Certificate ready."; break; fi
  if [[ $i -eq 36 ]]; then
    echo "No certificate yet. Check: DNS, port 80 open, then 'docker compose logs $([[ $EDGE == caddy ]] && echo caddy || echo certs)'$([[ $EDGE == traefik ]] && echo " and 'cd $TRAEFIK_DIR && docker compose logs'")." >&2
    exit 1
  fi
  sleep 5
done

step "TURN (coturn)"
docker compose up -d --force-recreate coturn
# Weekly restart so coturn loads the renewed certificate (Let's Encrypt: every ~60 days).
echo "0 4 * * 0 root cd $HERE && docker compose restart coturn >/dev/null 2>&1" > /etc/cron.d/samarveer-live-coturn

if [[ -n "$PANEL_DOMAIN" ]]; then
  step "Panel"
  echo "Waiting for $PANEL_URL/api/health (up to 5 min)..."
  for i in $(seq 1 60); do
    if curl -fsS "$PANEL_URL/api/health" >/dev/null 2>&1; then
      echo "Panel is up."
      if [[ "$EDGE" == caddy && -n "$PANEL_PORT" ]]; then
        sleep 2
        curl -fsS "https://$PANEL_DOMAIN:$PANEL_PORT/api/health" >/dev/null 2>&1 && echo "Also on https://$PANEL_DOMAIN:$PANEL_PORT" \
          || echo "WARNING: https://$PANEL_DOMAIN:$PANEL_PORT did not answer: open port $PANEL_PORT/tcp in Hostinger's firewall too"
      fi
      break
    fi
    if [[ $i -eq 60 ]]; then
      echo "The panel did not answer. Check 'docker compose logs panel' (configuration errors are listed there)$([[ $EDGE == traefik ]] && echo ", Hostinger's firewall for port $PANEL_PORT, and Traefik's logs")." >&2
      exit 1
    fi
    sleep 5
  done
fi

step "Check"
sleep 3
if curl -fsS "$LIVE_HEALTH" >/dev/null; then echo "$LIVE_HEALTH: ok"; else echo "WARNING: $LIVE_HEALTH did not answer"; fi
docker compose ps

if [[ -n "$PANEL_DOMAIN" ]]; then
cat <<EOF

========================================================================================================
 Done. The panel runs at $PANEL_URL with live view on this server (wss://$PUBLIC_HOST/signal).
$([[ "$EDGE" == traefik ]] && echo " Front door: Traefik ($TRAEFIK_DIR) on 80/443 for all projects; this project only on :$PANEL_PORT.")

 Its background worker shares one lock with the Azure app, so both can run side by side while you move:
   1. Sign in at $PANEL_URL and check Dashboard, Devices and a live view.
   2. Point the agents at it: run install-agent.cmd with SERVER=$PANEL_URL on each PC
      (same PC, same employee: only the server address changes).
   3. When no PC reports to Azure any more, stop the Azure app.
 Update the panel later: copy the new bundle, then run this setup again (same arguments).

 For the Azure panel meanwhile, these 3 lines in admin-web/.env.production.local give it the same live server:
LIVE_SIGNALING_URL=wss://$PUBLIC_HOST/signal
LIVE_SIGNALING_SECRET=$LIVE_SIGNALING_SECRET
LIVE_TURN_SECRET=$LIVE_TURN_SECRET
 Keep these secrets private. They are also in $HERE/.env (readable by root only).
========================================================================================================
EOF
else
cat <<EOF

========================================================================================================
 Done. Add these 3 lines to admin-web/.env.production.local on your PC, then deploy the panel as usual:

LIVE_SIGNALING_URL=wss://$PUBLIC_HOST/signal
LIVE_SIGNALING_SECRET=$LIVE_SIGNALING_SECRET
LIVE_TURN_SECRET=$LIVE_TURN_SECRET

 (Back to Amazon KVS at any time: add LIVE_PROVIDER=kvs and deploy.)
 Keep these secrets private. They are also in $HERE/.env (readable by root only).
 To host the panel here too later: run this again with the panel domain as the second argument.
========================================================================================================
EOF
fi
