import { liveStatus } from './dashboard.js';
import { dayIntervals } from './activity.js';
import { listAlerts, listDevices } from './queries.js';
import { compareVersions, statusGroup, IDLE_ALERT_MINUTES, LOW_PRODUCTIVITY, PRODUCTIVITY_TARGET } from './overview.js';
import { istDay, istDayBounds } from './timeline.js';
import { HttpError } from './errors.js';
import { UUID_RE } from './validate.js';

/**
 * Devices section (redesign): the PC list (cards / table) and one PC's day. A PC's own time is all of it, whoever was
 * assigned; time while nobody was assigned is recorded too ("Unassigned PC") but counts for no employee.
 */

const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);
const latestAgent = (devices) => devices.filter((d) => d.agent_version && !d.uninstalled_at && d.status !== 'disabled')
  .map((d) => d.agent_version).sort(compareVersions).at(-1) ?? null;

/** "Windows 11 Pro 26H2 (build ...)" -> "Windows 11 Pro"; family "Windows 11". */
export function osFamily(v) {
  const m = /Windows\s+(\d+)\s*(Pro|Home|Enterprise|Education|IoT\s+Enterprise)?/i.exec(String(v || ''));
  return m ? { name: `Windows ${m[1]}${m[2] ? ` ${m[2].replace(/\s+/g, ' ')}` : ''}`, family: `Windows ${m[1]}` } : { name: v ? String(v).replace(/\s*\(.*$/, '') : '—', family: 'Other' };
}

/** Every PC (not archived) for the list: live state, employee, agent, alerts, latest screenshot key. */
export async function devicesList(pool) {
  const [rows, live, alerts, people] = await Promise.all([
    listDevices(pool),
    liveStatus(pool),
    listAlerts(pool, { needsAttention: true, limit: 1000 }),
    pool.query(
      `SELECT da.device_id, e.designation_id, e.branch_id FROM monitoring.device_assignments da
         JOIN public.employees e ON e.id = da.employee_id WHERE da.valid_to IS NULL`
    ).then((r) => new Map(r.rows.map((x) => [x.device_id, x]))),
  ]);
  const now = live[0]?.db_now ? new Date(live[0].db_now) : new Date();
  const liveBy = new Map(live.map((l) => [l.device_id, l]));
  const latest = latestAgent(rows);
  const list = rows.map((d) => {
    const l = liveBy.get(d.id);
    const own = alerts.filter((a) => a.device_id === d.id);
    const notReporting = own.some((a) => a.kind === 'agent_offline');
    const disabled = d.status === 'disabled';
    const online = d.status === 'online';
    const group = disabled ? 'disabled' : !online ? 'offline' : d.employee_id ? statusGroup(l?.status) : 'online';
    const outdated = Boolean(latest && d.agent_version && !d.uninstalled_at && compareVersions(d.agent_version, latest) < 0);
    const p = people.get(d.id);
    return {
      id: d.id, pcName: d.machine_name, os: osFamily(d.os_version), agentVersion: d.agent_version, outdated, latestAgent: latest,
      employeeId: d.employee_id, employeeName: d.employee_name, employeeNo: d.employee_no, department: d.designation,
      designationId: p?.designation_id ?? null, branch: d.branch, branchId: p?.branch_id ?? null,
      online, disabled, uninstalled: Boolean(d.uninstalled_at), group, state: l?.status ?? null,
      since: online ? (l?.since ?? d.last_seen) : d.last_seen, lastSeen: d.last_seen,
      notReporting, stopped: own.some((a) => a.kind === 'agent_stopped'), alertIds: own.map((a) => a.id),
      needsSetup: !disabled && (!d.employee_id || outdated),
      location: d.location, tags: d.tags ?? [], registeredAt: d.registered_at, windowsUser: d.windows_user,
      shotKey: d.last_shot_key, shotAt: d.last_shot_at, screenshotCount: d.screenshot_count ?? 0,
    };
  });
  return { now, list, latestAgent: latest };
}

/** Merge touching pieces of the same state (and the same employee). */
function merge(list) {
  const out = [];
  for (const i of list) {
    const last = out.at(-1);
    if (last && last.state === i.state && last.employeeId === i.employeeId && Math.abs(last.end - i.start) < 1000) last.end = i.end;
    else out.push({ ...i });
  }
  return out;
}

/** One PC's day: device, assignee, live status, totals (incl. unassigned time), periods, sessions, alerts, attention. */
export async function deviceDay(pool, deviceId, day) {
  if (!UUID_RE.test(String(deviceId))) throw new HttpError(404, 'Device not found');
  const today = istDay(Date.now());
  const [from, to] = istDayBounds(day);
  const [[d], live, alerts, all] = await Promise.all([
    listDevices(pool, { deviceId }),
    liveStatus(pool),
    pool.query(
      `SELECT id, kind, message, raised_at, resolved_at, acknowledged_at, acknowledged_by FROM monitoring.alerts
        WHERE device_id = $1 ORDER BY raised_at DESC LIMIT 200`, [deviceId]
    ).then((r) => r.rows),
    listDevices(pool),
  ]);
  if (!d) throw new HttpError(404, 'Device not found');
  const dbNow = live[0]?.db_now ? new Date(live[0].db_now) : new Date();
  const l = live.find((x) => x.device_id === deviceId);
  const latest = latestAgent(all);
  const [emp, intervals, sessions, shots] = await Promise.all([
    d.employee_id ? pool.query(
      `SELECT e.id, e.name, e.employee_no, des.name AS designation, b.name AS branch FROM public.employees e
         LEFT JOIN public.designations des ON des.id = e.designation_id LEFT JOIN public.branches b ON b.id = e.branch_id WHERE e.id = $1`,
      [d.employee_id]
    ).then((r) => r.rows[0] ?? null) : null,
    dayIntervals(pool, { day, deviceIds: [deviceId] }),
    pool.query(
      `SELECT id, started_at, ended_at, end_reason FROM monitoring.sessions
        WHERE device_id = $1 AND started_at < $3 AND COALESCE(ended_at, NOW()) > $2 ORDER BY started_at`,
      [deviceId, from, to]
    ).then((r) => r.rows),
    pool.query(
      `SELECT COUNT(*)::int AS n, MAX(captured_at) AS last FROM monitoring.screenshots WHERE device_id = $1 AND captured_at >= NOW() - INTERVAL '24 hours'`,
      [deviceId]
    ).then((r) => r.rows[0]),
  ]);
  const periods = merge(intervals.map((i) => ({ state: i.state, employeeId: i.employee_id, start: new Date(i.started_at), end: new Date(i.ended_at) })));
  const t = { active: 0, idle: 0, locked: 0, loggedOut: 0, sleep: 0, unassigned: 0, firstActive: null, lastActive: null };
  for (const p of periods) {
    const sec = (p.end - p.start) / 1000;
    const key = { active: 'active', idle: 'idle', locked: 'locked', logged_out: 'loggedOut', sleep: 'sleep' }[p.state];
    if (key) t[key] += sec;
    if (!p.employeeId) t.unassigned += sec;
    if (p.state === 'active' || p.state === 'idle') {
      t.firstActive = t.firstActive ?? p.start;
      t.lastActive = p.end;
    }
  }
  t.working = t.active + t.idle;
  t.break = t.locked + t.loggedOut;
  t.productivity = pct(t.active, t.working);

  const group = d.status === 'disabled' ? 'disabled' : d.status !== 'online' ? 'offline' : d.employee_id ? statusGroup(l?.status) : 'online';
  const open = alerts.filter((a) => !a.resolved_at && !a.acknowledged_at);
  const outdated = Boolean(latest && d.agent_version && !d.uninstalled_at && compareVersions(d.agent_version, latest) < 0);
  const attention = [];
  if (d.status === 'disabled') attention.push({ kind: 'disabled' });
  if (!d.employee_id && d.status !== 'disabled') attention.push({ kind: 'unassigned' });
  if (alerts.some((a) => a.kind === 'agent_offline' && !a.resolved_at)) attention.push({ kind: 'not_reporting', since: d.last_seen });
  if (alerts.some((a) => a.kind === 'agent_stopped' && !a.resolved_at)) attention.push({ kind: 'stopped' });
  if (day === today && d.employee_id && group === 'idle' && l?.since && dbNow - new Date(l.since) >= IDLE_ALERT_MINUTES * 60000) {
    attention.push({ kind: 'idle', since: l.since, limitMinutes: IDLE_ALERT_MINUTES });
  }
  if (day === today && d.employee_id && t.working >= 30 * 60 && t.productivity !== null && t.productivity < LOW_PRODUCTIVITY) {
    attention.push({ kind: 'low_productivity', productivity: t.productivity, limit: LOW_PRODUCTIVITY });
  }
  if (outdated) attention.push({ kind: 'update', version: d.agent_version, latest });

  return {
    now: dbNow, today, day, dayStart: from, dayEnd: to,
    device: {
      id: d.id, pcName: d.machine_name, os: osFamily(d.os_version), osVersion: d.os_version, agentVersion: d.agent_version, latestAgent: latest, outdated,
      windowsUser: d.windows_user, location: d.location, tags: d.tags ?? [], registeredAt: d.registered_at, lastSeen: d.last_seen,
      online: d.status === 'online', disabled: d.status === 'disabled', uninstalled: Boolean(d.uninstalled_at), stopReason: d.stop_reason,
      employeeId: d.employee_id,
    },
    employee: emp && { id: emp.id, name: emp.name, employeeNo: emp.employee_no, department: emp.designation, branch: emp.branch },
    status: { group, state: l?.status ?? (d.status === 'online' ? 'online' : 'offline'), since: d.status === 'online' ? (l?.since ?? d.last_seen) : d.last_seen },
    totals: t, periods, sessions, screenshots: { count: shots.n, last: shots.last },
    alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, raisedAt: a.raised_at, resolvedAt: a.resolved_at, acknowledgedAt: a.acknowledged_at, acknowledgedBy: a.acknowledged_by })),
    openAlertIds: open.map((a) => a.id), attention,
    productivityTarget: PRODUCTIVITY_TARGET, idleLimitMinutes: IDLE_ALERT_MINUTES,
  };
}

/**
 * Device info tab: the PC's assignment history (newest first, ending with "Registered") and health numbers.
 * Each assignment says how it ended: the employee moved to another PC, the PC went to someone else, or an admin
 * unassigned it (with their note); who did what comes from the audit log.
 */
export async function deviceHistory(pool, deviceId) {
  if (!UUID_RE.test(String(deviceId))) throw new HttpError(404, 'Device not found');
  const [{ rows: spans }, { rows: logs }, { rows: [dev] }, { rows: [stats] }] = await Promise.all([
    pool.query(
      `SELECT da.employee_id, da.valid_from, da.valid_to, da.assigned_by, e.name,
              (SELECT d2.machine_name FROM monitoring.device_assignments n JOIN monitoring.devices d2 ON d2.id = n.device_id
                WHERE n.employee_id = da.employee_id AND n.device_id <> da.device_id AND da.valid_to IS NOT NULL
                  AND n.valid_from BETWEEN da.valid_to - INTERVAL '5 minutes' AND da.valid_to + INTERVAL '5 minutes'
                ORDER BY n.valid_from LIMIT 1) AS moved_to
         FROM monitoring.device_assignments da JOIN public.employees e ON e.id = da.employee_id
        WHERE da.device_id = $1 ORDER BY da.valid_from DESC`,
      [deviceId]
    ),
    pool.query(
      `SELECT a.at, a.action, a.details, a.actor_username, e.name AS actor_name
         FROM monitoring.audit_log a LEFT JOIN public.employees e ON e.id = a.actor_employee_id
        WHERE a.target_type = 'device' AND a.target_id = $1 AND a.action IN ('device_reassign', 'device_unassign')`,
      [deviceId]
    ),
    pool.query(`SELECT registered_at FROM monitoring.devices WHERE id = $1`, [deviceId]),
    pool.query(
      `SELECT (SELECT MAX(captured_at) FROM monitoring.screenshots WHERE device_id = $1) AS last_shot,
              (SELECT COUNT(*)::int FROM monitoring.screenshots WHERE device_id = $1
                 AND captured_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')) AS shots_today,
              (SELECT started_at FROM monitoring.sessions WHERE device_id = $1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1) AS on_since`,
      [deviceId]
    ),
  ]);
  if (!dev) throw new HttpError(404, 'Device not found');
  const near = (at, actions) => logs.find((l) => actions.includes(l.action) && Math.abs(new Date(l.at) - new Date(at)) < 10000);
  const who = (l) => l?.actor_name ?? l?.actor_username ?? null;
  const items = spans.map((s) => {
    const a = near(s.valid_from, ['device_reassign']);
    const u = s.valid_to ? near(s.valid_to, ['device_unassign', 'device_reassign']) : null;
    let ended = null;
    if (s.valid_to) {
      if (s.moved_to) ended = { kind: 'moved', pcName: s.moved_to };
      else if (u?.action === 'device_reassign') ended = { kind: 'given', to: u.details?.to ?? null, by: who(u) };
      else if (u) ended = { kind: 'unassigned', by: who(u), note: u.details?.note ?? null };
      else ended = { kind: 'ended' };
    }
    return {
      kind: 'assignment', employeeId: s.employee_id, name: s.name, from: s.valid_from, to: s.valid_to,
      by: s.assigned_by === 'installer' ? 'the installer' : (who(a) ?? s.assigned_by), note: a?.details?.note ?? null, ended,
    };
  });
  // now unassigned: an open "Not assigned" stretch since the last assignment ended (or since registration)
  const last = items[0];
  const current = !last ? { from: dev.registered_at, by: null, note: null } : last.to ? {
    from: last.to, by: last.ended?.by ?? null, note: last.ended?.note ?? null,
  } : null;
  return {
    current, items,
    registeredAt: dev.registered_at,
    lastUsed: last && last.to ? { name: last.name, employeeId: last.employeeId, until: last.to } : null,
    health: { lastShot: stats.last_shot, shotsToday: stats.shots_today, onSince: stats.on_since },
  };
}
