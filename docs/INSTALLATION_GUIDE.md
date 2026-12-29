# Samarveer Monitoring Agent: installing on employee PCs

This guide is for the person who installs the agent on employees' Windows PCs.
For server setup, see [SERVER_DEPLOYMENT.md](SERVER_DEPLOYMENT.md).

---

## 1. Requirements

| | |
|---|---|
| Windows | Windows 10 or 11, 64-bit |
| Rights | A Windows administrator account (you approve one UAC prompt) |
| Network | The PC can open **https://srv2302222.hstgr.cloud:8081** in a browser |
| Clock | The Windows date, time and time zone are correct (automatic time on) |

## 2. The package

Ask the admin for the folder **`agent-setup-0.5.5`**. It has three files:

| File | What it does |
|---|---|
| `install-agent.cmd` | Installs or upgrades the agent and connects it to the server |
| `SamarveerMonitoringAgent-0.5.5.msi` | The installer itself. Do not run it on its own |
| `uninstall-agent.cmd` | Removes the agent (needs a code from the panel) |

> **Keep `install-agent.cmd` private.** It contains the enrollment key that lets a PC join the system.
> Do not email it to employees or put it in a shared folder. Copy it over with a USB drive or a private share, and delete it from the PC after installing.

## 3. Install

1. Copy the whole `agent-setup-0.5.5` folder to the PC (the Desktop is fine). Keep all files in the same folder.
2. Double-click **`install-agent.cmd`**.
3. Click **Yes** on the administrator prompt.
4. Wait for **"DONE. The agent is installed and running"** (about 30 seconds), then press any key.
5. Delete the folder from the PC.

No restart is needed. The agent starts right away and on every boot.

> Always use `install-agent.cmd`. Running the `.msi` on its own does not connect the PC to the server.

**"Windows protected your PC" / unknown publisher:** the package is signed with the company's internal
certificate. Click **More info → Run anyway**.

## 4. After installing

1. Tell the admin the PC name (Settings → System → About → *Device name*).
2. The admin opens the panel → **Devices**, finds the PC (it shows as **Online** within about a minute) and
   uses **… → Assign** to link it to the employee.

Until the PC is assigned to an employee, its activity is not counted in anyone's reports.

What the employee will notice:
- Nothing on screen: there is no tray icon or window. The agent runs as the Windows service **Samarveer Monitoring Agent**.
- It is not listed in Settings → Apps, so employees cannot uninstall it themselves.
- Tell employees that the PC is monitored, as your company policy requires.

## 5. Check that it works

On the PC:
- Press `Win + R`, type `services.msc`. **Samarveer Monitoring Agent** shows **Running** with startup type **Automatic**.

In the panel:
- **Devices** shows the PC as **Online**, and screenshots start appearing under its employee.

## 6. Upgrade to a newer version

1. Get the new package folder (for example `agent-setup-0.5.6`) from the admin.
2. Double-click its **`install-agent.cmd`** and click **Yes**.

Settings and the employee assignment are kept. You cannot install an older version over a newer one.

## 7. Uninstall

1. The admin opens the panel → **Devices** → the PC → **… → Uninstall code**. The code works once and expires after 60 minutes.
2. On the PC, double-click **`uninstall-agent.cmd`**, click **Yes**, and type the code.
3. Wait for "Uninstalled".

The admin can then archive the PC in the panel (**… → Archive**).

## 8. Problems

| Problem | What to do |
|---|---|
| "INSTALL FAILED" | The reason is in Event Viewer → Windows Logs → Application, source **Samarveer Monitoring Setup**. Send that and the log file `%TEMP%\samarveer-install.log` to the admin. |
| The installer refuses because a newer version is installed | The PC already has a newer agent. Nothing to do. |
| The PC does not appear in Devices | Check that the PC can open https://srv2302222.hstgr.cloud:8081 in a browser. Check that the service is Running. Restart the PC once. |
| The PC appears as **Offline** | It is turned off, asleep or has no internet. It comes back on its own when it is online again. |
| The PC was **disabled** in the panel and won't come back | The admin restores it in Devices → *Archived & disabled* → **Restore**, then reinstall with `install-agent.cmd`. |
| Times in reports are wrong | Fix the Windows date, time and time zone (Settings → Time & language → *Set time automatically*). |
| Live view does not connect | The office network or firewall may block the connection. Ask IT to allow outgoing traffic to `srv2302222.hstgr.cloud` on TCP 8081, 443 and 5349, and UDP 3478 and 49152–65535. |
| Anything else | Send the admin the PC name and a screenshot of Event Viewer → Windows Logs → Application, filtered by source **Samarveer.Monitoring.Agent**. |

---

## Test PCs (development server only)

For testing on the DEV server, use the **`dev_dist`** folder instead. It installs the same way,
but connects to **https://srv2302222.hstgr.cloud:8082**. Never install the DEV package on an employee's PC.
