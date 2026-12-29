import { liveStatus } from './dashboard.js';
import { dayIntervals } from './activity.js';
import { listAlerts, listDevices } from './queries.js';
import { istDay, istDayBounds } from './timeline.js';

/**
 * Data behind the dashboard (sidebar redesign): who is at work right now, totals for a period, the team list with
 * today's timeline, departments, devices and alerts. Pure data (Dates and seconds); the panel formats it.
 *
 * "Employees" are the people with a monitored PC assigned (current assignment, PC not disabled, archived or
 * uninstalled): the dashboard never counts HRMS employees who are not monitored.
 */

// Work rules. Editable in Settings (settings.js applyRuleSettings): `export let` live bindings, so every importer
// sees the current value.
export let PRODUCTIVITY_TARGET = 70;            // % active of working time shown as the target
export let IDLE_ALERT_MINUTES = 30;             // "X idle for 42m" alert
export let LOW_PRODUCTIVITY = 50;               // "N people below 50% productivity" alert
export function setRuleSettings({ productivityTarget, idleAlertMinutes, lowProductivity }) {
  if (Number.isFinite(productivityTarget)) PRODUCTIVITY_TARGET = productivityTarget;
  if (Number.isFinite(idleAlertMinutes)) IDLE_ALERT_MINUTES = idleAlertMinutes;
  if (Number.isFinite(lowProductivity)) LOW_PRODUCTIVITY = lowProductivity;
}
export const LOW_PRODUCTIVITY_MIN_WORK = 30 * 60; // ... only counting people with at least 30 min at work (finished days)
export const LOW_PRODUCTIVITY_TODAY_MIN_WORK = 2 * 3600; // ... and today at least 2 h so far (partial days raised false alarms)
export const TIMELINE_HOURS = [8, 20];          // team timeline window, IST

/** Live state -> the four dashboard groups. */
export function statusGroup(state) {
  if (state === 'active' || state === 'online') return 'working';
  if (state === 'idle') return 'idle';
  if (state === 'locked' || state === 'logged_out' || state === 'sleep') return 'break';
  return 'offline'; // offline, shutdown, unknown
}
const GROUP_RANK = { working: 0, idle: 1, break: 2, offline: 3 }; // the "most present" of an employee's PCs wins

const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);

/** "0.4.4+abc" -> [0, 4, 4] */
const ver = (v) => String(v || '').replace(/\+.*$/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
export const compareVersions = (a, b) => {
  const x = ver(a); const y = ver(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/**
 * @param period  { from, to } IST days (YYYY-MM-DD), from resolvePeriod()
 * @param dept    designation id, 'none' (no designation) or null (all)
 */
export async function dashboardOverview(pool, { period, dept = null } = {}) {
  const today = istDay(Date.now());
  const [dayStart] = istDayBounds(today);
  const inDept = (designationId) => !dept || (dept === 'none' ? !designationId : designationId === dept);

  const [scope, live, devices, stored, departments] = await Promise.all([
    pool.query(
      `SELECT e.id, e.name, e.employee_no, e.designation_id, des.name AS designation,
              array_agg(d.id ORDER BY d.machine_name) AS device_ids
         FROM monitoring.device_assignments da
         JOIN monitoring.devices d ON d.id = da.device_id
              AND d.archived_at IS NULL AND d.status <> 'disabled' AND d.uninstalled_at IS NULL
         JOIN public.employees e ON e.id = da.employee_id
         LEFT JOIN public.designations des ON des.id = e.designation_id
        WHERE da.valid_to IS NULL
        GROUP BY e.id, des.name
        ORDER BY e.name`
    ).then((r) => r.rows),
    liveStatus(pool),
    listDevices(pool),
    listAlerts(pool, { needsAttention: true, limit: 100 }),
    pool.query(`SELECT id, name FROM public.designations ORDER BY name`).then((r) => r.rows),
  ]);
  const dbNow = live[0]?.db_now ? new Date(live[0].db_now) : new Date();
  const liveByDevice = new Map(live.map((l) => [l.device_id, l]));
  const employees = scope.filter((e) => inDept(e.designation_id));
  const ids = employees.map((e) => e.id);
  const deviceIds = employees.flatMap((e) => e.device_ids);

  const [totals, intervals] = await Promise.all([
    ids.length ? pool.query(
      `SELECT employee_id, SUM(active_seconds)::int AS active, SUM(idle_seconds)::int AS idle,
              SUM(break_seconds)::int AS brk, SUM(sleep_seconds)::int AS sleep, SUM(working_seconds)::int AS working,
              (COUNT(DISTINCT day) FILTER (WHERE working_seconds > 0))::int AS days,
              MIN(first_active_at) FILTER (WHERE day = $3::date) AS first_today
         FROM monitoring.daily_summary
        WHERE day BETWEEN $1::date AND $2::date AND employee_id = ANY($4::uuid[])
        GROUP BY employee_id`,
      [period.from, period.to, today, ids]
    ).then((r) => new Map(r.rows.map((x) => [x.employee_id, x]))) : new Map(),
    dayIntervals(pool, { day: today, deviceIds }),
  ]);

  // ---- employees: live group (best of their PCs), period totals, today's timeline
  const people = employees.map((e) => {
    let best = null;
    for (const id of e.device_ids) {
      const l = liveByDevice.get(id);
      if (!l) continue;
      const group = statusGroup(l.status);
      if (!best || GROUP_RANK[group] < GROUP_RANK[best.group]) best = { group, state: l.status, since: l.since, deviceId: id, lastSeen: l.last_seen };
    }
    best ??= { group: 'offline', state: 'offline', since: null, deviceId: e.device_ids[0], lastSeen: null };
    const t = totals.get(e.id) ?? { active: 0, idle: 0, brk: 0, sleep: 0, working: 0, days: 0, first_today: null };
    const timeline = intervals
      .filter((i) => i.employee_id === e.id)
      .map((i) => ({ state: i.state, group: statusGroup(i.state), start: new Date(i.started_at), end: new Date(i.ended_at) }));
    const inToday = timeline.some((s) => s.group === 'working' || s.group === 'idle');
    const alert = stored.find((a) => e.device_ids.includes(a.device_id) && a.kind === 'agent_offline');
    return {
      id: e.id, name: e.name, employeeNo: e.employee_no, designationId: e.designation_id, department: e.designation,
      deviceId: best.deviceId, group: best.group, state: best.state, since: best.since, lastSeen: best.lastSeen,
      notReporting: best.group === 'offline' && (Boolean(alert) || inToday), alertId: alert?.id ?? null,
      inToday,
      active: t.active, idle: t.idle, break: t.brk, sleep: t.sleep, working: t.working, days: t.days,
      firstToday: t.first_today, productivity: pct(t.active, t.working), timeline,
    };
  });

  // Needs attention first: not reporting, idle (longest first), on break, working (lowest productivity first),
  // then people who are simply not in (offline, nothing today).
  const rank = (p) => (p.group === 'offline' ? (p.notReporting ? 0 : 4) : { idle: 1, break: 2, working: 3 }[p.group]);
  people.sort((a, b) => rank(a) - rank(b)
    || (a.group === 'idle' ? new Date(a.since) - new Date(b.since) : 0)
    || (a.productivity ?? 101) - (b.productivity ?? 101)
    || a.name.localeCompare(b.name));

  const count = (list) => {
    const c = { total: list.length, working: 0, idle: 0, break: 0, offline: 0 };
    for (const p of list) c[p.group] += 1;
    c.online = c.total - c.offline;
    return c;
  };
  const sum = (list, k) => list.reduce((s, p) => s + p[k], 0);
  const now = count(people);
  const atWork = people.filter((p) => p.working > 0);
  const firstIn = people.map((p) => p.firstToday).filter(Boolean).sort((a, b) => a - b)[0] ?? null;
  const period_ = {
    atWork: atWork.length, notIn: people.length - atWork.length, firstIn,
    working: sum(people, 'working'), active: sum(people, 'active'), idle: sum(people, 'idle'), break: sum(people, 'break'),
  };
  period_.avgWorking = atWork.length ? Math.round(period_.working / atWork.length) : 0;
  period_.avgIdle = atWork.length ? Math.round(period_.idle / atWork.length) : 0;
  period_.idleShare = pct(period_.idle, period_.working);
  period_.productivity = pct(period_.active, period_.working);

  // ---- departments (designations), "No department" last
  const byDept = new Map();
  for (const p of people) {
    const key = p.designationId ?? 'none';
    if (!byDept.has(key)) byDept.set(key, { id: key, name: p.department ?? 'No department', people: [] });
    byDept.get(key).people.push(p);
  }
  const depts = [...byDept.values()].map((d) => {
    const at = d.people.filter((p) => p.working > 0).length;
    const working = sum(d.people, 'working');
    return {
      id: d.id, name: d.name, ...count(d.people), // counts: total, working, idle, break, offline, online
      workingSeconds: working, idleSeconds: sum(d.people, 'idle'), breakSeconds: sum(d.people, 'break'),
      avgWorkingSeconds: at ? Math.round(working / at) : 0, productivity: pct(sum(d.people, 'active'), working),
    };
  }).sort((a, b) => (a.id === 'none') - (b.id === 'none') || a.name.localeCompare(b.name));

  // ---- devices (not archived or disabled); in a department view only that department's PCs
  const deptDeviceIds = new Set(deviceIds);
  const latest = devices.filter((d) => d.agent_version && !d.uninstalled_at && d.status !== 'disabled')
    .map((d) => d.agent_version).sort(compareVersions).at(-1) ?? null;
  const pcs = devices
    .filter((d) => d.status !== 'disabled' && (!dept || deptDeviceIds.has(d.id)))
    .map((d) => {
      const l = liveByDevice.get(d.id);
      const online = d.status === 'online';
      const alerts = stored.filter((a) => a.device_id === d.id);
      const outdated = Boolean(latest && d.agent_version && !d.uninstalled_at && compareVersions(d.agent_version, latest) < 0);
      const issues = alerts.length + (d.employee_id ? 0 : 1) + (outdated ? 1 : 0);
      return {
        id: d.id, pcName: d.machine_name, employeeId: d.employee_id, employeeName: d.employee_name,
        online, group: online ? (d.employee_id ? statusGroup(l?.status) : 'online') : 'offline',
        lastSeen: d.last_seen, agentVersion: d.agent_version, uninstalled: Boolean(d.uninstalled_at), outdated,
        alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, raisedAt: a.raised_at, message: a.message })), issues,
      };
    })
    .sort((a, b) => (b.alerts.length > 0) - (a.alerts.length > 0) || b.issues - a.issues
      || (a.online - b.online) || a.pcName.localeCompare(b.pcName));

  // ---- alerts: the stored ones (acknowledge) + ones worked out from the data above (view)
  const alertList = [];
  for (const a of stored) {
    if (dept && !deptDeviceIds.has(a.device_id)) continue;
    const who = a.employee_name ? `${a.employee_name}'s PC` : a.machine_name;
    alertList.push({
      key: `stored-${a.id}`, tone: 'danger', alertId: a.id, deviceId: a.device_id,
      title: a.kind === 'agent_stopped' ? `Agent stopped on ${a.machine_name}` : `${who} stopped reporting`,
      pcName: a.machine_name, raisedAt: a.raised_at, kind: a.kind,
    });
  }
  // (a PC with a stored "stopped reporting" alert is already listed above)
  const offlineOld = pcs.filter((d) => !d.online && d.employeeId && !d.uninstalled && !d.alerts.length && d.lastSeen && new Date(d.lastSeen) < dayStart);
  if (offlineOld.length) {
    alertList.push({
      key: 'offline-before-today', tone: 'danger', count: offlineOld.length,
      lastSeen: offlineOld.map((d) => new Date(d.lastSeen)).sort((a, b) => b - a)[0],
      pcName: offlineOld.length === 1 ? offlineOld[0].pcName : null, deviceId: offlineOld.length === 1 ? offlineOld[0].id : null,
    });
  }
  for (const p of people) {
    if (p.group === 'idle' && p.since && dbNow - new Date(p.since) >= IDLE_ALERT_MINUTES * 60000) {
      alertList.push({ key: `idle-${p.id}`, tone: 'warning', name: p.name, department: p.department, since: p.since, deviceId: p.deviceId });
    }
  }
  if (period.from <= today && today <= period.to) {
    const todayTotals = new Map((await (ids.length ? pool.query(
      `SELECT employee_id, SUM(active_seconds)::int AS active, SUM(working_seconds)::int AS working
         FROM monitoring.daily_summary WHERE day = $1::date AND employee_id = ANY($2::uuid[]) GROUP BY employee_id`,
      [today, ids]).then((r) => r.rows) : [])).map((r) => [r.employee_id, r]));
    const low = people.filter((p) => {
      const t = todayTotals.get(p.id);
      return t && t.working >= LOW_PRODUCTIVITY_TODAY_MIN_WORK && pct(t.active, t.working) < LOW_PRODUCTIVITY;
    });
    if (low.length) alertList.push({ key: 'low-productivity', tone: 'warning', count: low.length, name: low.length === 1 ? low[0].name : null });
  }
  const outdated = pcs.filter((d) => d.outdated);
  if (outdated.length) {
    const oldest = outdated.map((d) => d.agentVersion).sort(compareVersions)[0];
    alertList.push({ key: 'agent-update', tone: 'muted', count: outdated.length, version: oldest, latest });
  }

  return {
    now: dbNow, today, period, dept,
    // the department filter offers only departments that have monitored employees
    departmentsList: departments.filter((d) => scope.some((e) => e.designation_id === d.id)), hasNoDepartment: scope.some((e) => !e.designation_id),
    rightNow: now, periodTotals: period_, productivityTarget: PRODUCTIVITY_TARGET,
    people, departments: depts,
    devices: { total: pcs.length, online: pcs.filter((d) => d.online).length, list: pcs, latestAgent: latest },
    alerts: alertList,
    timelineHours: TIMELINE_HOURS,
  };
}

/** Sidebar search (Ctrl K): every PC (not archived) with its employee. */
export async function searchIndex(pool) {
  const { rows } = await pool.query(
    `SELECT d.id, d.machine_name, e.name AS employee_name, e.employee_no, des.name AS designation
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
      WHERE d.archived_at IS NULL
      ORDER BY d.machine_name`
  );
  return rows;
}
