# Pilot runbook (Phase 7): 10–20 PCs

Goal (from the plan): prove the system on real PCs and networks, and close the acceptance criteria before
the full rollout. Plan for 2 weeks. Pick a mix:
- **Departments:** at least 3 designations.
- **Hardware:** laptops and desktops, single and dual monitors.
- **Networks:** office LAN, Wi-Fi, one PC on a mobile hotspot, and one behind a strict firewall (UDP
  blocked if possible).
- **People:** at least one person who locks and sleeps their PC a lot.

## 1. Before the pilot

| # | Task | Owner |
|---|---|---|
| 1 | Monitoring policy written; employees in the pilot informed and consent recorded (DPDP Act 2023; DPIA if any EU staff) | HR / legal |
| 2 | Production servers: admin-web + consumer behind HTTPS, NTP time sync on | IT |
| 3 | `npm run migrate` in admin-web against the production Samarveer DB (creates the `monitoring` schema only) | Dev |
| 4 | AWS: SQS queue + S3 bucket (`infra\sqs-setup.ps1`, `infra\s3-setup.ps1`), IAM role for the servers incl. KVS permissions (README "Live view") | IT |
| 5 | admin-web env: `ENROLLMENT_KEY` (long random), `SESSION_SECRET`, `SAMARVEER_API_URL`, `KVS_CHANNEL_PREFIX=monitoring` | IT |
| 6 | Samarveer backend with the `/api/public/employees` change deployed; pilot employees exist and are active | Dev |
| 7 | Code-signing certificate (OV/EV or Azure Trusted Signing). Build: `agent\build-release.ps1 -CertThumbprint <thumb>` → `dist\SamarveerMonitoringAgent-<ver>.msi` | Dev |
| 8 | Admin accounts: pilot admins have Samarveer HRMS `admin`/`superadmin` | HR |

## 2. Deploy

**Intune (recommended):** a **Win32 app**, not "line-of-business". LOB allows only one command-line argument.
- **Package:** the MSI wrapped with the Microsoft Win32 Content Prep Tool (`.intunewin`).
- **Install command:**
  `msiexec /i SamarveerMonitoringAgent-<ver>.msi /qn SERVER=https://monitor.example.com ENROLLMENTKEY=<key>`
  - the same command for every PC: employees are assigned afterwards in the panel.
- **Uninstall command:** `msiexec /x {ProductCode} /qn UNINSTALLKEY=<one-time code>`. Without a valid code the
  uninstall is refused. An admin creates the code per PC in the panel (Devices → Uninstall code; 60 min, one use).
- **Install behaviour:** System.
- **Detection rule:** the MSI product code, or the service `SamarveerMonitoringAgent` exists.

**GPO:** assign the MSI, with a transform (.mst) that sets the properties.

**By hand (IT technician):** double-click `deploy\install-agent.cmd` placed next to the MSI (fill in the key once).

**Then, in the panel → Devices:** every new PC is listed as *unassigned*. An admin assigns it to its employee. Until
then the PC reports online/offline and activity only, with no screenshots and no live view, and its time counts for
nobody. Employees are never chosen at install time.

**Uninstall protection (agent 0.3+):**
- The agent is **not listed in Settings → Apps / Programs and Features**. Removal needs a one-time code: Devices →
  *Uninstall code*, then `deploy\uninstall-agent.cmd` on the PC (as administrator).
- If someone stops or removes the service without a Windows shutdown and it doesn't come back within 3 minutes, the
  panel raises an **"agent stopped"** alert naming the PC and Windows user.
- A local administrator can still defeat any agent. Keep employees on **standard (non-admin) Windows accounts**.

## 3. What to check on each pilot PC (day 1)

- **Panel → Devices:** the PC is online and mapped to the right employee.
- **Tray:** a green "Samarveer Monitoring" icon; *About monitoring* opens the notice.
- **Screenshots:** they appear every 2 min and are older than 24 h nowhere.
- **Activity:** the timeline matches the person's day (active / idle / locked / sleep).
- **Live view:**
  - starts within about 15–20 s;
  - the red banner and red tray icon appear on the PC;
  - Stop removes them.
  - Try **Standard** and **High quality**.
- **Restart the PC:** the agent comes back on its own, a new session appears, and no disconnect alert is raised.
- **Pull the network for 10 min:** events and screenshots arrive after reconnect, with no duplicates.

## 4. Acceptance criteria to sign off during the pilot

| Criterion (plan) | How to check in the pilot | Result |
|---|---|---|
| Install, auto-start, register, correct online/offline | Section 3 checks on every PC; reboot | ☐ |
| Employee mapping | Devices page; re-assign one PC and back | ☐ |
| Screenshots every 2 min while unlocked; none when locked/logged out | Lock for 10 min: no screenshots in that window | ☐ |
| Screenshots by employee/date, full screen, deleted at 24 h | Gallery; check the next day | ☐ |
| Idle / active / lock / unlock / sleep / resume / startup / shutdown recorded | Have 2 people keep a written log for one day; compare with Activity | ☐ |
| Multiple sessions per day; durations reconcile with a manual test | Same written log (reboot at lunch) | ☐ |
| Dashboard, department view, live status reflect reality | Spot checks during the day | ☐ |
| Live view only on authorised request; shows employee/device; stops on request/disconnect/lock | Live view tests; lock during a view | ☐ |
| One live session at a time; 500-min cap; sessions logged | Two admins try at once; Live history page | ☐ |
| Live view through TURN when UDP is blocked | The firewalled PC: the viewer shows "via AWS TURN relay" | ☐ |
| Reports export to Excel and PDF with all filters | Export each report for the pilot week | ☐ |
| Offline events delivered after reconnect, no duplicates | Network-pull test | ☐ |
| Agent restarts after being killed; a standard user cannot stop or uninstall it | As a standard user: `sc stop SamarveerMonitoringAgent` → access denied; uninstall from Settings → needs admin | ☐ |
| Employees are disclosed and see an indicator during live view | Policy sign-off + tray/banner check | ☐ |

## 5. Watch during the pilot

- **Alerts page:** disconnects that aren't explained by shutdowns.
- **CPU on the PC during live view:** VP8 software encoding at 10 FPS is about a third of one core at
  1280 px; it should stay modest on 4+ core PCs.
- **AWS cost:** KVS channels (about $0.03/PC/month), TURN minutes, S3 requests. Compare with the plan's
  estimate of about $10–19/month for 60 PCs.
- **Clock skew:** PCs with a wrong clock skew event times. Keep Windows time sync on.
- **Helper log on a problem PC:** `%TEMP%\Samarveer.Monitoring.Helper.log` (in that user's profile).
- **Agent log on a problem PC:** Windows **Event Viewer → Application**, source *Samarveer.Monitoring.Agent* (the agent's own warnings; *SamarveerMonitoringAgent* has only Windows' service start/stop messages).
- **Failed install (MSI 1603):** Event Viewer → Application, source *Samarveer Monitoring Setup*, has the real reason
  (event 1001). `deploy\install-agent.cmd` installs with one double-click and retries once.

## 6. Exit

Sign off section 4, then fix what the pilot found. Before rolling out to all 60 PCs, decide:
- the live-view cap model (today: shared by all admins);
- whether 2FA is needed;
- whether to move to H.264 hardware encoding.

Then roll out in waves of about 15 PCs.
