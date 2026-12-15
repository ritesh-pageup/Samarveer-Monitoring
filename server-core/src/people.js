import { liveStatus } from './dashboard.js';
import { dayIntervals } from './activity.js';
import { listAlerts, listDevices } from './queries.js';
import { compareVersions, statusGroup, IDLE_ALERT_MINUTES, LOW_PRODUCTIVITY, PRODUCTIVITY_TARGET } from './overview.js';
import { istDay, istDayBounds } from './timeline.js';
import { HttpError } from './errors.js';
import { UUID_RE } from './validate.js';

/**
 * People section: every employee who has or had a monitored PC (never-monitored HRMS staff are not listed),
 * with their live status, PC, period totals and today's timeline; and one employee's day in detail.
 */

const GROUP_RANK = { working: 0, idle: 1, break: 2, offline: 3 };
const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);

/** The newest agent version among PCs still in use (for "Agent update needed"). */
const latestAgent = (devices) => devices.filter((d) => d.agent_version && !d.uninstalled_at && d.status !== 'disabled')
  .map((d) => d.agent_version).sort(compareVersions).at(-1) ?? null;

/** What the People list / detail says about a PC: Running, Not reporting, Agent update needed, Last seen ... */
function pcState(d, alerts, latest) {
  if (!d) return { kind: 'none' };
  if (alerts.some((a) => a.device_id === d.id && a.kind === 'agent_offline')) return { kind: 'not_reporting' };
  if (alerts.some((a) => a.device_id === d.id && a.kind === 'agent_stopped')) return { kind: 'stopped' };
  if (latest && d.agent_version && compareVersions(d.agent_version, latest) < 0) return { kind: 'update', version: d.agent_version, latest };
  if (d.status !== 'online') return { kind: 'offline', lastSeen: d.last_seen };
  return { kind: 'running' };
}

/** Best (most present) live state among an employee's current PCs. */
function bestLive(deviceIds, liveByDevice) {
  let best = null;
  for (const id of deviceIds) {
    const l = liveByDevice.get(id);
    if (!l) continue;
    const group = statusGroup(l.status);
    if (!best || GROUP_RANK[group] < GROUP_RANK[best.group]) best = { group, state: l.status, since: l.since, deviceId: id, lastSeen: l.last_seen };
  }
  return best;
}

/** @param period { from, to } IST days */
export async function peopleList(pool, { period }) {
  const today = istDay(Date.now());
  const [scope, live, devices, alerts, branches, designations] = await Promise.all([
    pool.query(
      `SELECT e.id, e.name, e.employee_no, e.is_active, e.designation_id, des.name AS designation, e.branch_id, b.name AS branch,
              COALESCE(array_agg(DISTINCT d.id) FILTER (WHERE da.valid_to IS NULL AND d.archived_at IS NULL
                AND d.status <> 'disabled' AND d.uninstalled_at IS NULL), '{}') AS device_ids,
              MAX(COALESCE(da.valid_to, NOW())) AS last_assigned
         FROM monitoring.device_assignments da
         JOIN monitoring.devices d ON d.id = da.device_id
         JOIN public.employees e ON e.id = da.employee_id
         LEFT JOIN public.designations des ON des.id = e.designation_id
         LEFT JOIN public.branches b ON b.id = e.branch_id
        GROUP BY e.id, des.name, b.name
        ORDER BY e.name`
    ).then((r) => r.rows),
    liveStatus(pool),
    listDevices(pool),
    listAlerts(pool, { needsAttention: true, limit: 500 }),
    pool.query(`SELECT id, name FROM public.branches ORDER BY name`).then((r) => r.rows),
    pool.query(`SELECT id, name FROM public.designations ORDER BY name`).then((r) => r.rows),
  ]);
  const dbNow = live[0]?.db_now ? new Date(live[0].db_now) : new Date();
  const liveByDevice = new Map(live.map((l) => [l.device_id, l]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const latest = latestAgent(devices);
  const ids = scope.map((e) => e.id);
  const deviceIds = scope.flatMap((e) => e.device_ids);

  const [totals, intervals] = await Promise.all([
    ids.length ? pool.query(
      `SELECT employee_id, SUM(active_seconds)::int AS active, SUM(idle_seconds)::int AS idle,
              SUM(break_seconds)::int AS brk, SUM(working_seconds)::int AS working,
              (COUNT(DISTINCT day) FILTER (WHERE working_seconds > 0))::int AS days,
              MIN(first_active_at) FILTER (WHERE day = $3::date) AS first_today
         FROM monitoring.daily_summary
        WHERE day BETWEEN $1::date AND $2::date AND employee_id = ANY($4::uuid[])
        GROUP BY employee_id`,
      [period.from, period.to, today, ids]
    ).then((r) => new Map(r.rows.map((x) => [x.employee_id, x]))) : new Map(),
    dayIntervals(pool, { day: today, deviceIds }),
  ]);

  const people = scope.map((e) => {
    const best = bestLive(e.device_ids, liveByDevice);
    const pcId = best?.deviceId ?? e.device_ids[0] ?? null;
    const pc = pcId ? deviceById.get(pcId) : null;
    const t = totals.get(e.id) ?? { active: 0, idle: 0, brk: 0, working: 0, days: 0, first_today: null };
    const timeline = intervals.filter((i) => i.employee_id === e.id)
      .map((i) => ({ state: i.state, group: statusGroup(i.state), start: new Date(i.started_at), end: new Date(i.ended_at) }));
    const inToday = timeline.some((s) => s.group === 'working' || s.group === 'idle');
    const pcInfo = pcState(pc, alerts, latest);
    const group = best?.group ?? 'offline';
    return {
      id: e.id, name: e.name, employeeNo: e.employee_no, isActive: e.is_active,
      designationId: e.designation_id, department: e.designation, branchId: e.branch_id, branch: e.branch,
      group, state: best?.state ?? 'offline', since: best?.since ?? null, lastSeen: best?.lastSeen ?? pc?.last_seen ?? null,
      notReporting: group === 'offline' && (pcInfo.kind === 'not_reporting' || inToday),
      pc: pc ? { id: pc.id, name: pc.machine_name, ...pcInfo } : null,
      inToday, active: t.active, idle: t.idle, break: t.brk, working: t.working, days: t.days,
      firstToday: t.first_today, productivity: pct(t.active, t.working), timeline,
    };
  });

  // filter options: only departments / branches that occur in the list
  const has = (key) => new Set(people.map((p) => p[key]).filter(Boolean));
  const deptIds = has('designationId');
  const branchIds = has('branchId');
  return {
    now: dbNow, today, period, people, latestAgent: latest,
    departments: designations.filter((d) => deptIds.has(d.id)), hasNoDepartment: people.some((p) => !p.designationId),
    branches: branches.filter((b) => branchIds.has(b.id)), hasNoBranch: people.some((p) => !p.branchId),
  };
}

/** Merge touching pieces of the same state (intervals are split at re-mapping and day boundaries). */
function mergeIntervals(list) {
  const out = [];
  for (const i of list) {
    const last = out.at(-1);
    if (last && last.state === i.state && last.deviceId === i.deviceId && Math.abs(last.end - i.start) < 1000) last.end = i.end;
    else out.push({ ...i });
  }
  return out;
}

/**
 * One employee's day: profile, PCs, live status, the day's totals, timeline, activity periods, sessions,
 * screenshots count, alerts and things that need attention.
 */
export async function employeeDay(pool, employeeId, day) {
  if (!UUID_RE.test(String(employeeId))) throw new HttpError(404, 'Employee not found');
  const today = istDay(Date.now());
  const [from, to] = istDayBounds(day);
  const { rows: [emp] } = await pool.query(
    `SELECT e.id, e.name, e.employee_no, e.title, e.is_active, e.designation_id, des.name AS designation, b.name AS branch
       FROM public.employees e
       LEFT JOIN public.designations des ON des.id = e.designation_id
       LEFT JOIN public.branches b ON b.id = e.branch_id
      WHERE e.id = $1`,
    [employeeId]
  );
  if (!emp) throw new HttpError(404, 'Employee not found');

  const [assignments, live, devices, openAlerts] = await Promise.all([
    pool.query(
      `SELECT da.device_id, da.valid_from, da.valid_to, da.assigned_by, d.machine_name, d.archived_at, d.uninstalled_at, d.status
         FROM monitoring.device_assignments da JOIN monitoring.devices d ON d.id = da.device_id
        WHERE da.employee_id = $1 ORDER BY da.valid_from DESC`,
      [employeeId]
    ).then((r) => r.rows),
    liveStatus(pool),
    listDevices(pool, { includeArchived: true }),
    listAlerts(pool, { needsAttention: true, limit: 500 }),
  ]);
  if (!assignments.length) throw new HttpError(404, 'This employee has never had a monitored PC');
  const dbNow = live[0]?.db_now ? new Date(live[0].db_now) : new Date();
  const liveByDevice = new Map(live.map((l) => [l.device_id, l]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const latest = latestAgent(devices.filter((d) => !d.archived_at));
  const allDeviceIds = [...new Set(assignments.map((a) => a.device_id))];
  const currentIds = assignments.filter((a) => !a.valid_to && !a.archived_at && a.status !== 'disabled' && !a.uninstalled_at).map((a) => a.device_id);
  const best = bestLive(currentIds, liveByDevice);
  const pcId = best?.deviceId ?? currentIds[0] ?? null;
  const pc = pcId ? deviceById.get(pcId) : null;
  const pcInfo = pcState(pc, openAlerts, latest);

  const [sum, intervals, sessions, shots, alerts] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(active_seconds), 0)::int AS active, COALESCE(SUM(idle_seconds), 0)::int AS idle,
              COALESCE(SUM(locked_seconds), 0)::int AS locked, COALESCE(SUM(logged_out_seconds), 0)::int AS logged_out,
              COALESCE(SUM(sleep_seconds), 0)::int AS sleep, COALESCE(SUM(working_seconds), 0)::int AS working,
              COALESCE(SUM(break_seconds), 0)::int AS brk, MIN(first_active_at) AS first_active, MAX(last_active_at) AS last_active
         FROM monitoring.daily_summary WHERE employee_id = $1 AND day = $2::date`,
      [employeeId, day]
    ).then((r) => r.rows[0]),
    dayIntervals(pool, { day, deviceIds: allDeviceIds }),
    pool.query(
      `SELECT s.id, s.device_id, d.machine_name, s.started_at, s.ended_at, s.end_reason
         FROM monitoring.sessions s JOIN monitoring.devices d ON d.id = s.device_id
        WHERE s.device_id = ANY($1::uuid[]) AND s.started_at < $3 AND COALESCE(s.ended_at, NOW()) > $2
          AND EXISTS (SELECT 1 FROM monitoring.status_intervals i WHERE i.session_id = s.id AND i.employee_id = $4)
        ORDER BY s.started_at`,
      [allDeviceIds, from, to, employeeId]
    ).then((r) => r.rows),
    pool.query(
      `SELECT COUNT(*)::int AS n, MAX(captured_at) AS last FROM monitoring.screenshots
        WHERE employee_id = $1 AND captured_at >= $2 AND captured_at < $3`,
      [employeeId, from, to]
    ).then((r) => r.rows[0]),
    pool.query(
      `SELECT a.id, a.kind, a.message, a.raised_at, a.resolved_at, a.acknowledged_at, a.acknowledged_by, a.device_id, d.machine_name
         FROM monitoring.alerts a JOIN monitoring.devices d ON d.id = a.device_id
        WHERE a.device_id = ANY($1::uuid[]) ORDER BY a.raised_at DESC LIMIT 100`,
      [allDeviceIds]
    ).then((r) => r.rows),
  ]);

  const mine = intervals.filter((i) => i.employee_id === employeeId)
    .map((i) => ({ state: i.state, group: statusGroup(i.state), deviceId: i.device_id, start: new Date(i.started_at), end: new Date(i.ended_at) }));
  const periods = mergeIntervals(mine);

  // Things that need attention (today only): not reporting, idle over the limit, low productivity, old agent.
  const attention = [];
  if (day === today) {
    if (pcInfo.kind === 'not_reporting') attention.push({ kind: 'not_reporting', since: pc.last_seen });
    if (pcInfo.kind === 'stopped') attention.push({ kind: 'stopped' });
    if (best?.group === 'idle' && best.since && dbNow - new Date(best.since) >= IDLE_ALERT_MINUTES * 60000) {
      attention.push({ kind: 'idle', since: best.since, limitMinutes: IDLE_ALERT_MINUTES });
    }
    const p = pct(sum.active, sum.working);
    if (sum.working >= 30 * 60 && p !== null && p < LOW_PRODUCTIVITY) attention.push({ kind: 'low_productivity', productivity: p, limit: LOW_PRODUCTIVITY });
    if (pcInfo.kind === 'update') attention.push({ kind: 'update', version: pcInfo.version, latest: pcInfo.latest });
  }

  return {
    now: dbNow, today, day, dayStart: from, dayEnd: to,
    employee: {
      id: emp.id, name: emp.name, employeeNo: emp.employee_no, title: emp.title, isActive: emp.is_active,
      department: emp.designation, designationId: emp.designation_id, branch: emp.branch,
    },
    status: { group: best?.group ?? 'offline', state: best?.state ?? 'offline', since: best?.since ?? null, lastSeen: best?.lastSeen ?? pc?.last_seen ?? null },
    pc: pc ? {
      id: pc.id, name: pc.machine_name, online: pc.status === 'online', osVersion: pc.os_version, windowsUser: pc.windows_user,
      agentVersion: pc.agent_version, lastSeen: pc.last_seen, ...pcInfo,
    } : null,
    devices: assignments.map((a) => {
      const d = deviceById.get(a.device_id);
      return {
        id: a.device_id, name: a.machine_name, from: a.valid_from, to: a.valid_to, assignedBy: a.assigned_by,
        current: !a.valid_to, archived: Boolean(a.archived_at), uninstalled: Boolean(a.uninstalled_at), disabled: a.status === 'disabled',
        online: d?.status === 'online', lastSeen: d?.last_seen ?? null, agentVersion: d?.agent_version ?? null, osVersion: d?.os_version ?? null,
      };
    }),
    totals: {
      active: sum.active, idle: sum.idle, locked: sum.locked, loggedOut: sum.logged_out, sleep: sum.sleep,
      working: sum.working, break: sum.brk, productivity: pct(sum.active, sum.working),
      firstActive: sum.first_active, lastActive: sum.last_active,
    },
    productivityTarget: PRODUCTIVITY_TARGET, idleLimitMinutes: IDLE_ALERT_MINUTES,
    periods, sessions,
    screenshots: { count: shots.n, last: shots.last },
    alerts: alerts.map((a) => ({
      id: a.id, kind: a.kind, message: a.message, raisedAt: a.raised_at, resolvedAt: a.resolved_at,
      acknowledgedAt: a.acknowledged_at, acknowledgedBy: a.acknowledged_by, deviceId: a.device_id, pcName: a.machine_name,
    })),
    openAlertIds: openAlerts.filter((a) => allDeviceIds.includes(a.device_id)).map((a) => a.id),
    attention, deviceIds: allDeviceIds,
  };
}
