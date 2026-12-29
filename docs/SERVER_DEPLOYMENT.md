# Samarveer Monitoring: server deployment and operations guide

This guide covers how to install, update and run Samarveer Monitoring:
- the **server** (panel, live view and screenshot storage) on the Hostinger VPS, for production and for a separate DEV copy
- the **agent** on employees' Windows PCs

> **Keep private:** `install-agent.cmd` (it contains the enrollment key), `admin-web\.env.production.local`, `admin-web\.env.local`, and the `.env` / `panel.env` files on the VPS. Never paste them in chats or tickets.

---

## 1. Overview

```
 Employee PCs (agent)                      Hostinger VPS  srv2302222.hstgr.cloud (201.58.243.56)
 ┌──────────────────┐   HTTPS              ┌─────────────────────────────────────────────────────┐
 │ Samarveer        │ ───────────────────► │ Traefik (80/443, certificates)                       │
 │ Monitoring Agent │                      │  ├─ :8081  PRODUCTION  panel + live view (/signal)   │
 │ (Windows service │   live video (TURN)  │  ├─ :8082  DEV         panel + live view (/signal)   │
 │  + helper)       │ ◄──────────────────► │  └─ :8083  DEV         screenshot storage (S3)       │
 └──────────────────┘                      │ coturn  prod 3478/5349 · dev 3480/5352               │
                                           └─────────────────────────────────────────────────────┘
 Admins (browser) ── https://srv2302222.hstgr.cloud:8081  (production)  /  :8082  (dev)
```

| | Production | DEV |
|---|---|---|
| Panel | `https://srv2302222.hstgr.cloud:8081` | `https://srv2302222.hstgr.cloud:8082` |
| Database | `admin-web\.env.production.local` | `admin-web\.env.local` |
| Admin logins checked by | Samarveer **production** backend (`sapbackend-app.greenmeadow…`) | Samarveer **dev** backend (`sapbackend-dev-app…`) |
| Agent events | Amazon SQS | written straight to the dev database |
| Screenshots | Amazon S3 | SeaweedFS on the VPS (`:8083`) |
| Live-view TURN | 3478 / 5349, relay UDP 49152–65535 | 3480 / 5352, relay UDP 40000–44999 |
| VPS folder | `/opt/samarveer/live-vps` | `/opt/samarveer/dev-live-vps` |
| Agent package | `dist\agent-setup-<version>\` | `dev_dist\` |

Admins sign in with their **Samarveer HRMS** username and password. Only HRMS **superadmin** and **admin** roles can open the panel. Usernames are **case-sensitive**.

---

## 2. What you need

**On your Windows PC** (the build PC, folder `D:\Ritesh Workspace\Windows Monitoring Sys\Monitoring`):
- Node.js 22, the .NET 10 SDK (WiX comes with the build as a .NET SDK package), and `signtool` from the Windows SDK ("Signing Tools for Desktop Apps")
- The code-signing certificate in your certificate store. The current one is a test certificate, thumbprint `0BFBC15108C07EA16EF3B8AA7D9CC7213485037D`.
- `scp` / `ssh` (built into Windows 10/11)
- For local development only: Docker Desktop

**On the VPS:** Ubuntu 24.04 with Hostinger's Docker template, so Traefik is in `/docker/traefik`, plus root SSH access.

**Firewall:**
- **VPS ufw:** the setup scripts open these ports themselves.
- **Hostinger's hPanel firewall:** if you turn it on, allow:

| Port | Protocol | For |
|---|---|---|
| 22 | TCP | SSH |
| 80, 443 | TCP | Traefik, HTTPS certificates |
| 8081 | TCP | production panel + live view |
| 3478, 5349 | TCP + UDP | production TURN |
| 49152–65535 | UDP | production TURN relay |
| 8082, 8083 | TCP | DEV panel, DEV screenshots |
| 3480, 5352 | TCP + UDP | DEV TURN |
| 40000–44999 | UDP | DEV TURN relay |

---

## 3. Server: production

### 3.1 Database migrations (before every panel update that adds them)
On your PC, from `admin-web`:
```powershell
npm run migrate:check:prod     # preview, changes nothing
npm run migrate:prod           # apply (reads admin-web\.env.production.local)
```

### 3.2 First installation / update
1. **Build the bundle on your PC** (`Monitoring` folder). It holds the code only: no `node_modules`, builds or secrets.
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\live-vps\pack.ps1
   scp dist\samarveer-vps.tar.gz root@201.58.243.56:/opt/
   ssh root@201.58.243.56 "mkdir -p /opt/samarveer && tar -xzf /opt/samarveer-vps.tar.gz -C /opt/samarveer"
   ```
2. **Copy the production settings.** Needed the first time, and whenever `.env.production.local` changes:
   ```powershell
   scp admin-web\.env.production.local root@201.58.243.56:/opt/samarveer/live-vps/panel.env
   ```
   Check that `SAMARVEER_API_URL` in it is the **production** backend:
   `https://sapbackend-app.greenmeadow-2c5f7966.centralindia.azurecontainerapps.io`.
3. **Run the setup on the VPS:**
   ```bash
   cd /opt/samarveer/live-vps
   bash setup.sh srv2302222.hstgr.cloud --panel --edge=traefik --panel-port=8081
   ```
   It does the following:
   - adds the `monitoring` (:8081) entry point to Traefik
   - builds and starts the panel, signaling server, certificate copier and coturn
   - waits for the health checks

   You can run it again safely: it keeps its secrets. Use the same command for every update.
4. **Check:** `https://srv2302222.hstgr.cloud:8081` shows the login page, and `…:8081/live-health` shows `ok`.

### 3.3 Changing a setting (for example the database)
Edit `/opt/samarveer/live-vps/panel.env` on the VPS, and also `admin-web\.env.production.local` on your PC so the two stay the same. Then:
```bash
cd /opt/samarveer/live-vps && docker compose up -d --force-recreate panel
```

---

## 4. Server: DEV (separate test copy)

The DEV copy is completely separate from production: its own database, logins, screenshot storage, live-view server and secrets.

1. **On your PC:** build and copy the bundle as in 3.2 step 1, then copy the dev settings:
   ```powershell
   scp admin-web\.env.local root@201.58.243.56:/opt/samarveer/dev-live-vps/panel.env
   ```
   The setup replaces whatever in `.env.local` only works on your PC: LocalStack, `localhost` addresses, LAN live view.
2. **On the VPS:**
   ```bash
   cd /opt/samarveer/dev-live-vps && bash setup-dev.sh srv2302222.hstgr.cloud
   ```
   At the end it prints the DEV **SERVER** address and **enrollment key** for dev agents.
3. **Check:** `https://srv2302222.hstgr.cloud:8082` shows the login page; log in with a **dev** backend account.
4. **Migrations for the dev database:** `npm run migrate` from `admin-web` (reads `.env.local`).

Dev **Settings** (screenshot interval, idle threshold and so on) are saved in the dev database and don't affect production.

---

## 5. Agent: building the installer

From the `Monitoring` folder:
```powershell
# Production package -> dist\SamarveerMonitoringAgent-<version>.msi
powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint 0BFBC15108C07EA16EF3B8AA7D9CC7213485037D

# DEV package -> dev_dist\ (leaves dist alone)
powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint 0BFBC15108C07EA16EF3B8AA7D9CC7213485037D -DistDir dev_dist
```
- **Version:** set it in `agent\Directory.Build.props` (`<Version>`). Raise it for every release, because only a **newer** version replaces the installed agent cleanly.
- **Production package to hand out:** create a folder `dist\agent-setup-<version>\` with **only** the new MSI and `deploy\install-agent.cmd` (and zip it). The script installs the MSI it finds next to it.
- **Server address and key:**
  - `deploy\install-agent.cmd` (production) has `SERVER=https://srv2302222.hstgr.cloud:8081` and the production enrollment key.
  - `dev_dist\install-agent.cmd` (DEV) has `SERVER=https://srv2302222.hstgr.cloud:8082` and the DEV key printed by `setup-dev.sh`.

---

## 6. Agent: installing on a PC

Windows 10 or 11 (64-bit), with administrator rights on the PC.

1. Copy the package folder (the MSI **and** `install-agent.cmd`) onto the PC.
2. Double-click **`install-agent.cmd`** and accept the administrator prompt.
   - **Always use `install-agent.cmd`, never the MSI on its own.** The script passes the server address and the enrollment key. An MSI run by itself keeps the old server address.
   - **New PC:** it installs, registers, and appears in the panel under **Devices** as *not assigned*.
   - **PC that already has the agent:** it upgrades and, if `SERVER` changed, moves the PC to that server. The device, its employee and its history stay the same.
3. In the panel: **Devices → the PC → Assign employee.** Until a PC is assigned it reports status only, with no screenshots and no live view.
4. Check: the PC shows **Online** with the new agent version, and screenshots and live view work.

The employee must be informed about monitoring under the company policy. The agent currently shows **no** on-screen notice during live view; the on-screen banner code exists but is switched off in the helper.

**Moving a PC between production and DEV:** run the other environment's `install-agent.cmd` on it.

**Controlled upgrade with a log** (when something goes wrong; Administrator PowerShell):
```powershell
Stop-Service SamarveerMonitoringAgent
Start-Process msiexec -Wait -ArgumentList '/i "<path>\SamarveerMonitoringAgent-<version>.msi" /qn /norestart /l*v C:\Windows\Temp\smon-install.log SERVER=https://srv2302222.hstgr.cloud:8081'
Get-Service SamarveerMonitoringAgent
```

---

## 7. Agent: uninstalling

The agent is not listed in Settings → Apps. Uninstalling needs a one-time code:
1. **Panel → Devices → the PC → "…" → Uninstall code.** It's valid for 60 minutes and works once.
2. On the PC, run **`deploy\uninstall-agent.cmd`** as administrator and enter the code.

To stop monitoring a PC without touching it, use **Disable monitoring**, or **Archive device** (archive only after uninstalling). Both PCs can be brought back under **Devices → Archived & disabled → Restore**.

---

## 8. Local development (on your PC)

```powershell
powershell -ExecutionPolicy Bypass -File dev\start-local.ps1     # panel http://localhost:3100 (next dev, .env.local), LocalStack, live-view containers
powershell -ExecutionPolicy Bypass -File dev\run-agent.ps1       # an agent in a console window against the local panel
powershell -ExecutionPolicy Bypass -File dev\stop-local.ps1 -Docker
```
- **Never run `npm start` with `.env.production.local` on your PC.** It would use the **production** database and its background worker.
- **Server tests:**
  ```powershell
  cd server-core
  cmd /c "set TEST_DATABASE_URL=postgresql://samarveer@127.0.0.1:5433/monitoring_test&& node --test --test-concurrency=1 test/*.test.js"
  ```

---

## 9. Troubleshooting

| Problem | Cause / fix |
|---|---|
| **"Invalid username or password (the username is case-sensitive)"** | The username must match **exactly**, including capitals. Check the same login works in the HRMS portal **of the same environment**: production panel ↔ production backend, DEV panel ↔ dev backend. On the VPS, `docker compose logs panel \| grep "\[login\]"` shows Samarveer's reason. |
| **"This Samarveer login is inactive"** | The login or its employee is switched off in Samarveer HRMS. |
| **Live view stays on "Connecting to the PC…"** | The PC must report to the **same** panel you are viewing from. Check Event Viewer → Application → *Samarveer Monitoring Setup*: `Server:` must be that panel's address. If it isn't, run that environment's `install-agent.cmd` on the PC. Also check the TURN ports are open in Hostinger's firewall. |
| **PC still on the old server after reinstalling** | The MSI was run without `install-agent.cmd`, or the same version was reinstalled. Use `install-agent.cmd` with a **newer** version, or the controlled upgrade in section 6. |
| **Card shows "On break" / "Idle" while someone is working** | "Idle" means no keyboard/mouse input for the *Idle after* time (Settings). Meetings (mic/camera) and videos count as active. A missed sign-in or unlock is corrected automatically from the next activity. If it persists, collect that PC's Event Viewer entries (source *Samarveer.Monitoring.Agent*) and `%TEMP%\Samarveer.Monitoring.Helper.log`. |
| **Few screenshots** | The interval is the panel's **Settings → Screenshot every**, which overrides the env file. Nothing is captured while the PC is locked. |
| **"Update the agent for live cards"** on a Devices card | The PC's agent is older than 0.5.4: install the current package. |
| **Panel errors "timeout exceeded when trying to connect"** | The panel can't reach the database quickly: the VPS is in Germany and the DB in Mumbai. Check the DB is up. A VPS in India avoids the distance. |
| **Setup: "port 80/443 in use"** | Another web server owns the ports. With Hostinger's Traefik, use the `--edge=traefik` command in 3.2. |
| **Activity times look a few minutes off** | The PC's clock is wrong: turn on **Settings → Time & language → Set time automatically**. |

**Useful commands on the VPS:**
```bash
cd /opt/samarveer/live-vps          # or /opt/samarveer/dev-live-vps
docker compose ps                   # all containers running / healthy
docker compose logs --tail 50 panel
docker compose logs --since 5m signaling   # "<device> master connected" = the PC joined a live view
docker compose logs --tail 5 certs  # "certificate for … written"
```
