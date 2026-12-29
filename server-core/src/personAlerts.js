import { withTransaction } from './db.js';
import { audit } from './admin.js';
import { loadEmployeeDays } from './performance.js';
import { LOW_PRODUCTIVITY, LOW_PRODUCTIVITY_MIN_WORK, LOW_PRODUCTIVITY_TODAY_MIN_WORK } from './overview.js';
import { istDay, istDayBounds } from './timeline.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { UUID_RE } from './validate.js';

/**
 * A person's alerts, audit log and assignment history (People -> employee -> Devices / Alerts & audit).
 *
 * Person alerts are worked out from the activity data each time (rules below); only acknowledgements are stored
 * (monitoring.person_alert_acks). PC alerts (stopped reporting / agent stopped) are the stored monitoring.alerts of
 * the person's PCs. Rules (user decisions, Dec 2026), on work days (Mon-Sat, not a holiday, monitored by then):
 *   late_start  first activity after LATE_AFTER (09:30)
 *   left_early  last activity before DAY_END (18:00), finished days only
 *   absent      no activity at all, finished days only
 *   idle        an idle stretch of IDLE_ALERT_MINUTES (30) or more, any day
 *   low_prod    productivity below 50% with at least 30 min at work (today: at least 2 h so far)
 *   (late_start is skipped on the first monitored day when monitoring began after LATE_AFTER)
 */

export function dayEndMinutes(env = process.env) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(env.DAY_END || '18:00');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 18 * 60;
}
const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);
const checkId = (v) => {
  if (!UUID_RE.test(String(v))) throw new HttpError(404, 'Employee not found');
  return String(v).toLowerCase();
};
const KEY_RE = /^(late|early|absent|lowprod):\d{4}-\d{2}-\d{2}$|^idle:\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

/** The person's PCs (every PC they ever had) with names. */
async function personDevices(pool, employeeId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT d.id, d.machine_name FROM monitoring.device_assignments da JOIN monitoring.devices d ON d.id = da.device_id
      WHERE da.employee_id = $1`,
    [employeeId]
  );
  return rows;
}

/** Alerts raised for the person between two IST days (inclusive), newest first. */
export async function personAlerts(pool, employeeId, { from, to }, { env = process.env } = {}) {
  employeeId = checkId(employeeId);
  const days = await loadEmployeeDays(pool, employeeId, from, to, { env });
  const devices = await personDevices(pool, employeeId);
  const pcName = new Map(devices.map((d) => [d.id, d.machine_name]));
  const [rangeStart] = istDayBounds(from);
  const [, rangeEnd] = istDayBounds(to);
  const [acks, stored] = await Promise.all([
    pool.query(`SELECT alert_key, acknowledged_at, acknowledged_by, acknowledged_name, note FROM monitoring.person_alert_acks WHERE employee_id = $1`, [employeeId])
      .then((r) => new Map(r.rows.map((a) => [a.alert_key, { at: a.acknowledged_at, by: a.acknowledged_name || a.acknowledged_by, note: a.note }])))
      .catch((err) => { if (err.code === '42P01') return new Map(); throw err; }), // migration 010 not applied yet
    devices.length ? pool.query(
      `SELECT a.id, a.kind, a.raised_at, a.resolved_at, a.acknowledged_at, a.acknowledged_by, a.device_id, d.last_seen
         FROM monitoring.alerts a JOIN monitoring.devices d ON d.id = a.device_id
        WHERE a.device_id = ANY($1::uuid[]) AND a.raised_at >= $2 AND a.raised_at < $3
          AND EXISTS (SELECT 1 FROM monitoring.device_assignments da WHERE da.device_id = a.device_id AND da.employee_id = $4
                       AND a.raised_at >= da.valid_from AND a.raised_at < COALESCE(da.valid_to, 'infinity'))
        ORDER BY a.raised_at DESC LIMIT 500`,
      [devices.map((d) => d.id), rangeStart, rangeEnd, employeeId]
    ).then((r) => r.rows) : [],
  ]);

  const dayEnd = dayEndMinutes(env);
  const out = [];
  const add = (a) => {
    const ack = acks.get(a.key) ?? null;
    out.push({ ...a, source: 'person', ack, open: !ack });
  };
  for (const day of days.daysIn(from, to)) {
    if (day > days.today) break;
    const d = days.dayOf(day);
    const work = days.isWorkDay(day);
    const finished = day < days.today;
    if (work && finished && d.working === 0) add({ key: `absent:${day}`, kind: 'absent', day, at: null, tone: 'danger' });
    if (work && d.working > 0 && days.late(d)) add({ key: `late:${day}`, kind: 'late_start', day, at: new Date(d.first), firstMin: d.firstMin, limitMin: days.lateMin, tone: 'warning' });
    if (work && finished && d.working > 0 && d.lastMin !== null && d.lastMin < dayEnd) {
      add({ key: `early:${day}`, kind: 'left_early', day, at: new Date(d.last), lastMin: d.lastMin, dayEndMin: dayEnd, tone: 'warning' });
    }
    for (const x of d.idleStretches ?? []) {
      const ongoing = day === days.today && days.now - x.end.getTime() < 90000;
      add({ key: `idle:${x.start.toISOString()}`, kind: 'idle', day, at: x.start, sec: ongoing ? (days.now - x.start.getTime()) / 1000 : x.sec,
        ongoing, limitMin: days.limitSec / 60, pcName: pcName.get(x.deviceId) ?? null, tone: 'warning' });
    }
    const p = pct(d.active, d.working);
    // Today: only after 2 h at work (an hour of partial data said little and raised alerts all morning). Finished days: 30 min.
    if (d.working >= (day === days.today ? LOW_PRODUCTIVITY_TODAY_MIN_WORK : LOW_PRODUCTIVITY_MIN_WORK) && p !== null && p < LOW_PRODUCTIVITY) {
      add({ key: `lowprod:${day}`, kind: 'low_productivity', day, at: day === days.today ? new Date(days.now) : new Date(d.last),
        productivity: p, working: d.working, limit: LOW_PRODUCTIVITY, today: day === days.today, tone: 'danger' });
    }
  }
  for (const a of stored) {
    out.push({
      key: `pc:${a.id}`, source: 'device', alertId: a.id, kind: a.kind, day: istDay(new Date(a.raised_at).getTime()), at: a.raised_at,
      pcName: pcName.get(a.device_id) ?? null, deviceId: a.device_id, resolvedAt: a.resolved_at, lastSeen: a.last_seen,
      tone: 'danger', ack: a.acknowledged_at ? { at: a.acknowledged_at, by: a.acknowledged_by, note: null } : null,
      open: !a.acknowledged_at && !a.resolved_at,
    });
  }
  const time = (a) => (a.at ? new Date(a.at).getTime() : istDayBounds(a.day)[0].getTime());
  out.sort((a, b) => time(b) - time(a));
  return { alerts: out, open: out.filter((a) => a.open).length, now: new Date(days.now), today: days.today };
}

/** Acknowledge one worked-out person alert (once), with an optional note; audited on the employee. */
export async function acknowledgePersonAlert(pool, employeeId, key, note, actor) {
  employeeId = checkId(employeeId);
  if (!KEY_RE.test(String(key))) throw badRequest('Unknown alert');
  const text = String(note ?? '').trim().slice(0, 500) || null;
  return withTransaction(pool, async (db) => {
    const emp = await db.query('SELECT name FROM public.employees WHERE id = $1', [employeeId]);
    if (!emp.rowCount) throw notFound('Employee not found');
    const res = await db.query(
      `INSERT INTO monitoring.person_alert_acks (employee_id, alert_key, acknowledged_by, acknowledged_name, note)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (employee_id, alert_key) DO NOTHING`,
      [employeeId, key, actor?.username ?? null, actor?.name ?? null, text]
    );
    if (!res.rowCount) return { changed: false };
    await audit(db, actor, 'person_alert_acknowledge', {
      targetType: 'employee', targetId: employeeId, details: { employee: emp.rows[0].name, alert: key, note: text },
    });
    return { changed: true };
  });
}

/**
 * Admin actions on the person's record between two moments: on their PCs while assigned to them (live view,
 * screenshots, edits, assignment changes, uninstall codes ...) and on the person themselves (alert acknowledgements).
 */
export async function personAudit(pool, employeeId, { from, to, limit = 1000 } = {}) {
  employeeId = checkId(employeeId);
  const { rows } = await pool.query(
    `SELECT a.*, e.name AS actor_name, d.machine_name
       FROM monitoring.audit_log a
       LEFT JOIN public.employees e ON e.id = a.actor_employee_id
       LEFT JOIN monitoring.devices d ON a.target_type = 'device' AND d.id = a.target_id
      WHERE a.at >= $2 AND a.at < $3
        AND ((a.target_type = 'employee' AND a.target_id = $1)
          OR (a.action = 'report_export' AND a.details->'filters'->>'employeeId' = $1::text)
          OR (a.target_type = 'device' AND EXISTS (
                SELECT 1 FROM monitoring.device_assignments da WHERE da.device_id = a.target_id AND da.employee_id = $1
                   AND a.at >= da.valid_from - INTERVAL '1 minute' AND a.at <= COALESCE(da.valid_to, 'infinity') + INTERVAL '1 minute')))
      ORDER BY a.at DESC LIMIT $4`,
    [employeeId, from, to, Math.min(limit, 2000)]
  );
  return rows;
}

/**
 * Assignment history, newest first: "Assigned <PC>" / "Unassigned <PC>" with who did it and their note, from the
 * assignment rows and the matching audit entries (an installer assignment has no audit entry).
 */
export async function assignmentHistory(pool, employeeId) {
  employeeId = checkId(employeeId);
  const [{ rows: spans }, { rows: logs }] = await Promise.all([
    pool.query(
      `SELECT da.device_id, da.valid_from, da.valid_to, da.assigned_by, d.machine_name, d.uninstalled_at, d.archived_at
         FROM monitoring.device_assignments da JOIN monitoring.devices d ON d.id = da.device_id
        WHERE da.employee_id = $1`,
      [employeeId]
    ),
    pool.query(
      `SELECT a.at, a.action, a.target_id, a.details, a.actor_username, e.name AS actor_name
         FROM monitoring.audit_log a LEFT JOIN public.employees e ON e.id = a.actor_employee_id
        WHERE a.action IN ('device_reassign', 'device_unassign', 'device_uninstall_authorized', 'device_archive', 'device_restore') AND a.target_type = 'device'
          AND a.target_id IN (SELECT device_id FROM monitoring.device_assignments WHERE employee_id = $1)`,
      [employeeId]
    ),
  ]);
  const near = (deviceId, at, actions) => logs.find((l) => l.target_id === deviceId && actions.includes(l.action)
    && Math.abs(new Date(l.at) - new Date(at)) < 10000);
  const who = (l) => l?.actor_name ?? l?.actor_username ?? null;
  const out = [];
  for (const s of spans) {
    const a = near(s.device_id, s.valid_from, ['device_reassign']);
    out.push({
      kind: 'assigned', at: s.valid_from, pcName: s.machine_name, deviceId: s.device_id,
      by: s.assigned_by === 'installer' ? 'the installer' : (who(a) ?? s.assigned_by), note: a?.details?.note ?? null,
      from: a?.details?.from ?? null,
    });
    if (s.valid_to) {
      const u = near(s.device_id, s.valid_to, ['device_unassign', 'device_reassign']);
      out.push({
        kind: 'unassigned', at: s.valid_to, pcName: s.machine_name, deviceId: s.device_id,
        by: who(u), note: u?.details?.note ?? null, to: u?.action === 'device_reassign' ? u.details?.to ?? null : null,
      });
    }
  }
  return out.sort((x, y) => new Date(y.at) - new Date(x.at));
}

/**
 * A PC's alerts between two IST days, the same rules as personAlerts(): for everyone who was assigned to the PC in
 * that time (only the days they had it), plus the PC's own alerts, also while nobody was assigned. Idle and PC alerts
 * are only this PC's; acknowledging one is the same acknowledgement as on that person's page.
 */
export async function deviceAlerts(pool, deviceId, { from, to }, opts = {}) {
  if (!UUID_RE.test(String(deviceId))) throw new HttpError(404, 'Device not found');
  const [rangeStart] = istDayBounds(from);
  const [, rangeEnd] = istDayBounds(to);
  const { rows: spans } = await pool.query(
    `SELECT da.employee_id, e.name, da.valid_from, da.valid_to, d.machine_name
       FROM monitoring.device_assignments da JOIN public.employees e ON e.id = da.employee_id JOIN monitoring.devices d ON d.id = da.device_id
      WHERE da.device_id = $1 AND da.valid_from < $3 AND COALESCE(da.valid_to, 'infinity') > $2 ORDER BY da.valid_from`,
    [deviceId, rangeStart, rangeEnd]
  );
  const today = istDay(Date.now());
  const out = new Map();
  let now = new Date();
  for (const s of spans) {
    const f = istDay(new Date(s.valid_from).getTime()) > from ? istDay(new Date(s.valid_from).getTime()) : from;
    const lastDay = s.valid_to ? istDay(new Date(s.valid_to).getTime()) : today;
    const t = lastDay < to ? lastDay : to;
    if (f > t) continue;
    const r = await personAlerts(pool, s.employee_id, { from: f, to: t }, opts);
    now = r.now;
    for (const a of r.alerts) {
      if (a.source === 'device' && a.deviceId !== deviceId) continue;
      if (a.kind === 'idle' && a.pcName !== s.machine_name) continue;
      out.set(`${s.employee_id}|${a.key}`, { ...a, employeeId: s.employee_id, employeeName: s.name });
    }
  }
  // the PC's own alerts (also when nobody was assigned)
  const { rows: stored } = await pool.query(
    `SELECT a.id, a.kind, a.raised_at, a.resolved_at, a.acknowledged_at, a.acknowledged_by, d.machine_name
       FROM monitoring.alerts a JOIN monitoring.devices d ON d.id = a.device_id
      WHERE a.device_id = $1 AND a.raised_at >= $2 AND a.raised_at < $3`,
    [deviceId, rangeStart, rangeEnd]
  );
  const have = new Set([...out.values()].filter((a) => a.alertId).map((a) => a.alertId));
  for (const a of stored) {
    if (have.has(a.id)) continue;
    out.set(`pc:${a.id}`, {
      key: `pc:${a.id}`, source: 'device', alertId: a.id, kind: a.kind, day: istDay(new Date(a.raised_at).getTime()), at: a.raised_at,
      pcName: a.machine_name, deviceId, resolvedAt: a.resolved_at, tone: 'danger',
      ack: a.acknowledged_at ? { at: a.acknowledged_at, by: a.acknowledged_by, note: null } : null, open: !a.acknowledged_at && !a.resolved_at,
    });
  }
  const list = [...out.values()];
  const time = (a) => (a.at ? new Date(a.at).getTime() : istDayBounds(a.day)[0].getTime());
  list.sort((a, b) => time(b) - time(a));
  return { alerts: list, open: list.filter((a) => a.open).length, now, today };
}

/**
 * Every alert between two IST days (Alerts page): each monitored person's alerts (personAlerts: rules + their PCs'
 * alerts while assigned) and the alerts of PCs raised while nobody was assigned. Newest first.
 */
export async function allAlerts(pool, { from, to }, opts = {}) {
  const [rangeStart] = istDayBounds(from);
  const [, rangeEnd] = istDayBounds(to);
  const { rows: people } = await pool.query(
    `SELECT DISTINCT e.id, e.name, e.employee_no, des.name AS designation
       FROM monitoring.device_assignments da JOIN monitoring.devices d ON d.id = da.device_id
       JOIN public.employees e ON e.id = da.employee_id LEFT JOIN public.designations des ON des.id = e.designation_id
      WHERE da.valid_from < $2 AND LEAST(COALESCE(da.valid_to, 'infinity'), COALESCE(d.archived_at, 'infinity')) > $1`,
    [rangeStart, rangeEnd]
  );
  const out = [];
  let now = new Date(); const today = istDay(Date.now());
  for (const p of people) {
    try {
      const r = await personAlerts(pool, p.id, { from, to }, opts);
      now = r.now;
      for (const a of r.alerts) out.push({ ...a, employeeId: p.id, employeeName: p.name, employeeNo: p.employee_no, department: p.designation });
    } catch (err) {
      if (err.statusCode !== 404) throw err; // never monitored before this period
    }
  }
  // PC alerts raised while nobody was assigned to the PC
  const { rows: stored } = await pool.query(
    `SELECT a.id, a.kind, a.raised_at, a.resolved_at, a.acknowledged_at, a.acknowledged_by, a.device_id, d.machine_name
       FROM monitoring.alerts a JOIN monitoring.devices d ON d.id = a.device_id
      WHERE a.raised_at >= $1 AND a.raised_at < $2 AND d.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM monitoring.device_assignments da WHERE da.device_id = a.device_id
                         AND a.raised_at >= da.valid_from AND a.raised_at < COALESCE(da.valid_to, 'infinity'))`,
    [rangeStart, rangeEnd]
  );
  for (const a of stored) {
    out.push({
      key: `pc:${a.id}`, source: 'device', alertId: a.id, kind: a.kind, day: istDay(new Date(a.raised_at).getTime()), at: a.raised_at,
      pcName: a.machine_name, deviceId: a.device_id, resolvedAt: a.resolved_at, tone: 'danger',
      ack: a.acknowledged_at ? { at: a.acknowledged_at, by: a.acknowledged_by, note: null } : null, open: !a.acknowledged_at && !a.resolved_at,
    });
  }
  const time = (a) => (a.at ? new Date(a.at).getTime() : istDayBounds(a.day)[0].getTime());
  out.sort((a, b) => time(b) - time(a));
  return { alerts: out, open: out.filter((a) => a.open).length, now, today };
}

let badge = { at: 0, value: 0 };
/** Sidebar badge: open alerts of the last 7 days (cached 60 s; the Alerts page uses the same rules). */
export async function openAlertsCount(pool) {
  if (Date.now() - badge.at < 60000) return badge.value;
  const today = istDay(Date.now());
  const from = istDay(Date.now() - 6 * 86400000);
  const r = await allAlerts(pool, { from, to: today });
  badge = { at: Date.now(), value: r.open };
  return r.open;
}
export function forgetAlertsCount() { badge = { at: 0, value: 0 }; }
