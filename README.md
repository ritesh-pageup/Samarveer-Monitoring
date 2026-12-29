# Windows Desktop Monitoring — Phases 1–7

> **Installing the agent on a PC?** See [docs/INSTALLATION_GUIDE.md](docs/INSTALLATION_GUIDE.md).
> **Deploying the server (VPS, production + DEV)?** See [docs/SERVER_DEPLOYMENT.md](docs/SERVER_DEPLOYMENT.md).

- **Phase 1 (foundation):** the agent installs and auto-starts, registers the device, sends events and
  heartbeats; the server stores events in Postgres and raises an alert when an agent disconnects.
- **Phase 2 (screenshots):** a helper in the user's session captures the screen every 2 min; the service
  uploads it to a private S3 bucket through a pre-signed URL; the panel has a gallery with employee/device/time
  filters and a full-screen viewer; screenshots are deleted 24 h after capture.
- **Phase 3 (time tracking):** idle detection (no input for 2 min) plus sessions, lock/unlock, logon/logoff,
  sleep/resume and startup/shutdown become state intervals and per-day totals per employee (IST days);
  the panel's **Activity** page shows them with a 24-hour timeline per PC.
- **Phase 4 (admin panel):** sign-in with Samarveer logins, a **Dashboard** (live status cards, today's
  hours and productivity, breakdown by department = designation, live status list), **Devices**
  (re-assign a PC to another employee, disable/enable, acknowledge alerts), and an **Audit** log.
- **Phase 5 (reports):** working hours, productivity and daily activity for a day, week, month or custom
  range, filtered by employee, department and active/inactive employees; export to Excel or PDF, or print.
- **Phase 6 (live view):** an admin watches a PC's screen live over Amazon Kinesis Video Streams WebRTC,
  direct (peer-to-peer) when possible and through AWS TURN otherwise. One session at a time, a daily cap
  (500 min), an on-screen notice for the employee, and the history of every session.

**Change from the plan:** the employee is mapped at install time. `Agent.Setup` lists employees from the
existing Samarveer backend (`GET /api/public/employees`), the installer picks one, and the device is
registered already mapped. Admins can still re-map later (Phase 4).

**One database.** There is no separate monitoring database: admin-web's migrations add a `monitoring`
schema to the existing Samarveer PostgreSQL, and its tables reference Samarveer's `public.employees` by
foreign key. admin-web and the consumer use the same `DATABASE_URL` as the Samarveer backend.

```
PC ── Agent.Setup ──GET /api/public/employees──► Samarveer backend (existing)
 │        └──POST /api/agent/register (X-Enrollment-Key)──┐
 │                                                         ▼
 └─ Agent.Service ──POST /api/agent/heartbeat (15 s)──► admin-web (Next.js) ──► PostgreSQL
        │ SQLite outbox                                   │                       (monitoring schema,
        └──POST /api/agent/events (bearer token)─────────┘──► SQS ──► consumer ──► same DB as Samarveer)
                                                                        └─ offline sweeper (10 s) → alerts
```

| Folder | What |
| --- | --- |
| `server-core/` | Shared Node logic: register, device auth, heartbeat, idempotent ingest, sweeper, queries; integration tests |
| `admin-web/` | Next.js: agent API routes, devices/alerts page, activity (time tracking) page, screenshot gallery; **`db/migrations/`** = the `monitoring` schema, applied to the Samarveer DB with `npm run migrate` |
| `consumer/` | SQS → Postgres worker + offline sweeper (`lambda.js` = SQS-trigger alternative) |
| `agent/` | .NET 10: `Agent.Service` (Windows service), `Agent.Helper` (user-session capture), `Agent.Setup` (installer CLI), `Agent.Shared` |
| `infra/sqs-setup.sh`, `infra/s3-setup.sh` | Queue + DLQ, private screenshot bucket, least-privilege IAM policies |

## Why the agent posts to the API instead of SQS

The plan says both "agent sends to SQS" and "the agent never holds AWS credentials". You can't have both:
writing to SQS needs AWS credentials on 60 PCs. So the agent posts to `/api/agent/events` with its own
revocable device token, and the API validates the events and puts them on SQS. Agent-side buffering is the
SQLite outbox; server-side buffering (DB maintenance, consumer down) is SQS. Heartbeats go straight to the
DB because liveness must be current.

## Screenshot flow (Phase 2)

```
Agent.Service (Session 0, SYSTEM)                         Agent.Helper (user session, as the user)
  timer every SCREENSHOT_INTERVAL_SECONDS ──named pipe──►   input desktop == "Default"? (not locked/UAC)
  ◄── JPEG (≤1280 px per monitor, q70) ────────────────     GDI capture of all monitors, scale, encode
  spool to C:\ProgramData\Samarveer\Monitoring\spool   (survives offline/restart; dropped after 23 h)
  POST /api/agent/screenshots/presign ──► admin-web: key = <deviceId>/<date>/<time>_<id>.jpg, 5-min PUT URL
  PUT jpeg ──────────────────────────────► S3 (private)
  outbox 'screenshot' event ─► /api/agent/events ─► SQS ─► consumer writes monitoring.screenshots
consumer every 5 min: rows + objects with captured_at older than 24 h are deleted
panel /screenshots: 15-min signed GET URLs; bucket is never public
```

- The **service** launches the helper into the active console session with `CreateProcessAsUser`. A watchdog
  restarts it within about 10 s if it exits or the user switches. The pipe is created by SYSTEM first, and
  the service accepts only the installed helper exe running in the active console session.
- **Settings** (`SCREENSHOT_*` in admin-web env) are returned with every heartbeat, so changes reach all PCs
  within about 15 s without reinstalling.
- **Clock skew:** the agent's clock stamps captures; presign accepts up to 15 min ahead (to tolerate skew)
  and refuses anything already past retention.

## Time tracking (Phase 3)

**Agent.** `IdleMonitor` asks the helper every 5 s for the time since the last keyboard/mouse input
(`GetLastInputInfo`, which only works in the user's session). With no input for `IDLE_THRESHOLD_SECONDS`
(admin-web env, default 120, minimum 30) it sends `idle`, back-dated to the last input, so a 10-minute
break counts as 10 idle minutes. The first new input sends `active`, stamped with that input's time.
Idle is never back-dated past the latest lock/unlock/sleep/resume, and it isn't checked while locked.

**Rules** (`server-core/src/timeline.js`, unit-tested):

| Event | State after |
| --- | --- |
| session_start | `active`, or `logged_out` if booted to the logon screen (initial state only) |
| lock / unlock, logon | `locked` / `active` |
| logoff | `logged_out` |
| idle / active | `idle` (only from active) / `active` (only from idle) |
| sleep / resume | `sleep` / back to `locked` or `logged_out` if it was, else `active` |
| session_end, or the next boot after a crash | session closed (a crashed session ends at its last event) |

Working = active + idle · Break = locked + logged out · Productivity = active ÷ working · Sleep is separate.

**Storage.** `monitoring.status_intervals` (per session) and `monitoring.daily_summary` (employee + device
+ IST day, clipped at midnight) are derived data. New events mark their session `dirty_at`, and the
consumer rebuilds those sessions every 15 s. Once a minute it also refreshes open sessions, so today's
totals keep growing. Late events (offline outbox) therefore correct past days on their own. **After
changing a rule**, re-derive everything with
`UPDATE monitoring.sessions SET dirty_at = NOW();`.

## Admin panel (Phase 4)

**Sign-in.** Admins use their **Samarveer username/password**. admin-web checks them with the Samarveer
backend's own `POST /api/auth/login` (portal `PANEL_PORTAL`, default `HRMS`), so Samarveer's rules apply
unchanged, and it admits only `PANEL_ROLES` (default `superadmin,admin`). It then sets its own signed,
httpOnly session cookie (`SESSION_SECRET`, `SESSION_HOURS`, default 12). Failed attempts are limited to 10
per IP and username per 15 minutes. Each sign-in also creates a refresh-token row in Samarveer, exactly like
a normal web login. Env: `SAMARVEER_API_URL`, `SESSION_SECRET` (>= 32 chars), optional `PANEL_PORTAL`,
`PANEL_ROLES`, `SESSION_HOURS`; `SESSION_COOKIE_SECURE=false` is only for plain-http localhost.

**Department = designation** (`employees.designation_id`): Samarveer employees have no department field.

**Live status** = each PC's latest state interval (within about 15 s of its events), or `offline` from heartbeats.
"Since" joins pieces of the same state that were split by a re-mapping. Elapsed times use the database clock.

**Re-assigning a PC** applies from that moment. Its time is split at the change, so earlier time stays
with the previous employee. **Disabling** a PC stops its token working, refuses re-registration and closes
its alerts. Every sign-in, failed sign-in and admin change is written to `monitoring.audit_log`
(migration `004`), shown on the **Audit** page.

## Reports (Phase 5)

`/reports` in the panel. Every report is built once as a table spec (`server-core/src/reports.js`), and
the page, Excel and PDF all render that same spec, so they always agree.

| Report | Rows | Columns |
| --- | --- | --- |
| Working hours | employee × day (+ per-employee subtotal over several days, + total) | first login, last logout, active, idle, break, locked, sleep, total working |
| Productivity | employee over the period (+ total, + summary notes) | days, working, productive (active), idle, break, avg working/day, productivity % |
| Daily activity | each session's part of each day (+ daily summary per employee) | login, logout, how it ended, active, idle, break, locked, sleep, working |

- **Period:** day, week (Mon–Sun), month or custom range (at most 93 days), as IST days. **Filters:**
  employee, department (designation, or "No designation"), and active / inactive / all Samarveer employees.
- **Excel** (exceljs) holds real numbers: durations are `[h]:mm`, times `hh:mm` IST, so totals and sorting
  work in Excel. **PDF** (pdfmake, built-in Helvetica) is A4 landscape with headers, page numbers and the
  generation time. Helvetica covers Latin text only; names in other scripts would need an embedded font.
  **Print** uses a print stylesheet without the nav and filters.
- Exports need a signed-in admin, and each one is audited (`report_export`: report, format, period, filters,
  row count). The on-screen preview shows up to 500 rows; exports contain all of them.
- pdfmake needs **Node >= 20.19**, so run the tests with Node 22.

## Live view (Phase 6)

> **Self-hosted option (replaces Amazon KVS):** `live-server/` (signaling) + coturn on a VPS, set up with
> `deploy/live-vps/setup.sh`; see [deploy/live-vps/README.md](deploy/live-vps/README.md). The panel uses it when
> `LIVE_SIGNALING_URL` is set, otherwise KVS as described below. Agents need no change.

```
admin browser ──POST /api/live/start──► admin-web (session "requested") ──AWS SDK──► KVS: channel, endpoints, ICE/TURN
   │ polls /api/live/:id/heartbeat until agentReady            │
   │                                       next agent heartbeat (≤ 15 s) ◄── response: startLive {presigned MASTER URL, ICE}
   │                                                                      service ──pipe──► helper connects to KVS as master
   │                                                                      service ── POST /api/agent/live/ready
   └──── WebRTC offer/answer/ICE via KVS signaling ─────── PC helper (SIPSorcery)
   ◄════════════════ VP8 video, direct or via KVS TURN ══════════╝
 session ends ──► next heartbeat (5 s during a session) ◄── response: stopLive ──► helper disconnects from KVS
```

- **Credentials:** no AWS credentials on PCs or in browsers. The server presigns short-lived SigV4 WebSocket
  URLs (valid about 5 min to connect) and fetches ICE servers. It signs with **AWS time**, measured from AWS's
  `Date` header, because clock skew over about 5 min gives 403s.
- **Channels:** one KVS signaling channel per device, `KVS_CHANNEL_PREFIX-<deviceId>`, created on first use
  (stored in `monitoring.devices.kvs_channel_arn`). Cost is about $0.03 per channel per month.
- **Commands via heartbeat only (plan changes C1 and C4):**
  - The agent heartbeats every 15 s. While its PC has an active live session, the server asks for every 5 s.
  - Each heartbeat reports the live session the agent is serving (`liveSessionId`).
  - The response carries `startLive` (session id + fresh presigned MASTER URL + ICE servers + encoder settings)
    when the PC should connect, and `stopLive` when the session has ended.
  - The agent connects to KVS **only during a session**. Once connected it calls `POST /api/agent/live/ready`,
    and the viewer waits for `agentReady` before sending its offer. Start therefore takes up to one
    heartbeat (≤ 15 s) plus about 3 s.
  - If the helper loses its connection (and no viewer is receiving), the agent stops reporting the session,
    and the next heartbeat's `startLive` reconnects it.
  - SQS is never used for commands.
- **PC side:** the helper (in the user's session) finishes ICE gathering, answers with every candidate in the
  SDP, and streams the screen as VP8 (libvpx), up to `LIVE_MAX_WIDTH` 1280 px wide.
- **Quality (plan change C2):** chosen in the viewer before starting, stored on the session
  (`live_sessions.quality`, migration `007`) and sent to the agent in `startLive`.
  - **Standard** (default): `LIVE_FPS` 10 at `LIVE_TARGET_KBPS` 900 (kept within 800–1000).
  - **High quality:** `LIVE_HQ_FPS` 15 at `LIVE_HQ_TARGET_KBPS` 1500.
  - Measured on busy content (continuously scrolling page / worst-case noise): standard ≈ 0.95–1.0 Mbps,
    HQ ≈ 1.58 Mbps.
  - Ordinary, mostly static screens use much less (about 0.3 Mbps in the live test).
  - **Keyframes (C3):** one every 10 s, plus one whenever the viewer asks (RTCP PLI/FIR), at most one per
    500 ms.
  - The video stops when the PC locks, a UAC prompt appears, or the user logs off.
  - While someone is watching, a red **"Your screen is being viewed live by an administrator"** notice
    stays on top of the employee's screen.
- **Rules:** one live session at a time across the organisation (enforced by the database). The daily cap is
  `LIVE_DAILY_CAP_MINUTES` (default 500), **shared by all admins** (the plan left this open), and counted only
  while video plays (viewer heartbeats every 10 s). At 0 the viewer is told to stop. Closing the tab ends the
  session.
  - The consumer closes sessions whose viewer vanished, or that never got video.
  - Every session is in **Live** (history) and in the audit log.
  - The cap is enforced by the server and obeyed by the panel; an admin who modified the page's JavaScript
    could keep watching past it.
- **Server IAM permissions** (in addition to SQS/S3):
  `{"Effect":"Allow","Action":["kinesisvideo:CreateSignalingChannel","kinesisvideo:DescribeSignalingChannel","kinesisvideo:GetSignalingChannelEndpoint","kinesisvideo:GetIceServerConfig","kinesisvideo:ConnectAsMaster","kinesisvideo:ConnectAsViewer","kinesisvideo:TagResource"],"Resource":"arn:aws:kinesisvideo:<region>:<account>:channel/<prefix>-*/*"}`
- **Library versions:** SIPSorcery **10.0.21** (≥ 10.0.14 fixes two remote-DoS advisories).
  - `Vp8Encoder.cs` drives libvpx directly through the `vpxmd` bindings shipped in SIPSorceryMedia.Encoders
    10.0.4, with VBR rate control, a `1/fps` timebase and real-time settings.
  - The package's own encoder ignores the bitrate (it resets the config after setting it, and gives every
    frame the same timestamp), and it was built against an older codec enum.
  - The helper runs a VP8 encode/decode self-test at start (`Samarveer.Monitoring.Helper.exe --self-test`) and
    disables live view, with a log line, if it ever fails.
  - SIPSorcery is BSD-3 with an added clause restricting use in Israel/Occupied Territories.
- **Diagnostics:** the helper logs to `%TEMP%\Samarveer.Monitoring.Helper.log`. Dev-only tools:
  `agent/tools/LiveViewerProbe` (headless viewer, `--relay`) and the helper's `--live-test <config>` mode.

## Installer, signing and hardening (Phase 7)

- **Release build:**
  `powershell -ExecutionPolicy Bypass -File agent\build-release.ps1 -CertThumbprint <thumb>` (or `-PfxPath`).
  - It publishes the three exes, signs them, builds the MSI from the signed exes, signs the MSI, and verifies
    each signature.
  - Output: `dist\SamarveerMonitoringAgent-<version>.msi`.
  - Signing uses `signtool`, SHA-256, with an RFC 3161 timestamp.
  - For testing, `dev\new-test-codesign-cert.ps1` creates a self-signed certificate (reported as "not trusted";
    production needs an OV/EV certificate or Azure Trusted Signing).
- **MSI (WiX v5.0.2, `installer/`):** only native Windows Installer features, so no WiX code ships in it.
  - **Silent install:**
    `msiexec /i SamarveerMonitoringAgent-<ver>.msi /qn SERVER=… ENROLLMENTKEY=…`. The PC registers *unassigned*; an admin
    assigns its employee in the panel (Devices). Until then: status and activity only, no screenshots or live view.
    (or `EMPLOYEEID`).
  - **Service:** installed by the MSI (LocalSystem, auto-start). Its DACL lets users only query it. Recovery
    actions (restart after 5 s / 10 s / 60 s, also on non-zero exit) are set by our `Setup.exe --configure-service`.
  - **Registration:** our signed `Setup.exe --register-only` runs as SYSTEM before the service starts. A
    failure rolls the install back. The enrollment key is hidden from MSI logs.
  - **Upgrade:** the same command with a newer MSI; the properties are optional because the saved config is reused.
  - **Uninstall:** `msiexec /x … /qn` removes the service, the files and `C:\ProgramData\Samarveer\Monitoring`.
  - **Intune:** deploy as a **Win32 app** (LOB apps allow only one argument). See `PILOT.md`.
- **On the PC:**
  - **Tray icon:** green while monitored, red during live view. *About monitoring* explains what is
    recorded; there is no exit option.
  - **Live view:** a red banner on top of the screen.
  - **Helper:** the service asks it to exit (removing its tray icon) before stopping it, and relaunches it
    within about 10 s if the user kills it.
- **Hand install:** `Setup.exe` (employee picker) applies the same service DACL and recovery actions.
- **Service test:** `dev\phase7-service-test.ps1` (elevated) installs the signed MSI and checks the service,
  ACLs, recovery, helper session, kill-restart and lock, then uninstalls. Results go to `.devrun\phase7\results.txt`.

## Test locally on Windows (no AWS needed except for live view)

Needs Docker Desktop running, Node 22, the .NET 10 SDK, and the Samarveer backend set up locally
(its `docker-compose.local.yml` database on port 5433, `node server.js` on port 8090).

```powershell
cd "D:\Ritesh Workspace\Windows Monitoring Sys\Monitoring"
powershell -ExecutionPolicy Bypass -File dev\start-local.ps1          # Samarveer DB + fake SQS/S3, migrations, panel on :3100
powershell -ExecutionPolicy Bypass -File dev\run-agent.ps1            # pick an employee, agent runs in this window
# open http://localhost:3100 and sign in with a Samarveer HRMS admin (local seed: hrms_admin / hrms@123)
powershell -ExecutionPolicy Bypass -File dev\stop-local.ps1 -Docker   # stop admin-web, consumer and LocalStack
```

- `start-local.ps1` uses the Samarveer database: it starts its Docker container, copies Samarveer's
  `DATABASE_URL` into `admin-web\.env.local` and `consumer\.env` (every run, so they never drift apart),
  and runs `npm run migrate` in admin-web, which only creates/changes the `monitoring` schema.
- `run-agent.ps1` runs the agent as a console app (no Administrator). To test the real service, use an
  Administrator PowerShell with the `Setup.exe` command that `start-local.ps1` prints, then `Setup.exe --uninstall`.
  Don't run both at once: they are the same device.

## Run locally (Linux/WSL)

```bash
docker compose -f docker-compose.dev.yml up -d            # LocalStack SQS/S3 :54566 (the DB is Samarveer's)
aws --endpoint-url http://localhost:54566 s3 mb s3://monitoring-shots-dev   # (AWS_ACCESS_KEY_ID=test etc.)
cd admin-web && cp .env.example .env.local   # DATABASE_URL = the Samarveer backend's DATABASE_URL
npm install && npm run migrate && npm run build && npm start   # http://localhost:3100
cd ../consumer && cp .env.example .env && npm install && npm start
# Tests use a scratch database on the same server (name must end in _test; created if missing):
cd ../server-core && TEST_DATABASE_URL=postgresql://samarveer@127.0.0.1:5433/monitoring_test TEST_S3_ENDPOINT=http://localhost:54566 npm test
```

Agent, without installing the service (no admin needed):

```powershell
dotnet build agent\Monitoring.Agent.sln
Samarveer.Monitoring.Setup.exe --server http://localhost:3100 --enrollment-key <key> --no-service --data-dir C:\temp\mon
Samarveer.Monitoring.Agent.exe --DataDir=C:\temp\mon            # Ctrl+C = clean stop
```

## Admin panel UI

The redesigned panel (Dashboard, Devices tiles + device detail tabs, Reports) follows `docs/UI_REDESIGN.md`
and the Stitch design in `../UI-example`. Styling: Tailwind CSS v4 with the design tokens in
`admin-web/app/globals.css`; icons: lucide-react.

## Deploy

### 1. Database (the Samarveer production PostgreSQL)

Put the production `DATABASE_URL` (plus `DB_SSL_MODE`) in `admin-web\.env.production.local`. It's gitignored
and excluded from Docker images. Then, in `admin-web`:

```powershell
npm run migrate:check:prod   # read-only: database, SSL on/off, public.employees found, every table/index that would be created
npm run migrate:prod         # applies the pending files (each file in its own transaction)
```

- Only the `monitoring` schema is created; nothing in `public` changes, apart from foreign keys that reference
  `public.employees(id)`. Creating those briefly locks `public.employees` against writes, so run it at a quiet
  time.
- Applied files are tracked in `monitoring.schema_migrations`. Samarveer's `pgmigrations` isn't touched.
- Needs PostgreSQL 13+ (`gen_random_uuid()`).
- The runner refuses a database without `public.employees`, and it never prints the connection string.

The admin-web image can run the same thing as a one-off task:
`docker run --rm --env-file … samarveer-monitoring-web node scripts/migrate.mjs --check` (or `--yes` to apply).

### 2. AWS (SQS + S3 + IAM, with SAM)

Run `sam deploy` in `infra\sam` (see `infra/sam/README.md`). It creates the events queue with its dead-letter
queue, the private screenshot bucket, and one least-privilege IAM user each for admin-web and the consumer,
including the KVS permission for live view. The servers run outside AWS, so create an access key per user and
put each one in that server's env only. The `infra\*-setup.ps1` scripts still work, without IAM.

### 3. admin-web and consumer (any container host: ECS/Fargate, App Runner, EC2 + Docker, …)

Build from the `Monitoring` folder, because both images need `server-core`:

```powershell
docker build -f admin-web/Dockerfile -t samarveer-monitoring-web .
docker build -f consumer/Dockerfile  -t samarveer-monitoring-consumer .
```

**Single deployment (default): admin-web also runs the background worker**
- One app, port 3100, env `admin-web/.env.production.example`.
- The worker starts from `instrumentation.js` when the server starts (`RUN_WORKER`, default on). It:
  - moves events from the queue into the database;
  - marks PCs offline;
  - rebuilds the time totals;
  - deletes screenshots at 24 h;
  - closes stale live views.
- A Postgres advisory lock keeps **exactly one** worker active across all instances. If that instance dies,
  another takes over within ~30 s. So scaling admin-web out is safe.
- **Keep at least one instance always running** (min replicas ≥ 1, no scale-to-zero). While no instance runs,
  nothing drains the queue (events wait in SQS for up to 4 days), and PCs aren't marked offline.
- The admin-web IAM user needs the consumer permissions too: SAM parameter `WorkerInAdminWeb=true` (the default).
- Health check: `GET /api/health` (200 = up, database reachable, schema migrated; 503 otherwise). The image has
  a Docker `HEALTHCHECK` on it.
- Must be served over **HTTPS** (load balancer / reverse proxy): the session cookie is https-only, and agents
  send their token in a header.

**Azure App Service (chosen host): `deploy\azure-appservice.ps1`**
- One Linux container on plan **B1** (1 core, 1.75 GB, ~US$13/month in Central India). That's the smallest plan
  with Always On; App Service can't be sized below it.
- The image is built in Azure (`az acr build`), so no local Docker is needed. The app pulls it with its managed
  identity (AcrPull), so no registry password is used.
- Sets Always On (so the worker never idles), HTTPS only, TLS 1.2, FTP off, the `/api/health` health check and
  `WEBSITES_PORT=3100`.
- App settings come from `admin-web\.env.production.local`, through a temp file that's deleted afterwards. Only
  names are printed.
- `-CustomDomain monitor.example.com` adds the domain with a free managed certificate. The first run prints the
  CNAME/TXT records to create.
- Run it again to deploy a new version: it builds a new image tag and restarts.
- **Registry pull:** `-RegistryAuth Identity` (default) gives the app's managed identity AcrPull, which needs an
  Owner once. `-RegistryAuth Token` uses a registry token that can only pull `samarveer-monitoring-web`, which a
  Contributor can set up. Production uses Token:
  `deploy\azure-appservice.ps1 -ResourceGroup samarveer-auto-parts -AppName samarveer-monitoring -Registry sapbackend -RegistryAuth Token`

**Optional: separate consumer** (`consumer/Dockerfile`, env `consumer/.env.production.example`)
- Runs the same worker in its own container, with no inbound port.
- Set `RUN_WORKER=false` on admin-web. If you leave it on, the lock still keeps one copy active.
- `lambda.js` is an SQS-triggered alternative for the queue part only.

**Both**
- Check the configuration at start-up. In production (`NODE_ENV=production`, set in the images) they refuse to
  start on errors: missing or example values, a short `SESSION_SECRET`/`ENROLLMENT_KEY`, no queue.
- Warn about risky settings: no DB TLS, a plain-http Samarveer URL, LocalStack endpoints, `KVS_AWS_PROFILE`.
- Variable names are logged, never their values.
- **Database TLS:** `DB_SSL_MODE=require` encrypts without checking the certificate, like the Samarveer backend.
  `verify-full` with `DB_SSL_CA` also checks it. For AWS RDS use the RDS `global-bundle.pem`.
- Keep NTP time sync on: the KVS URLs are signed with the server's clock.

**Without Docker:** run `npm ci && npm run build` in `admin-web`, then
`node .next/standalone/admin-web/server.js`. Copy `.next/static` to `.next/standalone/admin-web/.next/static`
first.

**Security headers (production):** CSP (self, plus `*.amazonaws.com` for screenshots and KVS signaling), HSTS,
`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, and a Permissions-Policy.
`/api/*` responses are `no-store`.

### 4. Samarveer backend

Deploy the `/api/public/employees` change (adds `employee_no` and `designation`).

### 5. Agent

The signed MSI: `agent\build-release.ps1 -CertThumbprint <thumb>`. See PILOT.md for Intune/GPO.

By hand: `agent\publish.ps1` → `dist\agent\`, then on each PC, as Administrator:

```powershell
Samarveer.Monitoring.Setup.exe --server https://monitor.example.com --enrollment-key <key>
# silent / mass deploy:
Samarveer.Monitoring.Setup.exe ... --yes          # then assign the PC in the panel (Devices)
Samarveer.Monitoring.Setup.exe --status | --uninstall
```

This installs `SamarveerMonitoringAgent` (LocalSystem, auto-start, restart on failure). Config and outbox are in
`C:\ProgramData\Samarveer\Monitoring` (SYSTEM/Administrators only). The token and enrollment key are DPAPI-protected.

## Behaviour notes

- **Offline alert:** no heartbeat for 45 s → offline + alert within ~55 s; resolved on the next heartbeat.
  A clean stop or shutdown sends `session_end` plus a `stopping` heartbeat, so turning PCs off at night raises no alerts.
- **Sessions:** one per service start (= boot). A missing clean-stop marker → next `session_start` says
  `previousSessionUnclean` and the server closes the old session as `unclean` at its last event.
- **Idempotency:** agent-generated `event_id` + `ON CONFLICT DO NOTHING`; the outbox deletes only after a 2xx.
- **`@monitoring/core` is linked, not copied** (`.npmrc` `install-links=false` in admin-web and consumer):
  a global `install-links=true` would otherwise freeze a stale copy of server-core.
- **Re-install on the same PC** re-uses the device (keyed by `MachineGuid`) and rotates its token. Sysprep cloned images, or clones share one device row.
