# Project plan: implementation status

Plan: *Windows Desktop Monitoring System – Project Plan (1).md* (Dec 2, 2026), plus the plan changes received
on Dec 5, 2026. Code: `Monitoring/` (agent, admin-web, consumer, server-core) and a few changes in
`samarveer-auto-parts-backend/`. Status as of Dec 5, 2026.

**Legend:** ✅ done and tested · 🟡 partly done / done differently / not tested live · ❌ not done

**Summary:** Phases 1–7 are built; the **pilot on 10–20 PCs** is the remaining Phase 7 step (runbook:
`PILOT.md`). All 4 plan changes from Dec 5 (C1–C4) are done. The real Windows service was tested on Dec 5,
installed from the signed MSI, including the lock/unlock test (passed).

---

## 1. Plan changes received Dec 5, 2026

| # | Change | What the code does today | Status |
|---|---|---|---|
| C1 | Heartbeat to Next.js every 15–30 s; its response carries `start_live`, `stop_live` and config updates. The agent connects to KVS **only during a live session**. | **Implemented.** Details below this table. | ✅ (see test note) |
| C2 | Live view defaults to **10 FPS at 0.8–1.0 Mbps**, with a **15 FPS high-quality option**. | **Implemented.** Details below this table. | ✅ |
| C3 | Keyframe about every **10 s**, plus keyframes **on viewer request**. | **Implemented.** A keyframe every 10 s, plus one on each RTCP PLI/FIR from the viewer (at most one per 500 ms). The SDP already advertises `nack pli` and `ccm fir`. Tested: Edge requested a keyframe when video started, and the publisher sent it. | ✅ |
| C4 | SQS for events and logs only, never for commands to agents. | Already true: events go agent → API → SQS → consumer. Config and live connection info go over HTTPS (heartbeat response, `GET /api/agent/live/master`). | ✅ |

**C1: what was built**
- **Heartbeat:** every 15 s, and every 5 s while the PC has an active live session (so a stop arrives quickly).
- **Agent report:** each heartbeat reports `liveSessionId` (the session the agent is serving).
- **Server response:**
  - `startLive` (session id + fresh presigned master URL + ICE servers + encoder settings) when a session is
    active and the agent isn't serving it;
  - `stopLive` when the agent reports a session that has ended;
  - plus all config updates, as before.
- **Connection:** the agent connects to KVS only after `startLive`, and disconnects on `stopLive`. The
  old always-connected `/api/agent/live/master` endpoint was removed.
- **Ready:** once connected, the agent calls `POST /api/agent/live/ready` (`live_sessions.agent_ready_at`,
  migration `006`). The viewer shows "Waiting for the PC to connect (up to about 15 s)…" until then, and
  gives up after 45 s.
- **Self-healing:** if the helper loses its KVS connection while no viewer is receiving, the agent stops
  reporting the session, and the next heartbeat sends `startLive` again with a fresh URL.
- **Start time:** up to one heartbeat (≤ 15 s) plus about 3 s, instead of about 3 s before.

**C1 test note**
- **Tested:**
  - the server logic (automated test);
  - the viewer's wait-for-ready flow and video with real Edge + KVS, direct (11.1 s to video) and TURN relay
    (11.3 s), with a script standing in for the agent's `ready` call after a 6 s delay.
- **Not run live:** the full agent path (service heartbeat → helper connects → `ready` → `stopLive` → disconnect).
  It builds and its parts are tested, but your dev agent was running and you chose to restart it yourself.
  To check: stop your agent, run `dev\run-agent.ps1 -SkipSetup` (it rebuilds), open **Live view**.
  `%TEMP%\Samarveer.Monitoring.Helper.log` should show "connecting to KVS" only after you press Start, and
  "ending (stopped by the service)" after Stop.

**Phase 7 (Dec 5): what was built and tested**
- **Installer:** WiX **v5.0.2** MSI (chosen over v6+ to avoid the OSMF fee). It uses only native Windows
  Installer features, so no WiX code runs on PCs. Our signed `Setup.exe` does the registration
  (`--register-only`) and the recovery settings (`--configure-service`).
- **Signing:** `agent\build-release.ps1` signs the exes and the MSI with `signtool`, SHA-256 and an RFC 3161
  timestamp. Tested with a self-signed test certificate; production needs an OV/EV certificate or Azure
  Trusted Signing.
- **Hardening:**
  - service DACL: users may only query, with no start/stop/config/delete;
  - `C:\ProgramData\Samarveer\Monitoring`: SYSTEM + Administrators only;
  - Program Files folder: users can read/execute only;
  - recovery actions, also on non-zero exit;
  - the enrollment key is hidden from MSI logs;
  - the device token is DPAPI-protected.
- **Tray indicator:** green while monitored, red during live view, *About monitoring*, no exit option. It
  is removed cleanly when the helper stops.
- **Elevated service test (`dev\phase7-service-test.ps1`, Dec 5) with the signed MSI:**
  - install, Automatic + Running as LocalSystem, recovery actions, DACL, folder ACLs, signed exes;
  - the helper started by the service in the user's session **as the user**;
  - standard-user stop/config/delete refused;
  - a live view through the installed service (C1 full path: `startLive` in the heartbeat → connect → 15 FPS
    HQ → `stopLive` → disconnect);
  - kill → restart in ~5 s; helper kill → relaunch;
  - clean silent uninstall;
  - **lock/unlock (second run):** the service recorded `lock` 11:49:23 and `unlock` 11:50:56, which time
    tracking derived as a 92 s *locked* interval.
  - Fixed after the run: uninstall now also removes the empty `C:\ProgramData\Samarveer` parent folder.
- **Pilot runbook:** `PILOT.md` (Intune Win32 app deployment, checks, acceptance sign-off sheet).

**C2: what was built**
- **Quality choice:** "Standard · 10 FPS" (default) or "High quality · 15 FPS", picked in the viewer before
  starting. It's stored on the session (`live_sessions.quality`, migration `007`), sent to the agent in
  `startLive`, and shown in the viewer bar and in Live history.
- **Settings:**
  - Standard: `LIVE_FPS`=10, `LIVE_TARGET_KBPS`=900 (clamped to 800–1000).
  - HQ: `LIVE_HQ_FPS`=15, `LIVE_HQ_TARGET_KBPS`=1500.
- **Encoder fix needed for this:** SIPSorcery's VP8 encoder ignored any bitrate setting (identical output at
  300, 900 and 3000 kbps). `Vp8Encoder.cs` now drives libvpx directly, with VBR at the target bitrate and a
  `1/fps` timebase.
- **Measured bitrate on busy content:**
  - standard ≈ 0.95–1.0 Mbps;
  - HQ ≈ 1.58 Mbps;
  - a 3000 kbps target gives about 3.1 Mbps, which shows the bitrate setting now takes effect.
- **Live test (real Edge + KVS):** standard received 10.0 FPS, HQ 15.2 FPS (about 0.32 Mbps each on a mostly
  static screen). The HQ session was recorded as `hq`.

**Production readiness (Dec 5): host-neutral, ready for AWS**
- **Docker images, built from `Monitoring/`:**
  - `admin-web/Dockerfile`: Next.js standalone, non-root, `HEALTHCHECK`, includes the migration runner;
  - `consumer/Dockerfile`: non-root, clean SIGTERM.
- **Health endpoint:** `GET /api/health` (no login): 200 when the database answers and the schema is migrated,
  503 otherwise.
- **Start-up configuration check** (`server-core/src/config.js`):
  - refuses to start a production server on errors: missing or example values, short secrets, no queue;
  - warns about risky settings: no DB TLS, plain-http Samarveer, LocalStack endpoints, `KVS_AWS_PROFILE`;
  - logs names only, never values.
- **Database TLS:** `DB_SSL_MODE` = `require` | `verify-full`, with `DB_SSL_CA`. This also fixes a trap: pg 8.x
  let `sslmode=require` in the URL override our SSL options.
- **Security headers:** CSP, HSTS, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, Permissions-Policy, and
  `no-store` on `/api/*`.
- **Production migrations:**
  - `npm run migrate:check:prod` gives a read-only preview of the database, SSL, `public.employees`, and every
    object that would be created;
  - `npm run migrate:prod` applies them;
  - both read `.env.production.local`.
- **Templates:** `admin-web/.env.production.example`, `consumer/.env.production.example`; README "Deploy" rewritten.
- **Tested locally in Docker against the dev DB and LocalStack:**
  - startup refused on bad config;
  - health 200; headers present; unauthenticated → `/login`;
  - all panel pages 200; Excel and PDF export (fixed: pdfkit fonts were missing from the standalone output);
  - migration preview/apply on a throwaway DB;
  - consumer polling and stopping.
  - server-core tests: 47/47.
- **AWS via SAM (`infra/sam`):** the SQS queue + DLQ, the private S3 bucket, and least-privilege IAM users for
  admin-web (SQS send, S3 put/get, KVS signaling) and the consumer (SQS receive/delete, S3 delete).
  - The Next.js app is deployed outside AWS (user decision), so it uses access keys.
  - `sam validate --lint` passes.
  - Test deploy to LocalStack: queue, DLQ, redrive, public-access block, encryption and IAM all came out as
    intended. LocalStack didn't apply the lifecycle rule, so check it on real AWS.
- **Deployed Dec 5:** stack `samarveer-monitoring` in ap-south-1 (account …7641).
  - queue `monitoring-events` + DLQ;
  - bucket `samarveer-monitoring-screenshots-891290897641-ap-south-1` (1-day lifecycle verified);
  - users `samarveer-monitoring-admin-web` and `samarveer-monitoring-consumer`.
  - The first attempt failed because an SQS queue policy may name only one resource per statement; split into
    one policy per queue.
- **Preflight with admin-web's own key (Dec 5):** all checks passed. Test object and message cleaned up.
  - production config check OK (empty `ENROLLMENT_KEY`/`SESSION_SECRET` filled with random 48-char values);
  - SQS send;
  - S3 presigned upload + view;
  - DeleteObject denied (least privilege);
  - KVS permission.
- **Migrations applied Dec 5** to `samarveer_auto_parts_dev` (the user confirmed this is the target DB).
  - All 7 applied: 10 monitoring tables + `schema_migrations`, 34 indexes, 7 FKs to `public.employees`.
  - `public` unchanged (224 tables, 467 employees). A re-check reports it up to date.
- **Single deployment (Dec 5, user request):** the consumer's work runs inside admin-web.
  - `server-core/src/worker.js` (`startWorker`) is started from `instrumentation.js`; `RUN_WORKER` defaults to on.
  - A Postgres advisory lock keeps one active copy across instances, with takeover after ~30 s.
  - `consumer/` is now an optional thin wrapper around the same worker.
  - SAM `WorkerInAdminWeb=true` gives the admin-web user the consumer permissions; needs `sam deploy` again.
  - Researched first: Next.js `register()` runs once per server start, and Formbricks runs its worker inside its
    Next.js app the same way.
  - **Tested in Docker (two admin-web containers, local DB + LocalStack):**
    - exactly one became the active worker, with one advisory lock held;
    - only that one consumed a test queue message;
    - SIGTERM stopped it cleanly in 1 s and the other took over in 18 s;
    - after a hard kill (SIGKILL) of the holder, the other took over in 16 s;
    - health stayed 200 throughout.
- **Host chosen (Dec 5): Azure App Service B1 Linux** (cost research: cheapest always-on option for this load).
  - `deploy/azure-appservice.ps1` covers ACR build, plan, web app, managed-identity pull, Always On / HTTPS /
    health check, app settings from the env file, and an optional custom domain + managed certificate.
  - All `az` flags were checked against CLI 2.79; the script parses; env parsing was tested on the real file.
  - **Deployed Dec 5:** `https://samarveer-monitoring.azurewebsites.net`
    - resource group `samarveer-auto-parts`, plan `samarveer-monitoring-plan` (B1 Linux);
    - image `sapbackend.azurecr.io/samarveer-monitoring-web` (built with `az acr build`).
  - **Registry pull:** a scoped ACR token `samarveer-monitoring-pull` (pull-only, `samarveer-monitoring-web` only).
    - The user is Contributor, so the AcrPull role assignment for the managed identity was refused.
    - The script runs with `-RegistryAuth Token`; each run issues a new token password.
  - **Verified live:**
    - health 200, valid TLS, http → https 301;
    - CSP/HSTS/X-Frame/nosniff/Referrer/Permissions headers;
    - signed-out → `/login`;
    - agent API refuses a missing token / wrong enrollment key;
    - log: active worker polling the AWS queue, no config warnings.
  - Fixed during the deploy: the Azure CLI crashed printing the build log (cp1252 console vs Next's "▲"); the
    script now sets UTF-8 output.
  - Client IPs: `x-forwarded-for` "ip:port" (App Service) is stripped to the address.
- **Agent 0.1.2 (Dec 7), after the failed install on PC RAAJ** (MSI 1603 / error 1722 at RegisterDevice):
  - The setup program's real error was lost under msiexec. The failure ran as SYSTEM, while a user-run Setup
    succeeded; the likely cause is a root certificate Windows fetched on demand.
  - **Setup now:**
    - writes every failure with the full exception chain to Event Viewer (Application, source "Samarveer Monitoring
      Setup": 1000 registered, 1001 failed, 1002 kept the registration, 2001 retry);
    - retries the Samarveer lookup and the registration 3 times, 5 s / 10 s apart (network or 5xx only, not a
      wrong key or employee).
  - **Bug found while testing:** an upgrade/repair without EMPLOYEENO re-registered with the employee saved on the
    PC, which undid panel re-assignments (this happened on 0.1.0/0.1.1). Fixed: with no employee given and the same
    server, Setup keeps the existing registration.
  - **Tested elevated on PAGEUPPC:**
    - wrong key → immediate 401, no retry;
    - dead server → 3 attempts, then the reason;
    - upgrades 0.1.0 → 0.1.1 → 0.1.2: exit 0, service running, config kept;
    - 0.1.2 added no new assignment row.
  - `deploy/install-agent.cmd`: one-click install. It self-elevates, asks for the employee number, retries once
    on 1603, upgrades a PC that already has the agent, and takes any `SamarveerMonitoringAgent-*.msi` next to it.
- **Agent 0.2.0 + server change (Dec 7, user decision): employees are assigned only by admins in the panel.**
  - **Install:** needs only `SERVER` and `ENROLLMENTKEY`, with no Samarveer call and no employee choice.
    `install-agent.cmd` no longer asks anything.
  - **Server:**
    - `/api/agent/register` ignores any employeeId, so a new PC starts unassigned and a re-install keeps the
      admin's assignment;
    - heartbeat sends `screenshotsEnabled=false` and `assigned=false` while unassigned;
    - screenshot presign returns 409 and live view is refused until the PC is assigned;
    - time before the first assignment is attributed to nobody (previously it went back to the first employee).
  - **Panel:** Devices lists unassigned PCs first, with an "unassigned" marker and a notice of how many are waiting;
    no Live view link for them; dashboard group "Unassigned PCs".
  - **Tests:** 49/49, including new tests for an unassigned PC (status only, assign, re-install keeps it, no
    live view).
  - **Order:** deploy the server before installing agent 0.2.0 (the old server requires an employee).
- **Uninstall protection, agent 0.3.0 + migration 008 (Dec 7, user decision; researched first):**
  - **Hidden entry:** ARPSYSTEMCOMPONENT (not in Settings/Programs), plus ARPNOREMOVE/MODIFY/REPAIR.
  - **One-time uninstall code:**
    - an admin creates it per PC in Devices; valid 60 min, single use, stored as a hash;
    - 5 wrong tries cancel it; creating and using codes are audited.
    - The MSI's `VerifyUninstall` step (before StopServices, not on upgrades) has the server check the code
      against the PC's machine GUID; a wrong or missing code fails and rolls back.
    - `Setup.exe --uninstall` also needs the code. `deploy/uninstall-agent.cmd` finds the product by upgrade
      code and asks for the code.
  - **Tamper alert:**
    - the agent sends `service_stopping` (not `stopping`) when the service stops without a Windows shutdown;
    - if it isn't back within 3 min, the panel raises "agent stopped" with the PC and Windows user;
    - an authorized uninstall marks the PC "uninstalled" instead.
  - **Limit (documented):** a local admin can still defeat it; standard user accounts are the real control.
  - **Tests:** 52/52, including codes (single use, other PC, 5 fails, expiry, replacement) and the alert
    (tamper / shutdown / upgrade / authorized).
  - **Live Dec 7:**
    - migration 008 applied to `samarveer_auto_parts_dev`;
    - server image `20261207-140222` (build cu3) deployed; the verify endpoint answers 403.
  - **PAGEUPPC upgraded to 0.3.0 (elevated test):**
    - hidden (SystemComponent=1, NoRemove=1, not listed);
    - `msiexec /x` without a code and with a wrong code, and `Setup --uninstall` without a code, are all refused
      with the service still running (events 1001).
- **Start-up grace for the offline sweeper (Dec 7):**
  - Each server deploy/restart used to raise a false "stopped reporting" alert for every PC: heartbeats can't
    arrive while the app restarts.
  - The worker now waits `OFFLINE_AFTER_SECONDS + HEARTBEAT_SECONDS` (60 s; `SWEEP_GRACE_MS`) after it starts
    before marking PCs offline or closing live sessions.
  - Tested on the local test DB (silent PC stays online during the grace, offline right after).
  - Deployed as image `20261207-142330` (build cu4).
- **End-to-end uninstall verified Dec 7 on PAGEUPPC:**
  - code created by hrms_admin → `uninstall-agent.cmd` → `device_uninstall_authorized` → agent removed, no tamper
    alert;
  - `install-agent.cmd` reinstalled it as the same device with its assignment kept.
- **UI redesign implemented (Dec 7) from the Stitch design (`UI-example/`), spec in `docs/UI_REDESIGN.md`:**
  - **Styling and assets:**
    - Tailwind CSS v4 with the design tokens, Lucide icons;
    - Inter and JetBrains Mono self-hosted via next/font (the CSP allows no external fonts);
    - no remote images (the mock's logo and sample screenshots came from googleusercontent).
  - **Navigation:**
    - Dashboard · Devices · Reports, with LIVE indicator, alerts bell (acknowledge) and user menu (Audit log (all),
      Sign out);
    - old `/activity`, `/screenshots`, `/live`, `/live/[id]` redirect.
  - **Pages, all on real data:**
    - Dashboard: KPIs link to filtered Devices; live status, alerts, live minutes, departments.
    - Devices: tiles with the latest screenshot (24 h retention), filters (search, status, OS, department, branch,
      tag), sort, pagination, actions menu.
    - Device detail:
      - header with actions and alert banner;
      - Activity tab: day picker, totals from intervals, 24 h timeline, sessions, paged events;
      - Screenshots tab: 24h/6h/1h, hourly groups, lightbox, Load older;
      - Live History tab: start-blocking reasons, usage, sessions, recent state changes;
      - Audit tab.
    - Live view: full screen, real WebRTC, auto-start.
    - Reports (real engine, Excel/PDF), global Audit, Sign in.
  - **Backend:**
    - migration 009: `devices.location`, `tags`, `archived_at`, `capture_requested_at`;
    - edit details, Archive (hidden, token revoked, re-register refused, history kept), Request screenshot
      (heartbeat `captureNow`, assigned + online only, rate-limited), all audited;
    - per-device queries.
  - **Agent 0.4.0:** captures at once on `captureNow` (ScreenshotTrigger).
  - **Tests:** 56/56. Local Playwright (Edge) check: every page HTTP 200, no page errors; edit/save, uninstall code
    and the actions menu work.
  - **Fixed while testing:**
    - Tailwind v4 `max-w-md/lg` resolved to the spacing tokens (12/20 px), which made dialogs a strip;
    - menus closed on their own click (Next hydrates the whole document);
    - an image that failed before hydration showed its alt text (SafeImg);
    - Grammarly hydration warning on body;
    - counts and latest screenshot limited to 24 h.
  - **Deployed Dec 7:** migration 009 on `samarveer_auto_parts_dev`; panel image `20261207-175559` (build cu5).
    The new sign-in page, self-hosted fonts and agent endpoints were verified live. Agent rollout: 0.4.1.
- **Agent 0.4.1 (Dec 7): recovery after sleep / hibernate / network changes**, after pilot PC RAAJ stayed offline
  for ~2 h.
  - **What happened:** Fast Startup "shut down" = sign-out + hibernate. After resume, every request failed with a
    DNS error (WSANO_DATA, "no data of the requested type"), heartbeat failures 281x, and kept failing for ~8 min
    after the PC was in use. It recovered by itself once lookups worked again.
  - **NetworkWatcher.cs:** on resume (service power event), network available / address change, and DNS failure,
    it flushes the DNS resolver cache (DnsFlushResolverCache, as `ipconfig /flushdns`) and wakes heartbeat, events
    and screenshot upload to retry at once.
  - **Connections:** HttpClient connections are recycled every 2 min / after 30 s idle, with a 10 s connect
    timeout. The heartbeat uses fresh connections after 3 failures.
  - **Backoff:** events and screenshots back off at most 2 min (was 5).
  - **Logging:** clear "no network or DNS" messages; Information-level agent messages go to Event Viewer
    (source *Samarveer.Monitoring.Agent*; PILOT.md had the wrong source name).
  - **Verified on Windows (.NET 10):** DNS failure classified, a refused connection is not, the flush call works,
    and a kick ends a 30 s wait in 0.3 s.
  - **Compatible with the server currently deployed;** Request screenshot (0.4.0) still needs the panel deploy.
- **Live History tab removed from the device detail UI (Dec 8, user request):** the per-device live-session
  history page is gone from the admin screens. The `live_sessions` records and the `live_start`/`live_stop` audit
  entries are kept in the DB and still shown in the Audit tab / global Audit log (the accountability trail stays).
  Live view is still startable from the device header. Build passes; verified the tab is gone and audit still logs
  live view. **Not deployed yet.**
- **Live-view FPS control (Dec 8):**
  - **Option A — pick FPS before starting:** the live viewer opens on the idle screen with a 10 FPS (Standard) /
    15 FPS (High quality) picker, then Start. Panel-only; works with any agent (quality is set at startLive).
  - **Option B — switch 10⇄15 while watching:** a quality select in the live top bar. It calls
    `POST /api/live/:id/quality` (`changeLiveQuality`); the server carries the session's current encoder settings in
    each live heartbeat (`liveReconfigure`), and the agent re-encodes at the new FPS/bitrate within ~5 s **without
    reconnecting** (swaps its VP8 encoder under the frame lock; `CmdLiveReconfig`). No new session, no audit row.
  - **Agent 0.4.4** carries Option B. Older agents ignore `liveReconfigure` gracefully (Option A still works).
  - Tests: 57/57 (new test covers the mid-session change + that it adds no audit row). Builds pass.
  - **Not deployed yet:** panel deploy for A+B; install 0.4.4 on the PCs for B.
- **Declined (Dec 8):** removing the employee's on-screen live-view indicator (covert surveillance) and deleting the
  live-view log itself. The cursor-in-live-view fix shipped in agent 0.4.3.
- **Not done yet (needs the user):**
  - the host for admin-web and the consumer;
  - HTTPS / domain.

---

## 2. Confirmed requirements (plan "Overview")

| Area | Plan decision | Status | Notes |
|---|---|---|---|
| Agent | Windows service, auto-start, background, survives reboot | ✅ | Signed MSI (WiX v5) installs it: LocalSystem, Automatic, restart after 5 s / 10 s / 60 s (also on non-zero exit). **Tested Dec 5:** installed from the MSI; killed → restarted in ~5 s. A real reboot is to be checked in the pilot. |
| Screenshots | Every 2 min (configurable, min 1 min), uploaded to S3, kept 24 h | ✅ | Interval from server env (min 60 s). Pre-signed S3 upload. Hard 24 h purge by the consumer + 1-day lifecycle backstop. |
| Time tracking | Sessions, active/idle, lock/unlock, sleep/hibernate, startup/shutdown | 🟡 | All built. Idle, sessions and startup/shutdown were tested live. Lock/unlock, logon/logoff and sleep/resume come from Windows only to an installed service: their rules are unit-tested, but they weren't captured live. |
| Idle threshold | No input for 2 min → Idle (configurable) | ✅ | `IDLE_THRESHOLD_SECONDS` (default 120, min 30). Idle is back-dated to the last input. |
| Live view | KVS WebRTC, on admin request per PC, one active session, 500 min/day cap | ✅ | Tested with real KVS: direct and via TURN relay. One session org-wide (DB-enforced). Cap of 500 min/day **shared by all admins** (open question in the plan; configurable). See C1–C3 for the changes requested. |
| Events and logs | Sent via AWS SQS, written to Postgres | ✅ | Agent → `/api/agent/events` → SQS → consumer → Postgres (see deviation D1). |
| Admin panel | Next.js; employee/device management, dashboard, live status, reports | ✅ | Pages: Dashboard, Devices, Activity, Screenshots, Reports, Live, Audit. |
| Database | Existing PostgreSQL, new tables in a dedicated schema | ✅ | One DB (Samarveer). The `monitoring` schema is created by admin-web migrations (`admin-web/db/migrations`, `npm run migrate`). |
| Alerts | Admin alerted when an agent disconnects | 🟡 | Offline within ~55 s → alert in the panel (Devices page, counts on Dashboard), with acknowledge. **No email/WhatsApp/push notification.** Clean shutdowns don't alert. |
| Disclosure | Policy, consent, visible indicator during live view, lawful basis (DPDP/GDPR) | 🟡 | Tray icon (green = monitored, red = live view) with an *About monitoring* notice ✅. Red banner during live view ✅. Installer notice ✅. Policy, consent and DPIA are business/legal tasks (see `PILOT.md`) ❌. |

---

## 3. Architecture and technology stack

| Plan item | Status | Notes |
|---|---|---|
| 5 parts, all outbound connections (agent service, session helper, AWS, Next.js, PostgreSQL) | ✅ | No inbound ports on PCs. |
| Service in Session 0 + helper in the user session | ✅ | Helper launched with `CreateProcessAsUser` (service mode) and watched every 10 s. The pipe is created by SYSTEM, and the client's exe path and session are checked. |
| Local SQLite outbox | ✅ | Events survive network gaps and restarts. Tested offline → reconnect. |
| .NET 8+ with WindowsServices hosting | 🟡 | **.NET 10** (LTS), because .NET 8 support ended Nov 2026. |
| Capture: Windows.Graphics.Capture / DXGI; ImageSharp JPEG | 🟡 | **GDI capture** (per-monitor DPI aware) + **System.Drawing JPEG**. ImageSharp not used (its v3 licence needs payment for larger companies). DRM/protected windows may capture black. DXGI not done. |
| Live publish: KVS WebRTC C SDK or .NET wrapper; H.264 | 🟡 | **SIPSorcery 10.0.21** (.NET WebRTC) + **VP8** (libvpx), chosen by you. **No H.264 / Media Foundation hardware encoding.** |
| Queue: SQS FIFO or standard + dedup id | ✅ | Both work (FIFO: group = device, dedup = hash of event ids). |
| Storage: S3, 24 h lifecycle, private bucket | ✅ | `infra/s3-setup.ps1` / `.sh`: private, encrypted, lifecycle backstop. |
| Live media: KVS WebRTC | ✅ | One signaling channel per device, created on first use. |
| Admin: Next.js route handlers, server-side auth | ✅ | Next.js 15 (App Router). |
| Live viewer: KVS WebRTC JS SDK in the browser | 🟡 | Plain browser WebRTC + the KVS signaling protocol written directly (same messages). The JS SDK is not used. |
| Consumer: Lambda or small worker | 🟡 | Worker ✅ (`consumer/worker.js`). `lambda.js` handles SQS only. The offline sweeper, 24 h purge, time rollup and live-session sweep run **only in the worker**. |

---

## 4. Agent: capture, time tracking and events

| Plan item | Status | Notes |
|---|---|---|
| Device registration (machine name, OS, logged-in user, agent version) → device id | ✅ | Keyed by Windows MachineGuid. Bearer token per device (stored hashed). Enrollment key required. |
| Admin maps device → employee in the panel; agent reports Windows username | ✅ | **Plus (deviation D2):** the employee is picked **at install time** from Samarveer's public API. The admin can re-assign later in Devices; time is split at the moment of re-assignment. |
| Screenshot timer (2 min, floor 1 min), named pipe to helper, 1280 px, JPEG ~70, PUT via pre-signed URL, then SQS notice | ✅ | Spooled to disk first (survives offline). For multiple monitors: 1280 px per monitor. |
| No capture while locked or logged out | 🟡 | Helper refuses unless the input desktop is "Default" (lock, UAC, Ctrl+Alt+Del). The service also skips while locked. Not tested live with a real lock. |
| Signals: startup, shutdown, idle (GetLastInputInfo, edge-triggered), lock/unlock, sleep/resume | 🟡 | All built (see section 2, Time tracking). |
| Durations per session and per day; multiple sessions per day kept separately | ✅ | `status_intervals` + `daily_summary` (IST days, split at midnight), rebuilt automatically when events change. |
| Unclean shutdown flagged from a missing marker | ✅ | State file → `previousSessionUnclean`. The server closes the old session as `unclean` at its last event. |
| Offline resilience (outbox; screenshot upload retry) | ✅ | Tested live. |

---

## 5. Queue, ingestion and storage

| Plan item | Status | Notes |
|---|---|---|
| Events/logs via SQS → consumer → Postgres | ✅ | Via the API (D1). |
| Screenshot notice via SQS; row written only after the image is in S3 | ✅ | |
| Images straight to S3 via pre-signed PUT; agent never holds AWS credentials | ✅ | The PUT URL is bound to content type and size. The S3 key is derived on the server from the device id. |
| Admin views images via short-lived pre-signed GET | ✅ | 15 min. |
| Retention 24 h: lifecycle rule + job deleting rows; optional strict cut-off deleting objects | ✅ | Strict: the consumer deletes the object **and** the row at 24 h. Lifecycle is only a backstop. |
| Exactly-once effect (event UUID, `ON CONFLICT DO NOTHING`, screenshots unique by key) | ✅ | |
| Consumer is the only writer of agent data | 🟡 | Events: yes. Heartbeats (`last_seen`) and registration are written by admin-web directly (liveness must be current). |

---

## 6. Live screen monitoring (KVS WebRTC)

| Plan item | Status | Notes |
|---|---|---|
| One channel per device, one master, one viewer | ✅ | `KVS_CHANNEL_PREFIX-<deviceId>`. |
| Start: cap check → session row → KVS channel + short-lived credentials | ✅ | The browser gets a **presigned URL + ICE servers**, not AWS credentials. The server signs with AWS time (clock-skew safe). |
| Agent connected to its channel as master, idle; the viewer joining starts capture | 🔁 replaced | Replaced by C1: the agent connects only after `startLive` in its heartbeat; the viewer waits for "agent ready". |
| SDP/ICE via KVS; media direct or via KVS TURN | ✅ | Tested: direct ~3 s to video; TURN relay ~3.7 s. The agent answers with all candidates in the SDP (late trickled candidates didn't reach the browser through KVS). |
| Stop, disconnect, lock, cap → close peer and session row | ✅ | Stop button, tab close (beacon), PC lock (stream ends), daily cap (server tells the viewer to stop), and a sweeper for vanished viewers. |
| Encoder: 15 FPS, 1080p max, H.264 Media Foundation HW, VP8 fallback, ~1.5 Mbps, keyframe 3 s + on request, no B-frames, low latency | 🟡 | **VP8 software only** (libvpx). **1280 px** wide max (`LIVE_MAX_WIDTH`, up to 1920). Low latency (no lag frames, error resilient). Plan changes: standard 10 FPS ≈ 0.9 Mbps / HQ 15 FPS ≈ 1.5 Mbps (C2 ✅); keyframes every 10 s + on request (C3 ✅). No H.264. |
| 500 min/day counted from when media flows | ✅ | Counted from browser heartbeats while video plays; to the Stop time when stopped by an admin. |
| KVS relay session max 1 h → reconnect, minutes add up | ❌ | No automatic reconnect: the viewer shows "connection lost" and the admin starts again (minutes do add up). |
| More concurrent streams later | ✅ | Each device already has its own channel. Only the DB "one active" rule would change. |
| Edge cases: locked / logged out / UAC can't be captured; offline → viewer disconnects; connection errors shown | ✅ | |
| First prototype before building the live path | ✅ | Done first: a SIPSorcery publisher plus a headless viewer probe against real KVS. |

---

## 7. Admin panel (Next.js)

| Plan item | Status | Notes |
|---|---|---|
| Devices appear on install; admin assigns an employee | ✅ | Plus install-time mapping. Disable/enable a device. |
| Disconnected agent raises an alert | ✅ | In the panel only (see section 2, Alerts). |
| Dashboard cards (total, active, working, idle, on break, locked, offline; today's working/idle/break hours; average productivity) | ✅ | Locked and logged-out are shown together as "On break" (and broken down in Activity/Reports). |
| Department-wise breakdown | ✅ | **Department = designation** (Samarveer employees have no department field; your decision). |
| Live status list (employee, status, since) | ✅ | Refreshes every 15 s. Status lags events by about 15 s. |
| Live view: select employee, start, watch with employee/device shown, stop; every session recorded | ✅ | Full screen option. |
| Reports: working hours, productivity, daily activity; filters employee, department, date, week, month, custom range, active/inactive; Excel + PDF + print | ✅ | Excel (real numbers, `[h]:mm`), PDF (A4 landscape), print stylesheet. Every export is audited. Custom range max 93 days. |
| Live monitoring history (employee, id, admin, start, end, duration, status) | ✅ | **Live** page + today's usage vs the cap. |
| Access control: login + **2FA**, role checks on every route, live-view audit log, private bucket | 🟡 | Login with **Samarveer credentials** (HRMS admin/superadmin), signed session cookie, rate-limited. **No 2FA** (your decision). Every page/route checks the session. Audit log covers logins, admin changes, exports and live view. |
| (Extra) Activity page with a per-PC 24 h timeline | ✅ | Not in the plan; added to check time-tracking results. |
| (Extra) Audit page | ✅ | |

---

## 8. Data model

| Plan table | Status | Notes |
|---|---|---|
| devices | ✅ | + `machine_guid`, `token_hash`, `windows_user`, `kvs_channel_arn`. |
| employees | ✅ (reused) | Samarveer's `public.employees`, by foreign key. No separate table. |
| device_assignments | ✅ | `valid_from` / `valid_to`, `assigned_by`. |
| sessions | ✅ | + `dirty_at` (re-derive trigger). |
| activity_events | ✅ | Index (device_id, at). **Monthly partitioning not done** (not needed at 60 PCs). |
| status_intervals | ✅ | States: active, idle, locked, logged_out, sleep. |
| screenshots | ✅ | + employee at capture time, size, dimensions. |
| live_sessions | ✅ | Also `media_seconds`, `end_reason`. |
| daily_summary | ✅ | Per employee + device + IST day. Working, break and productivity are generated columns. |
| admins / audit_log | 🟡 | `audit_log` ✅. **No admins table:** admins are Samarveer logins. |
| (Extra) alerts, schema_migrations | ✅ | |

---

## 9. Cost (plan estimate ~$10.5–19/month for 60 PCs)

Not measured. The design follows the plan's cost assumptions, with these differences:
- **KVS:** one channel per PC (as planned).
- **C1:** after C1, the agent would only connect during sessions (fewer signaling messages).
- **TURN:** used only when direct fails.
- **Screenshots:** 90–230 KB each in tests vs ~130 KB assumed (two monitors make them wider). Storage stays
  tiny because of the 24 h retention.
- **Not in the plan:** live view needs AWS credentials on the server with KVS permissions (listed in the
  README).

---

## 10. Phases

| Phase | Plan deliverables | Status | Gaps |
|---|---|---|---|
| 1. Foundation | Service install/auto-start, registration, SQS send, consumer → Postgres, heartbeat + offline alert | ✅ | Real service tested Dec 5. |
| 2. Screenshots | Helper capture, pre-signed upload, 24 h lifecycle, gallery with employee/date filter + full screen | ✅ | |
| 3. Time tracking | Sessions, idle, lock/unlock, sleep/resume, startup/shutdown; rollups | 🟡 | Lock/sleep events need the installed service to verify live; a real "manual test day" not done yet. |
| 4. Admin panel | Device/employee management, dashboard cards, department view, live status | ✅ | 2FA not done (decision). |
| 5. Reports | 3 reports, filters, Excel/PDF | ✅ | |
| 6. Live view (KVS) | Prototype, publisher, browser viewer, 500-min cap, history | 🟡 | H.264, 1 h reconnect; not tested across networks / with UDP blocked. |
| 7. Hardening and pilot | Service recovery/ACLs, tray indicator, installer with code signing, pilot on 10–20 PCs | 🟡 | Done and tested (details below the table): recovery, service DACL, folder ACLs, tray icon, signed MSI (WiX v5) + signed exes, release pipeline, elevated service test, pilot runbook. **Remaining:** the pilot itself; a real code-signing certificate. |

---

## 11. Acceptance criteria

| Criterion | Status | Evidence / gap |
|---|---|---|
| Agents install, auto-start, register, appear with correct online/offline status | ✅ | Dec 5: silent MSI install → service Automatic + Running → registered (employee from Samarveer) → online in the panel. |
| Admin can assign an employee and see that device's data under the employee | ✅ | Install-time + Devices page. Tested. |
| Screenshots every 2 min (min 1 min) while unlocked; none when locked/logged out | 🟡 | Interval tested (60 s locally). Lock case not tested live. |
| Screenshots viewable by employee and date, full screen, deleted at 24 h | ✅ | Purge tested (S3 object + row). |
| Idle after threshold; active, lock/unlock, sleep/resume, startup/shutdown recorded | 🟡 | Idle/active, startup/shutdown and **lock/unlock (installed service, Dec 5)** tested live. Sleep/resume: pilot. Previously: lock/sleep only in unit tests. |
| Multiple sessions per day tracked separately; durations reconcile with a manual test | 🟡 | Automated "test day" and multi-session tests pass. A real manual day with the installed service is still to do. |
| Dashboard cards, department view, live status reflect real agent state | ✅ | Tested with the running agent. |
| Live view only on authorized request, shows employee/device, stops on request, disconnect or lock | ✅ | Request/stop/disconnect tested. Lock stops capture (code path; live lock test pending). |
| Only one live session at a time; 500-min cap enforced; sessions logged with admin, times, duration | ✅ | Unit tests + live runs. |
| Live view works through TURN when UDP is blocked | 🟡 | Browser forced to relay-only works. A real network with UDP blocked was not tested. |
| Reports export to Excel and PDF with all filters | ✅ | |
| Events queued offline delivered after reconnect, no duplicates | ✅ | |
| Agent restarts after being killed; a standard user cannot stop or uninstall it | ✅ | Dec 5: service killed → restarted in ~5 s; helper killed → relaunched. Without admin rights, `sc stop` / `sc config` / `sc delete` / `Stop-Service` → **Access denied**, and the device config can't be read. Uninstall is a per-machine MSI, so it needs admin. |
| Employees are disclosed the monitoring and see an indicator during live view | 🟡 | Tray icon + live banner ✅. Disclosure/consent is a business process. |

---

## 12. Open questions from the plan

| Question | Answer used |
|---|---|
| 500 min/day shared across admins or per admin? | **Shared** across all admins (`LIVE_DAILY_CAP_MINUTES`). Easy to change. |
| Where do Next.js and the consumer run? | Not decided. Built to run anywhere with env config. Tested locally on Windows. |
| Does the existing DB already hold an employees table to reuse? | **Yes:** Samarveer `public.employees`, used directly (one DB, as you asked). |

---

## 13. Deliberate deviations from the plan

| # | Deviation | Why |
|---|---|---|
| D1 | The agent posts events to the API, which forwards them to SQS (not agent → SQS directly). | The plan also says the agent never holds AWS credentials. Writing to SQS needs credentials. |
| D2 | Employee picked at install time from Samarveer's public API (`/api/public/employees`, now also returning `employee_no` and `designation`). | Your requirement. The admin can still re-assign. |
| D3 | .NET 10 instead of .NET 8. | .NET 8 support ended Nov 2026. |
| D4 | GDI + System.Drawing instead of DXGI + ImageSharp. | Simpler; avoids ImageSharp's commercial licence. |
| D5 | SIPSorcery + VP8 instead of the KVS C SDK + H.264. | Your choice of .NET. H.264 hardware encoding is not done. |
| D6 | Department = designation. | Samarveer has no department field. |
| D7 | Samarveer login without 2FA. | Your decision. |
| D8 | Viewer uses the KVS signaling protocol directly, not the JS SDK. | Fewer dependencies; the server presigns URLs, so no credentials reach the browser. |

---

## 14. Other changes and known issues

- **Samarveer backend:**
  - `docker-compose.local.yml` (Postgres + Azurite) and `npm run db:bootstrap` (fresh-DB migrations).
  - Fix in `sync-migration-history.js` for fresh databases.
  - BOM removed from one migration.
  - `.env` storage now points at Azurite locally (the cloud string is kept commented).
- **VP8 encoder:** `Vp8Encoder.cs` uses the libvpx bindings from SIPSorceryMedia.Encoders directly (the
  package's encoder ignores the bitrate and has a codec-enum mismatch with SIPSorcery 10.x). A self-test runs
  at startup. SIPSorcery's licence adds a use restriction for Israel/Occupied Territories (for legal review).
- **This PC's clock is ~4.5 min fast**, and the Docker VM clock flips between real time and Windows time.
  That causes intermittent test failures and brief "offline" blips locally. Sync Windows time. Production
  servers are NTP-synced, and AWS signing uses AWS time.
- **Live cap enforcement:** the server enforces the cap and the panel obeys it. A modified browser could keep
  watching past it.
- **AWS resource created for testing:** one KVS signaling channel `monitoring-dev-df8ecf38-…` (ap-south-1).
- **Fixed Dec 5: helper crash when a live view is stopped.** Stopping disposed the VP8 encoder (libvpx)
  while the frame loop was still encoding on another thread, causing an access violation in `vpxmd.dll`.
  Encoding and disposal now share a lock. Stress-tested: 10 viewers disconnecting mid-stream, no crash.
- **C1 full-agent path:** confirmed by your run on Dec 5. The helper connected to KVS only when Start was
  pressed, and the session ended on the service's stop command.
