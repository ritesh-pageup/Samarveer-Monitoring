# Samarveer Monitoring on a VPS: self-hosted live view, and optionally the panel

This folder sets up one small VPS (for example Hostinger KVM 1). There are two ways to use it:

- **Live view only**: replaces Amazon KVS. The panel stays on Azure.
- **Live view + panel**: also hosts the panel (web UI, agent API and background worker) on its own domain, so you can leave Azure.

| Container | Role | Ports |
|---|---|---|
| `caddy` | HTTPS with automatic Let's Encrypt certificates, in front of the signaling server and the panel | 80, 443 (TCP) |
| `signaling` | `../live-server`, the live-view signaling server; it speaks the same message format as KVS | internal |
| `coturn` | STUN/TURN relay for live video | 3478 UDP+TCP, 5349 TCP (TLS), 49152–65535 UDP |
| `panel` *(only with a panel domain)* | `../admin-web`: the Next.js panel, agent API and worker | internal |

Agents need no change for live view. The panel gives them and the viewer page the new address.

## 0. Optional: test the stack on your PC first

`local-test/` runs the same containers in Docker Desktop. Caddy uses local certificates for `live.localhost` and `panel.localhost`, and coturn uses mapped ports. From WSL or Git Bash:

```bash
cd deploy/live-vps/local-test
bash run.sh up          # live view stack: prints "health (https via Caddy): ok"
bash run.sh up panel    # + the panel built from the pack.ps1 bundle, on https://panel.localhost:8443 (dev settings)
bash run.sh down        # stop and remove everything
```

## 1. Before you start

1. **Buy the VPS.** Ubuntu 24.04 (or 22.04). Size:
   - **Live view only:** 1 vCPU and 1 GB RAM.
   - **With the panel:** 4 GB RAM. The setup also adds 2 GB swap for the panel's build.

   A live stream is about 1 Mbps (1.5 Mbps in high quality) and a Devices-page card about 0.15 Mbps, so 4 TB of monthly transfer is plenty.
2. **Choose the domain(s)** and add an **A record** for each one, pointing at the VPS's public IP:
   - **Live view:** for example `live.samarveer.com`.
   - **The panel** (if you host it here): for example `monitor.samarveer.com`.

   Wait until `nslookup` shows the VPS IP for each.
3. **Check the Hostinger panel firewall.** If you use it (VPS → Security → Firewall), allow 22/tcp, 80/tcp, 443/tcp, 3478 tcp+udp, 5349 tcp+udp and 49152–65535/udp. The setup script opens the same ports in the VPS's own firewall (ufw).

## 2. Copy the files to the VPS

From PowerShell on your PC, in the `Monitoring` folder. Replace `203.0.113.10` with the VPS IP.

```powershell
powershell -ExecutionPolicy Bypass -File deploy\live-vps\pack.ps1      # -> dist\samarveer-vps.tar.gz (no secrets)
scp dist\samarveer-vps.tar.gz root@203.0.113.10:/opt/
ssh root@203.0.113.10 "mkdir -p /opt/samarveer && tar -xzf /opt/samarveer-vps.tar.gz -C /opt/samarveer"

# Only when hosting the panel: its settings (secrets: database, AWS keys, session secret, enrollment key, ...)
scp admin-web\.env.production.local root@203.0.113.10:/opt/samarveer/live-vps/panel.env
```

The bundle holds `live-vps`, `live-server`, `admin-web`, `server-core` and `.dockerignore`. It has no `node_modules`, builds or env files. Your secrets go only through the second `scp`, into `panel.env`, which `setup.sh` makes readable by root only.

## 3. Run the setup on the VPS

```bash
ssh root@203.0.113.10
cd /opt/samarveer/live-vps
bash setup.sh live.samarveer.com                          # live view only
bash setup.sh live.samarveer.com monitor.samarveer.com    # live view + the panel
bash setup.sh srv2302222.hstgr.cloud --panel              # no own domain: both on the VPS's hostname
bash setup.sh srv2302222.hstgr.cloud --panel --panel-port=8081   # + the panel on https://...:8081 too
```

**No domain of your own?** Use the hostname your VPS already has, for example Hostinger's `srv2302222.hstgr.cloud` (hPanel → VPS → Overview → IP address, "Reverse DNS"). It already points at the VPS. With `--panel`, the panel is at `https://srv2302222.hstgr.cloud/` and live view at `/signal` on the same name. Agents then use `SERVER=https://srv2302222.hstgr.cloud`. If you get your own domain later, run the setup again with it, then move the agents with `install-agent.cmd`.

The script does the following:
1. Installs Docker and opens the firewall ports.
2. Generates the two live-view secrets and writes `turnserver.conf` and the `Caddyfile`.
3. Starts HTTPS and the signaling server, waits for the certificate, then starts coturn.
4. Adds a weekly coturn restart, so coturn picks up renewed certificates.
5. **With a panel domain:** builds the panel image (about 5–10 minutes on a small VPS), starts it and waits for `https://<panel-domain>/api/health`.

The panel on the VPS always uses this VPS's live view: its live-view settings come from the setup, not from `panel.env`.

You can run it again safely. It keeps the live-view secrets from the first run, and you can add the panel later by running it again with the second domain.

### Sharing the VPS with other Docker projects (Traefik)

Hostinger's Docker template runs **Traefik** (`/docker/traefik`) on ports 80/443 for its one-click apps. To keep it as the one front door for all your projects, use `--edge=traefik`:

```bash
bash setup.sh srv2302222.hstgr.cloud --panel --edge=traefik --panel-port=8081
```

- **Ports:** Traefik keeps 80/443 and gets the certificates. This project is only on `https://srv2302222.hstgr.cloud:8081`, with the panel at `/` and live view at `/signal`. 443 stays free for your other projects.
- **Traefik's config:** the setup adds one line to `/docker/traefik/docker-compose.yml` (a new entry point, `monitoring`, on :8081), keeping a backup, and restarts Traefik.
- **Certificates for TURN:** a small `certs` container copies Traefik's certificate to files for coturn's TURN-over-TLS port.
- **Agents** then use `SERVER=https://srv2302222.hstgr.cloud:8081`.
- **Back to our own Caddy:** run the setup again without `--edge=traefik`, after stopping Traefik (`cd /docker/traefik && docker compose down`).

## 4a. Live view only: switch the Azure panel over

1. Add the three lines that `setup.sh` printed to `admin-web\.env.production.local` on your PC:
   ```
   LIVE_SIGNALING_URL=wss://live.samarveer.com/signal
   LIVE_SIGNALING_SECRET=...
   LIVE_TURN_SECRET=...
   ```
2. Deploy the panel as usual:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\azure-appservice.ps1 -ResourceGroup samarveer-auto-parts -AppName samarveer-monitoring -Registry sapbackend -RegistryAuth Token
   ```
3. Open live view on a PC. The badge should say **Direct connection** or **via TURN relay**.

To go back to KVS, add `LIVE_PROVIDER=kvs` and deploy again.

## 4b. Live view + panel: move off Azure

Both panels use the same database. Their background worker shares one lock, so the Azure app and the VPS panel can run side by side while you move.

1. **Check the VPS panel:** sign in at `https://monitor.samarveer.com` and look at the Dashboard, Devices and a live view.
2. **Point the agents at it, one PC at a time or all at once.** Each agent reports to the server address it was installed with. In `deploy\install-agent.cmd`, change the line `set "SERVER=https://samarveer-monitoring.azurewebsites.net"` to the new address (`https://monitor.samarveer.com`). Then run it, with the same MSI, on each PC as administrator. It's the same PC, so its employee, history and settings stay; only the address changes. Agents that haven't moved yet keep reporting to Azure, into the same database.
3. **When no PC reports to Azure any more** (Devices shows the new agent heartbeats), stop or delete the Azure app.

**Use your own domain for the panel**, not an `azurewebsites.net` or VPS address. Then a future move is just a DNS change, and agents never need reinstalling.

**Updating the panel later:** run `pack.ps1` again, copy and unpack the bundle as in step 2 (keep `live-vps/.env` and `panel.env`), then on the VPS:

```bash
cd /opt/samarveer/live-vps
docker compose build panel && docker compose up -d panel
```

Database migrations stay the same as now: `npm run migrate:prod` from your PC (it reads `admin-web\.env.production.local`).

## Checking and troubleshooting (on the VPS)

```bash
cd /opt/samarveer/live-vps
docker compose ps                          # all running / healthy
curl https://live.samarveer.com/health     # -> ok
curl https://monitor.samarveer.com/api/health
docker compose logs -f panel               # configuration errors are listed at start-up
docker compose logs -f signaling           # "<device> master connected" / "viewer ... connected" during a live view
docker compose logs -f coturn              # TURN allocations
```

- **No certificate:** the DNS A record doesn't point at the VPS yet, or port 80 or 443 is blocked. Run `docker compose logs caddy` to see why.
- **The panel doesn't start:** run `docker compose logs panel`. It names any missing or invalid setting in `panel.env`. Fix it, then `docker compose up -d panel`.
- **Live view stays on "Connecting to the PC…":** open ports 3478 and 49152–65535/udp in the Hostinger firewall too.
- **"Live view is not configured: ..." in the Azure panel:** one of the three settings is missing or too short.

## Security

- **Live-view addresses:** the panel signs every connect address with `LIVE_SIGNALING_SECRET`. An address only works for one PC (and one viewer session), and must be used within 5 minutes.
- **TURN credentials:** each session gets its own, signed with `LIVE_TURN_SECRET` and valid for 12 hours. coturn never relays into private networks.
- **Where the secrets live:** `live-vps/.env` and `panel.env`, both readable by root only. The bundle never contains them.
- **Panel cookies and logins:** the panel only runs behind HTTPS (Caddy), and its session cookie is HTTPS-only.
- **No video is stored or logged on the VPS.** It only forwards the encrypted WebRTC traffic.

## After switching: Amazon KVS

Once live view works through the VPS, the old per-PC KVS signaling channels are no longer used. KVS charges only for channels that are active in a month, so they stop costing money. You can also delete them in the AWS console (Kinesis Video Streams → Signaling channels, region ap-south-1).
