# QA Report — Samarveer Monitoring
**URL:** https://srv2302222.hstgr.cloud:8082/  
**Date:** 29 December 2026, 14:35–14:59 IST  
**Scope requested:** Desktop mode only — bugs, uneven UI, better UI/UX and functionality suggestions.  
**Testing style:** Read-only / non-destructive. No alerts acknowledged, no live screens watched, no exports, no records edited/deleted, no settings saved.

## ⚠️ Desktop verification status — read first
The first pass completed a thorough functional/data QA, but rendered in a narrow portrait viewport, not true desktop width. A desktop-width (1920px) re-check was then attempted, but **the application server went down during testing**: from ~14:46 IST every load of `/` and `/login` returned “This site can’t be reached — refused to connect”, still down at 14:59 IST. The app had worked minutes earlier (until ~14:44), after an earlier “login service is not reachable” failure.

So:
- **Functional/data bugs below are confirmed** (width-independent).
- **Desktop layout findings are NOT yet verified.** Narrow-width UI observations are listed separately and must be re-checked at 1440–1920px after the service is restarted.
- **New Critical finding:** the monitoring product itself has no visible process auto-restart, uptime alerting, or status page — users get a raw connection refusal.

## What the app is
HRMS employee-monitoring admin console. Agents on employee PCs report Working / Idle / On break / Offline, active/idle/break time, productivity %, screenshots and live screen view. Admins triage alerts (PC stopped, agent stopped, late start, low productivity), manage devices/agents, run working-hours/productivity reports, view audit log, change monitoring settings.

**Screens tested:** Login, Dashboard (Today + Week), People (search, no-results, pagination), Employee detail (Overview + Performance), Devices (Cards + Table), Reports (Working hours, Week + Custom, reversed range), Alerts (search), global search (incl. special characters — correctly escaped), Live landing only, Audit, Settings (boundary value typed then discarded), Help, bad URL logged-out and logged-in (404), back button from 404.

**Not tested (non-destructive rule):** acknowledge/dismiss alerts, mark all read, watch live screen, screenshot gallery content, Export Excel/Print, add device/employee, edit/archive/assign, save settings, sign-out, report types other than Working hours in depth, full keyboard-only traversal, console/network logs.

---

## Bugs

### Critical
1. **Server down / auth flaky.** Invalid login hung ~20–45s, then redirected to `/login?error=Samarveer+login+service+is+not+reachable…` — error text exposed in URL (history/logs/shareable), username cleared. Minutes later saved login worked instantly; minutes after that the whole service refused connections (14:46–14:59+ IST). No forgot-password link, no support contact on login — a locked-out admin has no recovery path.
2. **Headcount denominators disagree.** Dashboard “14 of 17 employees online”; People “21 people”, 7 offline; Reports “19 employees”; Devices 19 PCs. No label explains 17 vs 19 vs 21, so every %/average is untrustworthy. Visible likely causes: blank-name employee (avatar “?”, code 390), “Gaj-Mining Superadmin” counted as an employee, “Not assigned” device, archived/test records included somewhere.
3. **Fleet mostly unconfigured.** 16 of 19 devices “Needs setup” / agent outdated (v0.5.6, one v0.5.0) while simultaneously reporting live status. A PC offline since 11 Dec is still in counts. “82% online” overstates real monitoring coverage.

### High
4. **Alerts count mismatch.** Dashboard header “Alerts 6” / “View all 6 alerts” listing only 5 items; nav badge and Alerts page show 47 open. Nothing labels 6 (today? critical?) vs 47.
5. **Alerts search empty-state lies.** Searching a no-match term shows “Nothing open — every alert in this period is handled” while 47 are open. Should be “No alerts match your search” + clear-search action.
6. **False/misleading alerts at scale.** Almost every employee flagged “Late start” because first-seen times cluster 12:38–12:45 (agent/system start), including the superadmin. Productivity alerts fire intraday on partial data. No grouping/dedup — one outage = dozens of rows. 47 open alerts will be ignored (alert fatigue).
7. **Duplicate/ambiguous identities.** “CHHOTU SAKET (6947” (missing closing parenthesis everywhere, incl. “(6947's PC”) and “OM PRAKASH SINGH (6947)” share code 6947. Same hostname PAGEUPPC appears for the blank-name employee and another employee. Names mix ALL-CAPS, Title Case and lowercase (“rahul”, “Payal pal”). Search, assignment and audit attribution cannot be relied on.
8. **Settings accepts out-of-range values.** Screenshot quality 101 accepted, Save enables, no inline error; no min/max hints on interval seconds, image width, live minutes, idle threshold. (Value was discarded, not saved.) “Changed from the default (300s)” badge shows even when value equals the default. Env-file-sourced values sit beside editable ones with no lock/explanation.
9. **Reports date/data handling.** Reversed Custom range (29 Dec → 28 Dec) shows raw error “from must be on or before to” and silently substitutes “this week” data while rewriting inputs — user may export the wrong period. Averages of clock times shown unlabelled as if real times (“Last logout 15:32” appearing in the future at 14:40). “By department — best productivity first” is not sorted (81.7% listed after 62.4%). “Columns 10 of 10” but table has 11 columns incl. Employee.
10. **Navigation feels broken/slow.** Drawer/tab clicks often show no loading state and land seconds later; twice a click appeared to do nothing and needed a second click. No skeleton/spinner on route change → double-clicks, “dead button” perception. Live reordering changed row order under the cursor — clicked one employee, landed on another.
11. **Employee detail maths/labels don't reconcile.** “No data 9h 46m” inside an 08:00–20:00 window doesn't add up. Donut “Active 65.8%” sits beside centre “77.6% productivity” — same concept, two values, different denominators, unlabelled. “First in 4h 04m earlier than usual” vs “Late by 09:30” with “usual first in 13:48” — baseline meaningless. “Best hour 100%” based on 16 minutes present. Dashboard avg/person divides by at-work count, department avg by headcount incl. offline — unlabelled.
12. **Devices cards contradict themselves.** Offline/not-reporting cards show “Connecting live…” and huge empty grey screenshot placeholders. “Working 14:36” is ambiguous (since? duration?). Dashboard device guidance text truncated mid-word (“…or resta”, “…or reinst”) with no expand.
13. **Audit log signal-to-noise.** 202 “Live views” / repeated “Live cards shown” entries (merely opening Devices logs screenshot exposure) drown security events (398 total). Actor identities inconsistent (username, email, phone-like ID, agent/device names in one “Who” filter). Invalid + successful logins are logged (good), but no failed-login alerting/throttling message on login page.

### Medium
14. **Login empty submit:** focus moves to Username, no visible error text, no error summary. No Caps-Lock warning, no “remember me”, username not preserved after error. Show/hide password works.
15. **People:** search debounced with no spinner or clear (×); Enter appears to do nothing initially; no-results message not visible in viewport, “Showing 0” with no total; page size changed 15→12 between visits so pagination shifts; “Needs attention” ordering puts Working before Offline-not-in-today; status counts change live with no “updated” timestamp (Dashboard has one).
16. **Pagination/filter inconsistency:** People 12–15/page, Devices 9, Alerts 20, Audit 30. “Archived 0” chip shown. Devices has 6+ filter dropdowns, no active-filter summary. Reports defaults to Week, Dashboard to Today. Period vocabulary differs per screen (Today/Week/Month/Custom vs Day/Week/Month/Custom vs Last 7 days).
17. **404 is an unbranded black page** — no header, navigation, home/back link or search; generic title. Logged-out bad URLs redirect to login with `?next=` (reasonable), but after login the target 404s with no explanation.
18. **Accessibility:** repeated identical button names (“Acknowledge” ×6, “Watch” ×14) with no employee/device context for screen readers; icon-only actions without visible labels; chart alt text leaks raw floats (“127406.47699999997”), axis labels run together (“0h2h4h”); timeline has many zero-length “On break 12:39–12:39” segments and unexplained gaps; status is colour-led with small grey sub-text of doubtful contrast.
19. **Copy/data quality:** “not in today” (should be “not in yet today”/“absent”), “Help center” US spelling, unexplained “New” badge on People nav, “Live view 2/500” meter segments don't visibly represent 2/500, “Showing 8 of 17 · needs attention first” includes 99.5%/100% productivity people, first-in 09:44 while most timelines start 12:38 with no “agent started late” annotation.

### Low
20. KPI sub-labels collide in Audit (“settingsfailed”); Reports Export/Print wrap unevenly; date inputs overlap Employee dropdown, “to” clipped; Alerts period selector is a wide mostly-empty box with arrows that make little sense for “Last 7 days”; employee tabs overflow/clip with no scroll affordance; sticky Settings save bar covers content, disabled Save still looks solid blue/enabled; charts include future hours as empty space; “Updated 14:44” has no seconds/refresh control despite “Live”. *(Several of these may be narrow-width artefacts — desktop re-check pending.)*

---

## Uneven UI observed (desktop re-check pending)
- **Global header:** hamburger + wordmark + search only at rendered width; no persistent desktop nav, no user identity/sign-out in header (buried in drawer), alerts badge only inside drawer.
- **Dashboard:** “Right now” bar segment weighting vs legend order mismatch (Idle 0 has legend, no segment); KPI cards use three different sub-label patterns; Team table columns clip at card edge with horizontal scroll and no scrollbar affordance; Alerts rows mix Acknowledge buttons and View links for same-severity items; accordion expansion inconsistent across screens.
- **Tables (People/Devices/Reports/Audit):** header row, row height and column alignment differ per screen; long names/hostnames wrap to 2–3 lines making row heights uneven; status pills clip at right edge; numeric columns not consistently right-aligned.
- **Devices cards:** very tall empty screenshot area dominates each card, pushing status/actions below fold; card heights uneven from wrapped guidance text.
- **Reports:** filter controls overflow the card; tab underline clipped; chart cards differ in height/padding; ranking list avatars without visible names.
- **Settings:** label/control rows collapse unevenly; time inputs narrower than number inputs; badges/reset icons misalign baselines; sticky footer overlaps last rows.
- **Help:** long single column, topic list not sticky, no search, heading sizes jump.
- **Login:** centred card, large empty surround, error banner pushes layout, no branding/footer/support links matching app shell.

## Prioritised suggestions
### P0 — trust & safety
1. **Reliability first:** process supervision/auto-restart for the service on port 8082, external uptime monitoring with admin alerting, status/maintenance page instead of connection refusal. Fix auth reliability, add login timeout + inline errors + forgot-password/support path, never put errors in the URL.
2. **Single employee/device universe:** reconcile 17/19/21; remove/merge blank, superadmin, test and duplicate-code records; label exclusions on every KPI (“of 17 monitored”).
3. **Agent fleet health:** bulk update/setup for the 16/19 outdated devices; don't claim “monitored” for outdated agents; show coverage % honestly.
4. **Alert reform:** group by root cause (one “12 PCs stopped at 12:38”), suppress late/productivity alerts when agent start is late or data is partial, label Dashboard 6 vs total 47, fix empty-search copy.
5. **Settings validation:** ranges, units, inline errors, confirmation for privacy-affecting changes (screenshot interval/quality, live minutes).

### P1 — core UX
6. **Desktop layout pass at 1440–1920px:** persistent sidebar, dashboard grid, full-width tables with sticky headers/first column, no clipped pills, consistent page sizes and period vocabulary, route-change skeletons so navigation never feels dead.
7. **One metric dictionary:** define Time at work / Productivity / Active denominators once, formula tooltips, stop averaging clock times, annotate partial days.
8. **People/Devices:** instant search with spinner + clear, visible empty states, active-filter chips, saved views, bulk actions (acknowledge, assign department — 13–15 people have “No department”, making department reporting useless).
9. **Employee detail:** reconcile No-data window, merge duplicate timeline segments, explain baselines or drop “usual” comparisons until 2+ weeks of data.
10. **Accessibility:** contextual aria-labels, focus states, contrast, chart data tables, keyboard-operable accordions/tabs.

### P2 — efficiency & delight
11. Command palette (global search already hints at it): actions + recent items.
12. Scheduled report emails, saved report presets, export filename includes period/filters, print stylesheet.
13. Audit: separate security events from view logs, normalised actor identities, failed-login alerts.
14. Help: searchable, en-GB copy, contextual “?” links from each metric to its definition.
15. Data-quality inbox: duplicate codes, blank names, shared hostnames, unassigned devices as fixable tasks.

## Changes made during testing
None destructive. One deliberately invalid login attempt (in Audit by design), one saved-login sign-in, searches/filters/pagination/period changes, Settings quality typed as 101 then discarded (restored, never saved), Live landing opened but no session started. No clean-up needed.

## Next step
Restart/check the service on srv2302222.hstgr.cloud:8082, then re-run the desktop-only pass (1440–1920px, saved login, read-only) to verify desktop layout, confirm/refute the narrow-width UI items, and re-verify headline numbers.

## Update 15:09 IST — correction on the outage
Ritesh reported the site loads in his own mobile/desktop browser. Re-opened at true desktop width (1920×959) at 15:07 and 15:09 IST: still “refused to connect” for both `/` and `/login` from Muse's cloud browser. So the service may be running but unreachable from this network — likely a port-8082 firewall/source-IP restriction, fail2ban/IP block triggered around 14:44–14:46 (QA included one invalid login + many reloads), localhost/LAN-only binding with Ritesh reaching it via another route, or datacentre-IP filtering. This corrects the earlier “server down” framing: down *from Muse's browser*, up for Ritesh. Checks: open the exact URL from an external network (phone on mobile data, not office Wi-Fi), check bind address for :8082, Hostinger firewall rules, and fail2ban/firewall logs for blocked IPs around 14:44–14:46 IST; whitelist/open 8082, then re-run desktop QA.

## Update 16:17 IST — tcpdump verdict
Ritesh's server checks: UFW allows 8082/tcp from Anywhere (v4+v6), fail2ban not installed, Traefik listening on *:8082 (also 8084 prod / 8085 dev backends), no IP-specific DROP in ufw-before-input, curl from server to public URL returns HTTP/2 307 → /login. Timed test: one attempt from Muse's cloud browser at 16:15 IST while `tcpdump -ni any port 8082` ran. Capture (801 packets) shows only successful traffic with Indian IPs (106.202.190.159, 2401:4900:…), including a clean SYN/SYN-ACK/data flow, and **no RST and no packet from Muse's browser at all**. Conclusion: Muse's packets never reach the VM — the refusal is upstream (Hostinger panel/network filtering, or cloud-browser egress to non-standard port 8082; note the site only ever loaded via the phone/device browser, never via cloud). Practical fix options: check hPanel firewall, or serve the app on a standard 443 subdomain via Traefik. Desktop QA still pending until reachable from cloud browser, or Ritesh approves continuing via phone browser.

## QA Pass 2 — phone browser, 16:18–16:23 IST (user-approved)
Already signed in; no desktop-site mode available, so UI findings are phone-width (~393 CSS px), not desktop. Read-only; Settings change discarded; screenshots/live not opened.

### Current numbers
Dashboard 15/17 online (88%), Alerts card 5, Devices 15/19 online, 16 PCs need agent update (dashboard says running v0.5.0, latest v0.5.7; device rows say v0.5.6 outdated — inconsistent). People 21 (Working 11, Idle 2, Break 2, Offline 6). Reports employees 19. Devices 19, Needs setup 16. Alerts open 46 (was 47), Dashboard 5 (was 6).

### Re-verified still present
Headcount 17/21/19/19 and No-department 13 vs 15; Alerts 5 vs 46; alerts search no-match still claims "No open alerts… Everything looks healthy" while 46 open; duplicate 6947 (missing bracket) and blank-name employee (SAMARVEER/390, "—" in Reports); Settings quality 101 accepted without validation (discarded); Reports reversed range substitutes This week with raw lowercase message; department ranking "best first" unsorted (89.2, 67.1, —, 81.6 last); offline device cards "Connecting live…"; false late-start from device-assignment time; slow navigation with no loading state and briefly mixed old/new content; employee-detail maths hard to reconcile.

### New findings
- **High:** Daily activity report shows future "Last logout 16:38–16:39" at 16:21 (running sessions counted as logouts); "First login 12:39" is an average labelled as first; HR "1 sessions" with all other fields "—".
- **High:** Amit Patel offline duration inconsistent (2h57m at 16:18 → 1h49m at 16:22; Dashboard 1h50m, last seen 14:33) and a "below 50% productivity" alert fired at 16:20 while offline.
- **High:** Productivity report "Top 5 of 17" while Employees = 19; HR omitted from department productivity list but present in table; "Active 2h15m per person" vs Working hours "Active 4h30m" same week, divisor unclear.
- **Medium:** chart alt text raw floats ("185861.74570000002s"); missing spaces ("Showing1of1inthe", "Tuesday,29 Dec", "updated16:23"); Screenshots tab badge 97 vs Overview "Screenshots today 68" unlabelled; global search lists "Not assigned" as a person, omits blank-name employee (its no-match state is correct, unlike Alerts); "1 sessions", "Help center", "after09:30".
- **Low:** device cards inconsistent version/update pill; dashboard v0.5.0 vs rows v0.5.6; Alerts Earlier period works (16–22 Dec, 21 open) with lag, sidebar badge stays 46.

### Covered
Report types: Working hours, Productivity, Daily activity (only 3). Devices Agent filter "Update needed" works (16 PCs), Cards/Table works. Alerts period + type chips listed. Settings all sections inventoried (Screenshots 5min/q70, idle 5min, work 09:30–18:30, live q55/10fps, system heartbeat 30s/retention 90d/Asia/Kolkata). Help 7 topics single page. Employee tabs incl. Devices/Alerts & audit (public IP shown in audit entry). Global search duplicates/no-match.
People sort/filter dropdowns listed but could not be operated in in-app browser — functional behaviour UNTESTED.

### Uneven UI (phone width)
People/Devices tables clip right edge (status pill, Assigned column) with no scroll affordance; content sometimes ~55% width with grey space; employee tab bar clips first/last tabs, partly-off-screen tab tap doesn't navigate; Reports date fields/Columns overflow card; Settings sticky save bar overlaps content, toggle vs number-input widths inconsistent; Dashboard Team pills clip, "Showing8of17"; mixed Acknowledge/View/Fix actions; no loading skeletons anywhere; pill/empty-state styles vary.

### Remaining
True desktop layout still pending (needs 443 subdomain / hPanel fix / cloud reachability). People sort/filter function, shared-hostname re-verify, auth flakiness, Performance depth, screenshots/live/export/acknowledge/add/edit/save deliberately untested.
