import { OFFLINE_AFTER_SECONDS, SHUTDOWN_AFTER_LOGOFF_SECONDS } from './presence.js';

/**
 * Live status per enabled device: its current employee and the state of its latest interval.
 *   status: active | idle | locked | logged_out | sleep | shutdown | online (no interval yet) | offline
 *           shutdown = a sleep that began within SHUTDOWN_AFTER_LOGOFF_SECONDS of a sign-out (Fast Startup)
 *   since:  when that state began (offline: last heartbeat)
 *   db_now: the database clock - measure "for how long" against it, not the web server's clock
 * Intervals are rebuilt within ~15 s of new events, so this lags reality by about that much.
 */
export async function liveStatus(pool) {
  // The two queries are independent: run together (each round trip is ~150 ms from the VPS to the database).
  const [{ rows: devices }, { rows: intervals }] = await Promise.all([pool.query(
    `SELECT d.id AS device_id, d.machine_name, d.last_seen, NOW() AS db_now,
            (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $1)) AS online,
            e.id AS employee_id, e.name AS employee_name, e.employee_no,
            CASE WHEN e.id IS NULL THEN 'Unassigned PCs' ELSE COALESCE(des.name, 'No designation') END AS department
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
      WHERE d.status <> 'disabled'
      ORDER BY e.name NULLS LAST, d.machine_name`,
    [OFFLINE_AFTER_SECONDS]
  ),
  // Intervals of each device's open (running) session, newest first.
  pool.query(
    `SELECT i.device_id, i.state, i.started_at, i.ended_at
       FROM monitoring.status_intervals i
       JOIN monitoring.sessions s ON s.id = i.session_id AND s.ended_at IS NULL
       JOIN monitoring.devices d ON d.id = i.device_id AND d.status <> 'disabled'
      ORDER BY i.device_id, i.ended_at DESC`
  )]);
  const byDevice = new Map();
  for (const iv of intervals) {
    if (!byDevice.has(iv.device_id)) byDevice.set(iv.device_id, []);
    byDevice.get(iv.device_id).push(iv);
  }
  return devices.map((r) => {
    if (!r.online) return { ...r, status: 'offline', since: r.last_seen };
    const ivs = byDevice.get(r.device_id);
    if (!ivs?.length) return { ...r, status: 'online', since: r.last_seen };
    // Walk back over contiguous pieces of the same state (pieces split at a re-mapping are one state).
    let since = ivs[0].started_at;
    let k = 1;
    for (; k < ivs.length; k += 1) {
      if (ivs[k].state !== ivs[0].state || ivs[k].ended_at.getTime() !== since.getTime()) break;
      since = ivs[k].started_at;
    }
    const before = ivs[k];
    const fastStartup = ivs[0].state === 'sleep' && before?.state === 'logged_out'
      && before.ended_at.getTime() === since.getTime()
      && since.getTime() - before.started_at.getTime() <= SHUTDOWN_AFTER_LOGOFF_SECONDS * 1000;
    return { ...r, status: fastStartup ? 'shutdown' : ivs[0].state, since };
  });
}

export const BREAK_STATES = new Set(['locked', 'logged_out']);

/**
 * Pure aggregation for the dashboard.
 * @param live   rows from liveStatus()
 * @param today  daily_summary rows for today (dailySummary(); need employee_id, designation, *_seconds)
 */
export function buildDashboard(live, today) {
  const blank = () => ({
    devices: 0, online: 0, offline: 0, working: 0, active: 0, idle: 0, onBreak: 0, asleep: 0,
    employees: new Set(), activeSeconds: 0, idleSeconds: 0, breakSeconds: 0, workingSeconds: 0,
  });
  const totals = blank();
  const depts = new Map();
  const dept = (name) => {
    const key = name || 'No designation';
    if (!depts.has(key)) depts.set(key, { name: key, ...blank() });
    return depts.get(key);
  };

  for (const r of live) {
    for (const t of [totals, dept(r.department)]) {
      t.devices += 1;
      if (r.employee_id) t.employees.add(r.employee_id);
      if (r.status === 'offline' || r.status === 'shutdown') { t.offline += 1; continue; } // shutting down: off in < 1 min
      t.online += 1;
      if (r.status === 'active' || r.status === 'online') { t.active += 1; t.working += 1; }
      else if (r.status === 'idle') { t.idle += 1; t.working += 1; }
      else if (BREAK_STATES.has(r.status)) t.onBreak += 1;
      else if (r.status === 'sleep') t.asleep += 1;
    }
  }
  for (const s of today) {
    for (const t of [totals, dept(s.designation)]) {
      t.activeSeconds += s.active_seconds;
      t.idleSeconds += s.idle_seconds;
      t.breakSeconds += s.break_seconds;
      t.workingSeconds += s.working_seconds;
    }
  }
  const finish = (t) => ({
    ...t,
    employees: t.employees.size,
    productivity: t.workingSeconds ? Math.round((t.activeSeconds * 1000) / t.workingSeconds) / 10 : null,
  });
  return {
    totals: finish(totals),
    departments: [...depts.values()].map(finish).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
