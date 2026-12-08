# Monitoring Admin Panel: UI Redesign Specification

> **Status:** draft for review. No code has been changed.
> **Scope:**
> - top navigation reduced to **Dashboard · Devices · Reports**;
> - Devices becomes a **tile grid** with filters and pagination;
> - a new **Device detail** page with **Activity · Screenshots · Live History · Audit** tabs.
>
> **How to use:** read each page spec. Paste its **Stitch prompt** into Stitch, generate the design, and bring the
> designs back for review. Then tick the [review checklist](#12-review-checklist).

---

## Table of contents

1. [Summary of changes](#1-summary-of-changes)
2. [Information architecture](#2-information-architecture)
3. [Design tokens and visual language](#3-design-tokens-and-visual-language)
4. [Shared components](#4-shared-components)
5. [Page: Top navigation bar (global)](#5-page-top-navigation-bar-global)
6. [Page: Sign in](#6-page-sign-in)
7. [Page: Dashboard](#7-page-dashboard)
8. [Page: Devices (listing)](#8-page-devices-listing)
9. [Page: Device detail (with tabs)](#9-page-device-detail)
   - [9.1 Activity tab](#91-tab-activity)
   - [9.2 Screenshots tab](#92-tab-screenshots)
   - [9.3 Live History tab](#93-tab-live-history)
   - [9.4 Audit tab](#94-tab-audit)
   - [9.5 Live view (full screen, opened from the detail page)](#95-live-view-full-screen)
10. [Page: Reports](#10-page-reports)
11. [New backend work this design needs](#11-new-backend-work-this-design-needs)
12. [Review checklist](#12-review-checklist)

---

## 1. Summary of changes

| Today | After the redesign |
|---|---|
| 7 top-level links: Dashboard, Devices, Activity, Screenshots, Reports, Live, Audit | **3 sections: Dashboard, Devices, Reports.** A user menu holds the admin's name, "Audit log (all)" and Sign out |
| Devices = a table with inline assign / disable / uninstall-code controls | **Tile grid.** Each tile shows the latest screenshot, the key details and an actions menu. Filters, sort and pagination |
| Activity, Screenshots, Live history and Audit are separate global pages | They become **tabs on the Device detail page**, scoped to one PC. Cross-PC analysis stays in **Reports** |
| Live view at `/live/[deviceId]` | Opened from the Device detail page (button) at `/devices/[id]/live`. The old URL redirects |
| Disconnect alerts listed under the Devices table | Shown in an **Alerts panel on the Dashboard**, and as a badge on the affected tile |

**What doesn't change:**
- the data rules: assignment by admins only, no screenshots or live view for unassigned PCs, 24 h screenshot
  retention, the live-view daily cap, and uninstall codes;
- sign-in with Samarveer HRMS admin accounts.

---

## 2. Information architecture

```
Monitoring Admin
├── /login ............................ Sign in (Samarveer HRMS admin / superadmin)
└── (signed in) ── Top navigation bar ─────────────────────────────────────────────
    ├── Dashboard  /  ................. KPIs, department table, live status, open alerts
    ├── Devices    /devices ........... Tile grid + filters + sort + pagination
    │   └── Device detail  /devices/[id]?tab=…
    │       ├── Header: PC identity, status, employee, actions
    │       ├── Tab: Activity      ?tab=activity  (default) .... day timeline, totals, events
    │       ├── Tab: Screenshots   ?tab=screenshots ............. gallery + lightbox (last 24 h)
    │       ├── Tab: Live History  ?tab=live .................... current status, sessions, "Start live view"
    │       ├── Tab: Audit         ?tab=audit ................... admin actions on this PC
    │       └── Live view  /devices/[id]/live ................... full-screen WebRTC viewer
    ├── Reports    /reports ........... Working hours / Productivity / Daily activity, export
    └── User menu (right side of the nav)
        ├── Audit log (all)  /audit ... all admin actions (kept, not in the main nav)
        └── Sign out
```

**Route map**

| Route | Page | Replaces |
|---|---|---|
| `/` | Dashboard | `/` (same) |
| `/devices` | Devices listing (tiles) | `/devices` (table) |
| `/devices/[id]` | Device detail, `?tab=activity\|screenshots\|live\|audit` | `/activity`, `/screenshots`, `/live`, `/audit` (per PC) |
| `/devices/[id]/live` | Live viewer | `/live/[deviceId]` (redirect) |
| `/reports` | Reports | `/reports` (same) |
| `/audit` | Audit log (all), from the user menu | `/audit` (same) |
| `/login` | Sign in | `/login` (same) |

Old URLs `/activity`, `/screenshots` and `/live` redirect to `/devices`. All filter and tab state lives in the URL
query string, so any view can be bookmarked and shared.

---

## 3. Design tokens and visual language

The panel is a calm, data-dense admin tool used all day. It's light by default and supports dark mode.
Status is shown with colour and text together, so it never relies on colour alone.

### 3.1 Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F8FA` | `#0F1216` | Page background |
| `--surface` | `#FFFFFF` | `#171B21` | Cards, tiles, nav, dialogs |
| `--surface-muted` | `#F1F3F6` | `#1E232B` | Screenshot placeholders, table stripes, inputs |
| `--border` | `#E3E6EB` | `#2A3039` | Card and table borders, dividers |
| `--text` | `#141A23` | `#E6E9EE` | Primary text |
| `--text-muted` | `#5F6B7A` | `#9AA4B2` | Secondary text, labels, timestamps |
| `--primary` | `#2F5BEA` | `#6B8CFF` | Primary buttons, active tab, links, focus |
| `--primary-soft` | `#E8EEFF` | `#1E2A4D` | Selected chips, active nav background |
| `--danger` | `#D93636` | `#FF6B6B` | Destructive actions, offline and alerts |

**Status colours** (each badge uses the colour as background with the darker text tone):

| State | Badge bg / text (light) | Meaning (source) |
|---|---|---|
| Working | `#E3F6EA` / `#1B7A43` | `active` interval |
| Idle | `#FFF4DB` / `#9A6200` | `idle` interval |
| On break: Locked / Logged out | `#EEF0F4` / `#475467` | `locked`, `logged_out` |
| Asleep | `#ECEBFF` / `#4B3FB5` | `sleep` |
| Online (no activity yet) | `#E6F4FF` / `#1764A8` | online, no interval yet |
| Offline | `#FDECEC` / `#B42318` | no heartbeat for over 45 s |
| Disabled | `#EEEEEE` / `#5B5B5B` | device disabled by an admin |
| Unassigned | white with amber 1px border / `#9A6200` | no employee assigned |
| Agent stopped / Uninstalled | `#FDECEC` / `#B42318`, and grey | tamper alert / authorized uninstall |
| LIVE | `#D92D20` / white, pulsing dot | live view in progress |

### 3.2 Typography

- **Font:** Inter (fallback: system-ui, "Segoe UI", sans-serif). Use tabular numbers for times and durations.
- **Scale:**
  - Display 28/36 semibold (page title);
  - H2 20/28 semibold (section);
  - H3 16/24 semibold (card title);
  - Body 14/20 regular;
  - Small 12/16 (labels, timestamps);
  - Mono 13/20 (codes, IDs).
- **Text styles:** sentence case for labels and buttons. No all-caps except the small "LIVE" badge.

### 3.3 Spacing, shape, elevation

- **Spacing:** 4 px base: 4, 8, 12, 16, 20, 24, 32, 40, 48. Page padding 24 px (16 px on mobile). Grid gap 16 px.
- **Radius:** 8 px for cards, tiles and inputs; 6 px for buttons; 999 px for badges and chips; 12 px for dialogs.
- **Elevation:**
  - tiles: 1px border, no shadow at rest, `0 4px 16px rgba(16,24,40,.08)` on hover/focus;
  - dialogs: `0 12px 32px rgba(16,24,40,.18)`.
- **Screenshot aspect ratio:** 16:10, `object-fit: cover`, top aligned.

### 3.4 Layout and breakpoints

| Breakpoint | Width | Device grid | Nav |
|---|---|---|---|
| Mobile | < 640 | 1 column | Hamburger drawer |
| Tablet | 640–1023 | 2 columns | Hamburger drawer below 768 |
| Desktop | 1024–1439 | 3 columns | Full bar |
| Wide | ≥ 1440 | 4 columns (max content width 1600 px) | Full bar |

### 3.5 Icons, motion, accessibility

- **Icons:** Lucide, 16/20 px, 1.75 stroke.
- **Motion:** 150 ms ease-out for hover, menus and tabs; skeleton shimmer for loading. Respect `prefers-reduced-motion`.
- **Accessibility:**
  - WCAG AA contrast;
  - a visible 2 px focus ring in `--primary`;
  - every tile and menu is reachable by keyboard;
  - tabs follow the ARIA tabs pattern;
  - screenshots have alt text ("Screenshot of PC-ACC-07 at 14:32").
- **Locale:** times are **IST** and dates `07 Dec 2026`; durations use the format `7h 42m`.

---

## 4. Shared components

| Component | Description | States |
|---|---|---|
| **Top nav bar** | Logo/name, 3 section links, user menu | active link, hover, mobile drawer |
| **Page header** | Title, one-line description, right-side actions | — |
| **Status badge** | Pill with dot + label (tokens in 3.1) | all statuses listed in 3.1 |
| **Device tile** | Screenshot area + info + actions menu (section 8) | default, hover, focus, selected, alert, unassigned, disabled, offline, live |
| **Filter bar** | Search, selects, date range, sort, "Reset" | empty, with active filters (chips), applying |
| **Pagination** | "Showing 1–24 of 87", page size 12/24/48, prev/next, page numbers with ellipsis | first page, last page, single page |
| **Tabs** | Underline tabs with count badges | active, hover, keyboard focus |
| **Actions menu** | Kebab (⋮) button opening a menu; destructive items in red and separated | open, disabled items with a tooltip reason |
| **Dialog** | Confirm / form dialog; typed confirmation for destructive actions | idle, submitting, error |
| **Toast** | Bottom-right, 4 s; success / error | — |
| **Empty state** | Icon + one-line explanation + primary action | — |
| **Loading** | Skeletons matching the final layout (tiles, rows) | — |
| **Error state** | Inline banner with "Try again"; the page keeps any data it already has | — |
| **Screenshot lightbox** | Full-size image, prev/next, timestamp, keyboard ←/→/Esc | loading, image expired (24 h) |
| **Day timeline bar** | Horizontal 24 h bar coloured by state, hover tooltip with times | no data, today (grows to now) |

---

## 5. Page: Top navigation bar (global)

- **Route:** every signed-in page. **Purpose:** move between the 3 sections, see who's signed in, sign out.

**Layout**
- A 56 px bar on `--surface` with a bottom border, sticky at the top.
- **Left:** product mark + "Monitoring".
- **Centre-left:** links **Dashboard · Devices · Reports**. The active link has `--primary` text, a 2 px underline
  and a `--primary-soft` hover background.
- **Right:**
  - a small "Live" indicator, shown only while a live session is active anywhere. It's red, pulsing and clickable
    (opens that session's device);
  - an alerts bell with a count of open alerts, which opens the Dashboard alerts panel;
  - a user menu (avatar initials + name + role).
- **Below 768 px:** a hamburger opens a left drawer with the same items.

**Components:** nav links, live indicator, alerts bell + count, user menu (name, role, "Audit log (all)", "Sign out").

**Flows:**
- A link opens its section.
- The bell opens `/` scrolled to Alerts.
- The live indicator opens `/devices/[id]/live` for the active session.
- "Sign out" ends the session and goes to `/login`.

**Data:**

| Field | Source |
|---|---|
| Admin name, role | session cookie (`getAdmin()`) |
| Open alerts count | `listAlerts(pool, { openOnly: true })` |
| Active live session | `activeLiveSession(pool)` |

### Stitch prompt: Top navigation bar
```
Design the top navigation bar for a web admin panel called "Monitoring" (employee PC monitoring for a company).
Desktop width 1440 px, light theme. Bar height 56 px, white background (#FFFFFF), 1px bottom border #E3E6EB,
sticky. Font Inter. Left: a small square logo mark in blue #2F5BEA with the word "Monitoring" in 16px semibold
#141A23. Next to it three navigation links: "Dashboard", "Devices", "Reports" (14px medium, #5F6B7A); the active
link "Devices" is blue #2F5BEA with a 2px blue underline. Right side, in this order: a red pill "● LIVE" (white text
on #D92D20, pulsing dot) meaning a live screen view is running; a bell icon with a small red count badge "2"; a user
menu showing a round avatar with initials "AV", the name "Asha Verma" and the role "HRMS admin" in 12px grey, and a
chevron. Also show the user menu opened as a dropdown with items "Audit log (all)" and "Sign out" (separator before
Sign out). Provide a second variant at 375 px mobile width: logo + hamburger icon; the drawer open from the left
with the same items stacked. Clean, modern, generous spacing, no gradients.
```

---

## 6. Page: Sign in

- **Route:** `/login`. **Purpose:** admins sign in with their Samarveer login (HRMS portal, admin/superadmin roles).

**Layout:** centred 400 px card on `--bg` with the product mark, a "Sign in" title, a username field, a password field
(with show/hide), a "Sign in" button and an inline error area. A footer line reads "Use your Samarveer HRMS admin account".

**Components:** text inputs, password toggle, primary button (with a loading state), error banner.

**Flows:**
- On success, go to `next` or `/`.
- Error cases:
  - wrong password → "Invalid username or password";
  - no HRMS access → "This login has no HRMS access";
  - wrong role → "Only HRMS superadmin / admin users can open the monitoring panel";
  - Samarveer slow or down → "Samarveer login service is not reachable. Try again shortly."

**Data:** none shown. Credentials go to Samarveer `POST /api/auth/login`, through `lib/samarveer.js`.

### Stitch prompt: Sign in
```
Design a sign-in page for the "Monitoring" admin panel. Light theme, page background #F7F8FA, font Inter. A single
centred card (400px wide, white, 12px radius, 1px border #E3E6EB, soft shadow) containing: a blue square logo mark
(#2F5BEA) and the word "Monitoring"; title "Sign in" (24px semibold); subtitle "Use your Samarveer HRMS admin account"
(14px, #5F6B7A); a "Username" text field; a "Password" field with an eye icon to show/hide; a full-width primary
button "Sign in" (blue #2F5BEA, white text, 6px radius). Show three variants side by side: (1) default empty,
(2) loading - button shows a spinner and "Signing in…", fields disabled, (3) error - a red inline banner above the
button "Invalid username or password" with an alert icon. Minimal, professional, lots of whitespace.
```

---

## 7. Page: Dashboard

- **Route:** `/`. **Purpose:** an at-a-glance picture of today: who's working, idle, on break or offline; hours by
  department; open alerts.

**Layout**
1. **Page header:** "Dashboard", subtitle "Today, IST · refreshes every 15 s", and the last-refreshed time on the right.
2. **KPI row 1** (7 small cards): PCs, Online, Working, Idle, On break, Asleep, Offline. Working is green, Idle amber,
   Offline red.
3. **KPI row 2** (4 cards):
   - Working hours today;
   - Idle hours today;
   - Break hours today;
   - Average productivity, with a small progress ring.
4. **Two-column area** (stacks on mobile):
   - **Left, 2/3:** "Live status" table. Columns: status badge, employee (+ emp no), department, PC, since, for how
     long, and a "View" link to the device. Unassigned PCs show the "Unassigned" badge.
   - **Right, 1/3:**
     - an **"Alerts" panel** listing open alerts (agent offline / agent stopped), each with the PC, message, time and
       "Acknowledge" button, plus "No open alerts" when empty;
     - below it, a **"Live view today"** card: minutes used out of the daily cap, as a progress bar.
5. **"By department" table:**
   - department, employees, online, working, idle, on break, offline;
   - working h, idle h, break h, productivity %.
   - "Unassigned PCs" is its own group.

**Components:** KPI card, progress ring, status badge, tables (sticky header), alerts list with acknowledge button,
live-cap progress bar, auto-refresh indicator.

**Flows:**
- A row's "View" or the PC name opens `/devices/[id]`.
- "Acknowledge" acknowledges the alert and shows a toast.
- The bell in the nav scrolls to Alerts.

**States:**
- empty: "No monitored PCs yet. Install the agent on a PC to see it here." with a link to the install guide;
- loading: skeleton cards and rows;
- error: banner with "Try again".

**Data**

| Field | Source |
|---|---|
| KPIs, department rows | `buildDashboard(liveStatus(pool), dailySummary(pool, { day: today }))` |
| Live status rows (status, since, employee, department, PC) | `liveStatus(pool)` (devices + current assignment + latest interval) |
| Hours and productivity | `monitoring.daily_summary` via `dailySummary` |
| Alerts | `listAlerts(pool, { openOnly: true })`; acknowledge = `acknowledgeAlert` |
| Live minutes used / cap | `liveUsageToday(pool)`, `liveSettings().dailyCapSeconds` |

### Stitch prompt: Dashboard
```
Design the Dashboard page of a web admin panel "Monitoring" that tracks employee PC activity. Desktop 1440px, light
theme, background #F7F8FA, white cards with 1px border #E3E6EB and 8px radius, font Inter, tabular numbers.
Top: the global nav bar ("Dashboard" active, "Devices", "Reports", bell with badge "2", user "Asha Verma").
Page header: title "Dashboard" (28px semibold), subtitle "Today, IST · refreshes every 15 s", right side "Updated
14:32:05" with a small refresh icon.
Row 1: seven compact KPI cards in one row: "PCs 64", "Online 58", "Working 41" (green #1B7A43), "Idle 9" (amber
#9A6200), "On break 6", "Asleep 2", "Offline 6" (red #B42318). Label 12px grey above a 24px number.
Row 2: four cards: "Working hours today 286h 40m", "Idle hours today 31h 05m", "Break hours today 22h 10m",
"Avg productivity 90.2%" with a small circular progress ring.
Main area two columns: left (2/3) card "Live status" with a table: Status (colored pill badges: Working green,
Idle amber, Locked grey, Asleep purple, Offline red, and one row with an amber-outlined "Unassigned" badge), Employee
(name + small grey employee no like "SAMARVEER/219"), Department, PC (e.g. "ACC-PC-07"), Since "13:58", For "34m",
and a "View" link. 8 rows. Right (1/3): card "Alerts (2)" with two items, each: red dot, PC name bold, message
"Monitoring on HR-PC-03 was stopped without a Windows shutdown", time "13:41", small "Acknowledge" button; below it a
card "Live view today" with text "42 min of 500 min" and a thin blue progress bar.
Bottom: full-width card "By department" table: Department, Employees, Online, Working, Idle, On break, Offline,
Working h, Idle h, Break h, Productivity (e.g. "Accounts 12 11 8 2 1 0 84h 10m 6h 20m 4h 05m 92.8%"), including a
row "Unassigned PCs". Modern, airy, calm admin aesthetic, no gradients, subtle shadows only on hover.
```

---

## 8. Page: Devices (listing)

- **Route:** `/devices`, query `?q=&status=&os=&department=&branch=&tag=&seenFrom=&seenTo=&sort=&page=&size=`
- **Purpose:** see every PC at a glance with its latest screen, find PCs quickly, and act on them.

**Layout**
1. **Page header:**
   - title "Devices", subtitle "PCs appear here when the agent is installed. Assign each one to its employee.";
   - right: total count chip ("87 PCs") and a "Show screenshot previews" toggle (see privacy note below).
2. **Notice banner** (only when relevant): "3 PCs are waiting to be assigned to an employee" with a "Show them" link
   that applies `status=unassigned`.
3. **Filter bar** (one row on desktop, a "Filters" sheet on mobile):
   - **Search**, placeholder "Search PC, employee, emp. no or Windows user";
   - **Status:** All, Online, Working, Idle, On break, Offline, Unassigned, Agent stopped, Disabled;
   - **OS:** All, Windows 11, Windows 10;
   - **Department** (designation) and **Branch**, from the assigned employee;
   - **Tag**, the new device tags (see section 11);
   - **Last seen:** date range;
   - **Sort:** Name A–Z, Last seen (newest), Status, Employee A–Z, Department;
   - **Reset** (text button, enabled only when a filter is active).
   - Active filters also show as removable chips under the bar.
4. **Tile grid:** 4/3/2/1 columns by breakpoint, 16 px gap.
5. **Pagination footer:**
   - left: "Showing 25–48 of 87";
   - centre: Previous · 1 2 **3** 4 … 8 · Next;
   - right: "Per page" 12 / **24** / 48.

**Device tile (one card)**
- **Top, screenshot area (16:10):**
  - the latest screenshot, with a bottom-left overlay chip for the capture time ("14:30 · 2 min ago");
  - top-left: status badge;
  - top-right: a red "LIVE" badge when a live session is on, and a red alert dot when an alert is open.
- **Screenshot placeholders,** on `--surface-muted` with an icon and text:
  - *No screenshot yet*: "Waiting for the first screenshot";
  - *Unassigned*: "Assign an employee to enable screenshots", with an "Assign" button;
  - *Offline*: shows the last screenshot greyed out (40 %) with "Offline since 13:05";
  - *Expired*: "No screenshot in the last 24 h" (retention);
  - *Screenshots disabled*: "Screenshots are turned off".
- **Bottom, info area:**
  - Line 1: **PC name** (semibold) + actions menu (⋮).
  - Line 2: description (1 line, truncated; muted). Shows "Add a description" in edit mode when empty.
  - Line 3: employee avatar initials + name + emp no, or the "Unassigned" badge.
  - Key details (2×2 small grid): **OS** (Windows 11 Pro 26H2), **Last seen** (2 min ago, with an absolute-time
    tooltip), **Department**, **Agent** (v0.3.0).
  - Tags as small chips (max 3, "+2").
- **Actions menu (⋮)**, which doesn't open the tile:
  - View details;
  - Live view (disabled with the tooltip "Assign an employee first" or "PC is offline");
  - Request screenshot (new, section 11);
  - Edit (name/description/tags/employee);
  - separator, then Disable / Enable;
  - Uninstall code;
  - separator, then **Archive device** (red; the "delete" of this design, section 11).

**Interactions**
- **Tile or screenshot click:** opens `/devices/[id]?tab=activity`. Middle-click or Ctrl-click opens a new tab (it's a
  real link). Enter on a focused tile does the same.
- **Hover:** the tile lifts (shadow), and the screenshot gets a subtle zoom (1.02).
- **Request screenshot:** a toast "Screenshot requested. It appears within ~30 s." When the new image arrives, the
  tile refreshes it (polling every 15 s while the page is open, as today).
- **Edit:** a dialog with these fields:
  - Display name (defaults to the Windows PC name);
  - Description (max 200);
  - Tags (create or select);
  - Assigned employee (searchable list: name, emp no, designation).
  - Save shows a toast, and the change is audited.
- **Uninstall code:** a confirm dialog, then a result dialog showing the code in mono, with copy, a 60-min expiry and
  instructions.
- **Disable / Enable, Archive:**
  - Disable/Enable uses a confirm dialog.
  - Archive needs a typed confirmation of the PC name. It explains what happens:
    - the PC is hidden from lists, and its token stops working;
    - its history stays for reports;
    - uninstall the agent first.
- **Filters:** they apply on change (search debounced 300 ms) and update the URL. Reset clears everything back to
  page 1.

**States:**
- loading: 12 skeleton tiles;
- empty (no PCs): illustration + "No devices yet. Install the agent on a PC to see it here." + "How to install";
- no results: "No PCs match these filters" + "Reset filters";
- error: banner with "Try again", keeping the old tiles.

**Privacy note:** a grid of everyone's live screens is sensitive. The **"Show screenshot previews"** toggle is off by
default. With previews off, tiles show a blurred version until hovered. The choice is remembered per admin.
Thumbnails use short-lived (5-minute) signed URLs, as today.

**Data**

| Field | Source |
|---|---|
| PC name, OS, agent version, Windows user, last seen, status | `listDevices` → `monitoring.devices` |
| Working / Idle / On break / Asleep state | latest open interval (same logic as `liveStatus`) |
| Employee name, emp no, department, branch | current `monitoring.device_assignments` → `public.employees`, `designations`, `branches` |
| Unassigned / Agent stopped / Uninstalled / Disabled | `employee_id IS NULL`, `stop_reason`, `uninstalled_at`, `status` |
| Open alert dot | `open_alerts` in `listDevices` |
| LIVE badge | `activeLiveSession(pool)` |
| Latest screenshot + capture time | **new:** latest row per device in `monitoring.screenshots` + `presignScreenshotView` (section 11) |
| Display name, description, tags | **new** device columns (section 11) |
| Total count, pages | **new:** server-side filter/sort/pagination in `listDevices` (section 11) |

### Stitch prompt: Devices (listing)
```
Design the "Devices" page of a web admin panel "Monitoring" for monitoring company PCs. Desktop 1440px, light theme,
page background #F7F8FA, font Inter, cards white with 1px border #E3E6EB and 8px radius.
Top: global nav bar with links Dashboard, Devices (active, blue #2F5BEA underline), Reports; bell with badge; user
avatar "AV Asha Verma".
Page header: title "Devices" (28px semibold), subtitle "PCs appear here when the agent is installed. Assign each one
to its employee." Right: a grey chip "87 PCs" and a toggle switch "Show screenshot previews".
Below: an amber info banner "3 PCs are waiting to be assigned to an employee · Show them".
Filter bar (white card, one row): search input with magnifier "Search PC, employee, emp. no or Windows user"; selects
"Status: All", "OS: All", "Department: All", "Branch: All", "Tag: All"; a date range field "Last seen: any time";
a "Sort: Last seen (newest)" select; a text button "Reset". Under it two removable filter chips "Status: Online ×"
"Department: Accounts ×".
Main: responsive grid of device tiles, 4 columns, 16px gap, 8 tiles visible. Each tile: top a 16:10 screenshot of a
Windows desktop (spreadsheets, browser, email - generic, no real brands), with a small dark translucent chip at the
bottom-left "14:30 · 2 min ago", a status pill at top-left (vary: "Working" green, "Idle" amber, "Locked" grey,
"Offline" red, "Unassigned" amber outline), and on one tile a red "● LIVE" pill at top-right, on another a small red
alert dot. Bottom info: PC name bold "ACC-PC-07" with a kebab ⋮ icon at the right; one-line muted description
"Accounts desk, 2nd floor"; employee row with round initials avatar "RK", name "Rahul Kumar", grey "SAMARVEER/219";
a 2x2 mini grid of details with small grey labels: OS "Windows 11 Pro", Last seen "2 min ago", Department
"Accounts", Agent "v0.3.0"; and 2 small tag chips "Ground floor", "Laptop".
Show tile variants: (a) offline tile with greyed screenshot and overlay text "Offline since 13:05"; (b) unassigned
tile with a light grey placeholder, a monitor icon, text "Assign an employee to enable screenshots" and a small blue
"Assign" button, and an amber-outlined "Unassigned" badge instead of the employee row; (c) a tile with "Waiting for
the first screenshot" placeholder. One tile shows its kebab menu open: "View details", "Live view", "Request
screenshot", "Edit", divider, "Disable", "Uninstall code", divider, "Archive device" in red.
Footer: "Showing 25–48 of 87" on the left, pagination "‹ Previous 1 2 [3] 4 … 8 Next ›" in the centre with page 3
highlighted blue, and "Per page: 24" select on the right.
Also generate: a mobile 375px variant (1 column, filters collapsed into a "Filters (2)" button opening a bottom
sheet), a loading state with 8 skeleton tiles, and an empty "No PCs match these filters" state with a "Reset filters"
button. Clean, modern, airy.
```

---

## 9. Page: Device detail

- **Route:** `/devices/[id]?tab=activity|screenshots|live|audit` (default `activity`).
- **Purpose:** everything about one PC: identity, current state, and its Activity, Screenshots, Live History and
  Audit.

**Layout**
1. **Breadcrumb:** Devices › ACC-PC-07.
2. **Device header card** (full width):
   - **Left:** latest screenshot thumbnail (160×100), which opens the Screenshots tab.
   - **Middle:**
     - PC display name (H1) + status badge + LIVE badge if live;
     - description;
     - employee (avatar, name, emp no, department, branch) or "Unassigned" with an **Assign** button.
   - **Right, primary actions:**
     - **Live view** (primary; disabled with a reason when unassigned or offline);
     - Request screenshot;
     - Edit;
     - ⋮ for Disable/Enable, Uninstall code, Archive.
   - **Details strip** (key/value, wraps on mobile):
     - OS;
     - Windows user;
     - Agent version;
     - Last seen (relative + absolute);
     - Registered on;
     - Device ID (mono, copy button);
     - Tags.
   - **Alert banner** inside the card when an alert is open, e.g. "Monitoring was stopped without a Windows
     shutdown at 13:41 IST (Windows user RAAJ\PageUp-PC)", with an "Acknowledge" button.
3. **Tabs:** Activity · Screenshots (count, last 24 h) · Live History (count) · Audit. Underline style, sticky below
   the nav on scroll.
4. **Tab content** (sections 9.1–9.4).

**Flows:**
- A tab click changes `?tab=` with no full reload; back/forward work.
- "Live view" opens `/devices/[id]/live`.
- Actions behave as on the listing page.
- An unknown id gives a 404 card ("This PC doesn't exist or was archived") + "Back to Devices".

**Data (header)**

| Field | Source |
|---|---|
| Name, OS, Windows user, agent, last seen, registered, status | `monitoring.devices` (a new `getDevice(id)` helper) |
| Employee, department, branch | current assignment → `public.employees` / `designations` / `branches` |
| Current state + since | latest interval of the open session (as `liveStatus`) |
| Alerts | `monitoring.alerts` for this device (open first) |
| Latest screenshot | new "latest screenshot per device" helper (section 11) |

### Stitch prompt: Device detail (header and tabs)
```
Design the "Device detail" page of the "Monitoring" admin panel. Desktop 1440px, light theme, background #F7F8FA,
font Inter, white cards with 1px border #E3E6EB, 8px radius.
Top: global nav (Devices active). Breadcrumb "Devices › ACC-PC-07".
Header card (full width): left a 160x100 rounded screenshot thumbnail of a Windows desktop with a tiny caption
"14:30"; middle: title "ACC-PC-07" (28px semibold) followed by a green "Working" pill and a red "● LIVE" pill; one
line muted description "Accounts desk, 2nd floor"; an employee row with initials avatar "RK", "Rahul Kumar",
grey "SAMARVEER/219 · Accounts · Maihar Branch". Right side buttons: primary blue "Live view" with a monitor icon,
secondary "Request screenshot", secondary "Edit", and a kebab ⋮ button. Under this, a details strip of label/value
pairs in a wrapping row: OS "Windows 11 Pro 26H2", Windows user "ACC-PC-07\rahul", Agent "v0.3.0", Last seen
"Just now", Registered "05 Dec 2026", Device ID "c35f…502e" in monospace with a copy icon, Tags chips "Ground floor"
"Laptop". Inside the card at the bottom, a red-tinted alert banner: "Monitoring was stopped without a Windows shutdown
at 13:41 IST (Windows user ACC-PC-07\rahul)" with an "Acknowledge" button.
Below: underline tabs "Activity" (active, blue), "Screenshots 312", "Live History 4", "Audit". Under the tabs show
the Activity tab content placeholder area (it is designed separately).
Also show a variant of the header for an unassigned PC: grey placeholder thumbnail with a monitor icon, an amber
outlined "Unassigned" badge, text "Assign an employee to enable screenshots and live view" with a blue "Assign"
button, and the "Live view" button disabled with a tooltip "Assign an employee first".
```

### 9.1 Tab: Activity

- **Route:** `/devices/[id]?tab=activity&day=YYYY-MM-DD` (default today, IST).
- **Purpose:** what happened on this PC on a given day: states over time, totals, and the raw events.

**Layout**
- **Toolbar:** day picker with ‹ › arrows, a "Today" button, and the auto-refresh note when viewing today.
- **Totals row (cards):**
  - Working, Idle, On break, Asleep;
  - First active, Last active;
  - Sessions;
  - Productivity %.
- **Day timeline:** a 24 h bar from 00:00 to 24:00 IST, with hour ticks and segments coloured by state. Hover shows
  "Idle 13:58–14:12 (14m)". A legend sits below it. Shaded segments mark time when the PC had **another employee**
  or was **unassigned**, labelled.
- **Sessions list:** one row per boot/service session: start, end (or "running"), duration, end reason (shutdown,
  service stopped, unclean).
- **Event log** (table, newest first, 50 per page): time, event (Session start, Locked, Unlocked, Idle started,
  Became active, Sleep, Resume, Screenshot, Session end), details, Windows user.

**States:** no activity that day ("No activity recorded on 06 Dec 2026"); loading skeleton; unassigned PC note
("Activity is recorded but not counted for an employee until the PC is assigned").

**Data**

| Field | Source |
|---|---|
| Totals | `dailySummary(pool, { day })` filtered to this device |
| Timeline segments | `dayIntervals(pool, { day, deviceIds: [id] })` → `monitoring.status_intervals` |
| Sessions | `monitoring.sessions` for the device and day (new small query) |
| Event log | `monitoring.activity_events` for the device and day (new paged query) |

#### Stitch prompt: Device detail, Activity tab
```
Design the "Activity" tab content of a device detail page in the "Monitoring" admin panel (assume the device header
and tabs are above; Activity tab is active). Desktop 1440px, light theme, font Inter, white cards, 8px radius,
1px border #E3E6EB.
Toolbar: a date control "‹  Mon, 07 Dec 2026  ›" with calendar icon, a "Today" button, and a small grey note
"Auto-refreshes every 30 s".
Row of 8 compact stat cards: Working "6h 12m" (green), Idle "48m" (amber), On break "52m", Asleep "0m", First active
"09:14", Last active "14:31", Sessions "2", Productivity "88.6%".
A card "Timeline (IST)": a horizontal 24-hour bar with hour labels 00 03 06 09 12 15 18 21 24; colored segments:
grey "Logged out" until 09:10, then mostly green "Working" with short amber "Idle" pieces and a grey "Locked" block
13:00-13:40 (lunch), purple "Asleep" none; a tooltip over one amber segment reading "Idle 13:58–14:12 (14m)". Legend
below with colored squares: Working, Idle, Locked, Logged out, Asleep, Unassigned (hatched).
A card "Sessions": table rows "09:10 → running · 5h 22m · —" and "08:55 → 09:05 · 10m · Shutdown".
A card "Events": table with columns Time, Event, Details, Windows user; rows like "14:31 Screenshot 1280×800",
"14:12 Became active", "13:58 Idle started (2 min no input)", "13:40 Unlocked", "13:00 Locked", "09:10 Session start";
small event icons; pagination "1 2 3 ›" at the bottom.
Also show the empty state: an illustration-free simple card "No activity recorded on 06 Dec 2026".
```

### 9.2 Tab: Screenshots

- **Route:** `/devices/[id]?tab=screenshots&from=&to=`
- **Purpose:** browse this PC's screenshots from the last 24 hours (the retention limit).

**Layout**
- **Toolbar:**
  - time range ("Last 24 h", "Last 6 h", "Last hour", Custom);
  - a "Request screenshot" button;
  - an info chip "Screenshots are kept for 24 hours";
  - a grid density toggle (S/M/L).
- **Gallery:** a responsive grid of 16:10 thumbnails (6/4/3/2 columns), grouped by hour with sticky headings
  ("14:00–15:00 · 28").
- **"Load older" button** at the end (cursor paging, 60 per load, as today).
- **Lightbox:**
  - full image, ‹ › navigation, keyboard support;
  - caption: capture time, employee at that time, resolution;
  - "Open original" link (signed URL).

**States:**
- Unassigned PC: "Screenshots start when an employee is assigned" + Assign.
- No screenshots in range: "No screenshots in this period".
- PC locked or logged out (no captures by design): note "No screenshots while the PC is locked".
- Image expired while open (signed URL expired): "This screenshot is no longer available".

**Data**

| Field | Source |
|---|---|
| Thumbnails, capture time, size | `listScreenshots(pool, { deviceId, from, to, before, limit: 60 })` |
| Image URL | `presignScreenshotView(s3, bucket, s3_key)` (5-min signed URL) |
| Employee at capture | `monitoring.screenshots.employee_id` → employees |
| Retention | `RETENTION_HOURS` (24) |

#### Stitch prompt: Device detail, Screenshots tab
```
Design the "Screenshots" tab content of a device detail page in the "Monitoring" admin panel (device header and tabs
above, "Screenshots 312" tab active). Desktop 1440px, light theme, font Inter.
Toolbar: segmented control "Last 24 h | Last 6 h | Last hour | Custom" (Last 24 h selected), a secondary button
"Request screenshot" with a camera icon, a small grey info chip with clock icon "Screenshots are kept for 24 hours",
and a density toggle with three grid icons.
Gallery: grouped by hour with small sticky headings like "14:00 – 15:00 · 28 screenshots". Under each heading a
grid of 6 columns of 16:10 thumbnails of Windows desktops (spreadsheet, browser, email, accounting software - generic,
no real brands), 8px radius, each with a small caption under it "14:32" and "1280×800" in grey.
At the bottom a centered "Load older" button.
Also design the lightbox overlay: dark backdrop (rgba(10,12,16,.9)), the screenshot large in the center, left/right
arrow buttons, close X at top-right, and a caption bar at the bottom: "07 Dec 2026, 14:32 IST · Rahul Kumar
(SAMARVEER/219) · 1280×800 · Open original".
And an empty state card: camera-off icon, "Screenshots start when an employee is assigned", blue "Assign" button.
```

### 9.3 Tab: Live History

- **Route:** `/devices/[id]?tab=live`
- **Purpose:** this PC's current real-time status and the history of live views of it (who watched, when, for how
  long). Live view starts here.

**Layout**
- **"Right now" card:**
  - current state badge + "since 13:58 (34 min)";
  - online/offline;
  - the Windows user signed in;
  - a **Start live view** area with a quality choice (Standard · 10 FPS / High quality · 15 FPS) and a primary
    button.
  - The button is disabled with a reason in these cases:
    - unassigned;
    - offline;
    - another live session is active ("Asha Verma is watching HR-PC-03");
    - the daily limit is used up.
- **"Live view today" card:** minutes used / daily cap (bar), and minutes left.
- **Sessions table** (newest first, paged 20):
  - requested, admin, video from, ended, duration, quality, status;
  - status badges: Live, Connecting, Ended, No video, Limit reached;
  - end reason (stopped by admin, viewer closed the tab, viewer disconnected, video never started, daily limit,
    setup error).
- **Recent status changes:** a compact list of this PC's last 20 state changes (Working → Idle at 13:58 …) for a
  quick real-time feel. It auto-refreshes every 15 s.

**Data**

| Field | Source |
|---|---|
| Current state, since | latest interval / device status (as `liveStatus`) |
| Live sessions | `listLiveSessions(pool, { deviceId })` (**new** device filter, section 11) → `monitoring.live_sessions` |
| Usage / cap | `liveUsageToday(pool)`, `liveSettings()` |
| Active session elsewhere | `activeLiveSession(pool)` |
| Recent state changes | `monitoring.status_intervals` for the device, last 20 |

#### Stitch prompt: Device detail, Live History tab
```
Design the "Live History" tab content of a device detail page in the "Monitoring" admin panel (device header and
tabs above, "Live History 4" tab active). Desktop 1440px, light theme, font Inter, white cards, 8px radius.
Top row, two cards side by side:
(1) "Right now": a green "Working" pill and text "since 13:58 (34 min)"; lines "Online · signed in as
ACC-PC-07\rahul"; a section "Start live view" with two radio cards "Standard · 10 FPS" (selected) and "High quality ·
15 FPS", and a primary blue button "Start live view" with a monitor icon; a small grey note "The employee sees a red
banner while the view is on."
(2) "Live view today": big number "42 min" of "500 min", a thin blue progress bar at 8%, and "458 min left today".
Below: card "Sessions" with a table: Requested, Admin, Video from, Ended, Duration, Quality, Status, Reason. Rows:
"14:05 · Asha Verma · 14:05:12 · 14:17:40 · 12m 28s · Standard · Ended (grey pill) · stopped by admin";
"11:20 · Vikram Singh · — · 11:21 · 0s · HQ · No video (amber pill) · video never started"; one row at top with a red
pulsing "Live" pill and "running".
Right side narrow card "Recent status changes": vertical list with small colored dots: "14:12 Idle → Working",
"13:58 Working → Idle", "13:40 Locked → Working", "13:00 Working → Locked".
Also show the disabled state of the Start button with helper text "Another live view is running: Asha Verma is
watching HR-PC-03".
```

### 9.4 Tab: Audit

- **Route:** `/devices/[id]?tab=audit`
- **Purpose:** every admin and agent action on this PC, for accountability.

**Layout**
- **Filter row:** action type (All, Assignment, Enable/Disable, Live view, Uninstall, Edit), admin, date range.
- **Audit table** (newest first, 50 per page):
  - when;
  - who (admin name or "agent@PC");
  - action (human label);
  - details (e.g. "Rahul Kumar → Priya Shah", "code created, valid 60 min");
  - IP.
- **Action labels:**

  | Stored action | Label |
  |---|---|
  | `device_reassign` | "Assigned employee" |
  | `device_disable` / `device_enable` | "Disabled" / "Enabled" |
  | `uninstall_code_created` | "Uninstall code created" |
  | `uninstall_code_rejected` | "Uninstall attempt refused" (red) |
  | `device_uninstall_authorized` | "Uninstalled (authorized)" |
  | `live_start` / `live_stop` | "Live view started" / "Live view stopped" |
  | `alert_acknowledge` | "Alert acknowledged" |
  | (new) `device_edit` | "Details edited" |
  | (new) `device_archive` | "Archived" |

**States:** "No admin actions on this PC yet"; loading; error.

**Data:** `listAudit(pool, { targetType: 'device', targetId: id, limit, before })` (**new** filters on the existing
`monitoring.audit_log`, section 11). The global `/audit` page stays, reachable from the user menu.

#### Stitch prompt: Device detail, Audit tab
```
Design the "Audit" tab content of a device detail page in the "Monitoring" admin panel (device header and tabs
above, "Audit" tab active). Desktop 1440px, light theme, font Inter, white card, 8px radius.
Filter row: selects "Action: All", "Admin: All", a date range "Last 30 days", and a "Reset" text button.
Table "Audit log" with columns When, Who, Action, Details, IP. Rows (newest first):
"07 Dec 14:11 · agent@ACC-PC-07 · Uninstalled (authorized) · Windows user ACC-PC-07\rahul · —";
"07 Dec 14:10 · Asha Verma · Uninstall code created · valid 60 min · 49.36.x.x";
"07 Dec 14:04 · agent@ACC-PC-07 · Uninstall attempt refused (red text with a shield icon) · wrong code · —";
"07 Dec 11:12 · Asha Verma · Assigned employee · Unassigned → Rahul Kumar (SAMARVEER/219) · 49.36.x.x";
"06 Dec 17:30 · Vikram Singh · Live view stopped · 12m 28s · 49.36.x.x".
Action column uses small neutral pills; the refused attempt is red. Pagination at the bottom "‹ 1 2 ›".
Empty state variant: "No admin actions on this PC yet".
```

### 9.5 Live view (full screen)

- **Route:** `/devices/[id]/live` (old `/live/[deviceId]` redirects here).
- **Purpose:** watch the PC's screen in real time. This is the existing WebRTC viewer, restyled.

**Layout**
- **Dark full-bleed page:**
  - **Top bar:**
    - back arrow "ACC-PC-07";
    - employee name;
    - red "LIVE" badge with a running timer;
    - quality selector (Standard / High quality, chosen before start);
    - connection info ("Direct" or "via AWS TURN relay");
    - **Stop** (red).
  - The video is centred with letterbox. The status overlay shows while connecting: "Connecting to the PC…",
    "Waiting for video…".
- **End states:**
  - stopped;
  - PC disconnected;
  - daily limit reached;
  - video never started (with "Try again").

**Data:** `startLiveSession`, `liveHeartbeat`, `stopLiveSession` (existing API routes `/api/live/*`).

#### Stitch prompt: Live view
```
Design a full-screen "Live view" page for the "Monitoring" admin panel, dark theme (#0F1216 background), font Inter.
Top bar (56px, #171B21): back arrow and "ACC-PC-07", grey "Rahul Kumar · Accounts", a red pill "● LIVE 12:28" with a
pulsing dot, a small grey chip "Standard · 10 FPS", a grey chip "Direct connection", and on the right a red "Stop"
button. Center: a 16:10 video area showing a Windows desktop with a spreadsheet, letterboxed, subtle 8px radius.
Bottom-left small translucent text "Shown to the employee as a red banner on their screen".
Variants: (1) connecting overlay: centered spinner with "Connecting to the PC…" over a dark blurred frame;
(2) ended state: centered card "Live view ended · 12m 28s · stopped by you" with buttons "Back to device" and
"Start again"; (3) error card "Video never started" with "Try again".
```

---

## 10. Page: Reports

- **Route:** `/reports?report=&period=&date=&from=&to=&employee=&department=&status=`
- **Purpose:** cross-PC and cross-employee reporting (working hours, productivity, daily activity), with Excel/PDF
  export and print. This page replaces cross-PC browsing in the old Activity and Screenshots pages.

**Layout**
1. **Page header:**
   - title "Reports";
   - subtitle "Working hours, productivity and daily activity, by IST day";
   - right: **Export Excel**, **Export PDF**, **Print**.
2. **Report type selector** as 3 cards/segmented control, each with a one-line description:
   - **Working hours**;
   - **Productivity**;
   - **Daily activity**.
3. **Filter bar:**
   - Period (Day, Week Mon–Sun, Month, Custom range up to 93 days) + date pickers;
   - Employee (searchable);
   - Department (designation);
   - Employee status (Active / All);
   - Reset.
4. **Summary strip:** the period label ("Week of 01–07 Dec 2026") and the filters described in words.
5. **Preview table:** sticky header, numeric columns right-aligned, subtotal rows (per department) and a total row.
   The preview is limited to 500 rows, with a note to export for more.

**States:**
- invalid range: "A report can cover at most 93 days";
- no data: "No activity in this period";
- loading: skeleton table;
- exports show a spinner on the button.

**Data:**

| Field | Source |
|---|---|
| Report spec (columns, rows, subtotals) | `buildReport(pool, params)` |
| Period | `resolvePeriod` |
| Filter options | `reportFilterOptions(pool)` |
| Exports | `/api/reports/export?format=xlsx\|pdf` |

### Stitch prompt: Reports
```
Design the "Reports" page of the "Monitoring" admin panel. Desktop 1440px, light theme, background #F7F8FA, font Inter,
white cards with 1px border #E3E6EB, 8px radius, tabular numbers.
Top: global nav (Reports active). Header: title "Reports", subtitle "Working hours, productivity and daily activity,
by IST day". Right: buttons "Export Excel" (with spreadsheet icon), "Export PDF", "Print".
Report type: three selectable cards in a row: "Working hours - time at work per employee per day" (selected, blue
border and soft blue background #E8EEFF), "Productivity - active share of working time", "Daily activity - first/last
activity and breaks".
Filter bar card: "Period" segmented control "Day | Week | Month | Custom" (Week selected) with a date field
"01 Dec – 07 Dec 2026"; selects "Employee: All", "Department: All", "Status: Active"; text button "Reset".
Summary line in grey: "Week of 01–07 Dec 2026 · all departments · active employees".
Table card: columns Employee, Emp. no, Department, Days, Working, Idle, Break, Productivity, First active (avg),
Last active (avg); 10 rows of realistic Indian names (e.g. "Rahul Kumar", "Priya Shah", "Imran Ali") with durations
like "41h 20m"; a light grey subtotal row "Accounts subtotal" and a bold "Total" row at the bottom; numbers
right-aligned. Footer note "Showing 10 of 64 rows · export for the full report".
Also show the error state: a red inline banner "A report can cover at most 93 days".
```

---

## 11. New backend work this design needs

These items are **not available today**. They're needed for parts of the design, so please confirm or drop each one.

| # | Needed for | Work |
|---|---|---|
| B1 | Tile screenshot, detail header | "Latest screenshot per device": one query (`DISTINCT ON (device_id)` over `monitoring.screenshots`) + signed URLs |
| B2 | Filters, sort, pagination | `listDevices` with `q`, status/state, OS, department, branch, tag, last-seen range, sort, `limit/offset` + total count |
| B3 | Description, display name, tags, Edit dialog | Migration: `devices.display_name`, `devices.description`, `devices.tags text[]` (or a tags table) + an audited `device_edit` action |
| B4 | **Delete** action | Proposed as **Archive**, not hard delete. Hard delete would erase history the reports and audit need. `devices.archived_at`: hidden from lists, token revoked, history kept. Audited. Needs a confirmed agent uninstall first |
| B5 | **Request screenshot** | A new heartbeat command `captureNow` (same channel as live view). The agent takes one screenshot within the next heartbeat (≤ 15 s). Only for assigned, online PCs. Rate-limited. Audited |
| B6 | Live History tab | `listLiveSessions` filtered by `deviceId` |
| B7 | Audit tab | `listAudit` filtered by `targetType/targetId`, action, admin, date, with paging |
| B8 | Activity tab | Per-device sessions and paged `activity_events` queries |
| B9 | Redirects | `/activity`, `/screenshots`, `/live` → `/devices`; `/live/[id]` → `/devices/[id]/live` |
| B10 | Preview privacy | Per-admin "Show screenshot previews" preference (cookie or table) |

---

## 12. Review checklist

**Navigation and structure**
- [ ] Top nav has exactly **Dashboard · Devices · Reports**; user menu holds "Audit log (all)" and "Sign out"
- [ ] OK to move Activity / Screenshots / Live history / Audit into Device detail tabs, with cross-PC views via Reports
- [ ] OK to keep the global Audit page in the user menu (not in the main nav)
- [ ] Alerts move to the Dashboard (panel + nav bell)

**Devices listing**
- [ ] Tile content and order: screenshot → name → description → employee → details → tags → ⋮
- [ ] Placeholder states (no screenshot, unassigned, offline, expired, disabled) are clear
- [ ] Filters: search, status, OS, department, branch, tag, last-seen range, sort, Reset
- [ ] Pagination: page sizes 12 / 24 / 48, default 24
- [ ] Privacy: previews blurred by default with a per-admin toggle (or always shown?)
- [ ] Actions menu items, and **Archive instead of Delete**

**Device detail**
- [ ] Header fields and primary actions (Live view, Request screenshot, Edit, ⋮)
- [ ] Tabs: Activity (default), Screenshots, Live History, Audit
- [ ] Activity: day timeline, totals, sessions, event log
- [ ] Screenshots: last 24 h, grouped by hour, lightbox, "Load older"
- [ ] Live History: "Right now" + start live view + usage + sessions + recent status changes
- [ ] Audit: per-PC actions with filters

**Visual design**
- [ ] Colour tokens, status colours, light/dark
- [ ] Typography (Inter, scale) and spacing (4 px base)
- [ ] Breakpoints: 4/3/2/1 columns; mobile filter sheet and nav drawer

**Backend items to approve (section 11)**
- [ ] B1 latest screenshot · [ ] B2 filtering/paging · [ ] B3 name/description/tags · [ ] B4 Archive
- [ ] B5 Request screenshot · [ ] B6–B8 per-device queries · [ ] B9 redirects · [ ] B10 preview preference

**Stitch designs to bring back**
- [ ] Top nav (desktop + mobile) · [ ] Sign in · [ ] Dashboard · [ ] Devices (+ mobile, loading, empty)
- [ ] Device detail header (+ unassigned) · [ ] Activity · [ ] Screenshots (+ lightbox) · [ ] Live History · [ ] Audit
- [ ] Live view (+ connecting/ended) · [ ] Reports (+ error)
