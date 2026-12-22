# Self-hosted live view (replaces Amazon KVS)

Live view needs two services:

- **Signaling**: introduces the admin's browser and the employee's PC to each other.
- **TURN**: relays the video when the two can't connect directly. This is the usual case across offices and home networks.

This folder runs both on one small VPS, for example Hostinger KVM 1. It uses three containers:

| Container | Role | Ports |
|---|---|---|
| `caddy` | HTTPS with an automatic Let's Encrypt certificate, in front of the signaling server | 80, 443 (TCP) |
| `signaling` | `../live-server`, which speaks the same message format as KVS | internal |
| `coturn` | STUN/TURN relay | 3478 UDP+TCP, 5349 TCP (TLS), 49152–65535 UDP |

You don't need a new agent and don't need to reinstall anything on the PCs. The agent and the panel's viewer page already work this way. The panel just gives them a different address.

## 0. Optional: test the stack on your PC first

`local-test/` runs the same three containers in Docker Desktop. Caddy uses a local certificate for `live.localhost`, and coturn uses mapped ports. From WSL or Git Bash:

```bash
cd deploy/live-vps/local-test
bash run.sh up      # prints "health (https via Caddy): ok" and the 3 containers running
bash run.sh down    # stop and remove everything
```

## 1. Before you start

1. **Buy the VPS.** Ubuntu 24.04 (or 22.04), at least 1 vCPU and 1 GB RAM. A stream is about 1 Mbps (1.5 Mbps in high quality), so the 4 TB monthly transfer is plenty.
2. **Choose a subdomain for live view**, for example `live.samarveer.com`. At your DNS provider, add an **A record** that points `live` to the VPS's public IP. Wait until `nslookup live.samarveer.com` shows that IP.
3. **Check the Hostinger panel firewall.** If you use it (VPS → Security → Firewall), allow these ports: 22/tcp, 80/tcp, 443/tcp, 3478 tcp+udp, 5349 tcp+udp and 49152–65535/udp. The setup script opens the same ports in the VPS's own firewall (ufw).

## 2. Copy the files to the VPS

From PowerShell on your PC, in the `Monitoring` folder. Replace `203.0.113.10` with the VPS IP.

```powershell
ssh root@203.0.113.10 "mkdir -p /opt/samarveer-live"
scp -r live-server deploy\live-vps root@203.0.113.10:/opt/samarveer-live/
```

The VPS should end up with `/opt/samarveer-live/live-server` and `/opt/samarveer-live/live-vps` side by side. Don't copy `live-server/node_modules`. If it got copied, it does no harm, because Docker installs its own.

## 3. Run the setup on the VPS

```bash
ssh root@203.0.113.10
cd /opt/samarveer-live/live-vps
bash setup.sh live.samarveer.com
```

The script does the following:
1. Installs Docker and opens the firewall ports.
2. Generates two secrets.
3. Writes `turnserver.conf`.
4. Starts HTTPS and the signaling server, and waits for the certificate.
5. Starts coturn.
6. Adds a weekly coturn restart, so coturn picks up renewed certificates.

At the end it prints three lines:

```
LIVE_SIGNALING_URL=wss://live.samarveer.com/signal
LIVE_SIGNALING_SECRET=...
LIVE_TURN_SECRET=...
```

You can run it again safely. It keeps the secrets from the first run, so the panel's settings stay valid.

## 4. Switch the panel over

1. Add the three lines to `admin-web\.env.production.local` on your PC.
2. Deploy the panel as usual:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\azure-appservice.ps1 -ResourceGroup samarveer-auto-parts -AppName samarveer-monitoring -Registry sapbackend -RegistryAuth Token
   ```
3. Open live view on a PC. The badge should say **Direct connection** or **via TURN relay**.

To go back to KVS at any time, add `LIVE_PROVIDER=kvs` and deploy again.

## Checking and troubleshooting (on the VPS)

```bash
cd /opt/samarveer-live/live-vps
docker compose ps                    # all three "running" / healthy
curl https://live.samarveer.com/health   # -> ok
docker compose logs -f signaling     # "<device> master connected" / "viewer ... connected" during a live view
docker compose logs -f coturn        # TURN allocations
```

- **No certificate:** the DNS A record doesn't point at the VPS yet, or port 80 or 443 is blocked. Run `docker compose logs caddy` to see why.
- **The live view stays on "Connecting to the PC…":** check that ports 3478 and 49152–65535/udp are open in the Hostinger firewall too.
- **"Live view is not configured: ..." in the panel:** one of the three settings is missing or too short. The panel's start-up log names it.

## Security

- **Signaling secret:** the panel signs every connect address with `LIVE_SIGNALING_SECRET`. An address only works for one PC (and one viewer session), and must be used within 5 minutes. Nobody can join a live view without one.
- **TURN secret:** the panel gives each session TURN credentials signed with `LIVE_TURN_SECRET`, valid for 12 hours. coturn never relays into private networks.
- **Where the secrets live:** only in `/opt/samarveer-live/live-vps/.env` (readable by root only) and in the panel's settings. If you ever change them, run `setup.sh` again and update the panel.
- **No video is stored or logged on the VPS.** It only forwards the encrypted WebRTC traffic (DTLS-SRTP), and the signaling server logs only who connected.

## After switching: Amazon KVS

Once live view works through the VPS, the old per-PC KVS signaling channels are no longer used. KVS charges only for channels that are active in a month, so they stop costing money. You can also delete them in the AWS console (Kinesis Video Streams → Signaling channels, region ap-south-1).
