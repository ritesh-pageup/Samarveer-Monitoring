import { badRequest } from './errors.js';
import { UUID_RE } from './validate.js';
import { istDay } from './timeline.js';

/**
 * Phase 5 reports. Each report is built once as a TABLE SPEC, which the panel (HTML), Excel and PDF
 * renderers all draw from, so the three can never disagree:
 *   { title, subtitle, columns: [{ key, label, type }], rows: [{ kind, values }], notes: [] }
 *   type: text | date | time | duration (seconds) | percent (0-100) | int
 *   kind: row | subtotal | total
 * All days are IST calendar days; data comes from monitoring.daily_summary / status_intervals (Phase 3).
 */

export const REPORTS = {
  'working-hours': 'Working hours',
  productivity: 'Productivity',
  'daily-activity': 'Daily activity',
};
export const MAX_RANGE_DAYS = 93;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
export const fmtDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });

/**
 * period: day | week (Mon-Sun) | month | range.  date: anchor day for day/week/month.  from/to: for range.
 * @returns {{ period, from, to, label }}
 */
export function resolvePeriod({ period = 'day', date, from, to } = {}, today = istDay(Date.now())) {
  const anchor = DAY_RE.test(date || '') ? date : today;
  let f;
  let t;
  switch (period) {
    case 'day': f = anchor; t = anchor; break;
    case 'week': f = addDays(anchor, -weekday(anchor)); t = addDays(f, 6); break;
    case 'month': {
      f = `${anchor.slice(0, 7)}-01`;
      const [y, m] = anchor.split('-').map(Number);
      t = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      break;
    }
    case 'range':
      if (!DAY_RE.test(from || '') || !DAY_RE.test(to || '')) throw badRequest('Choose both a From and a To date');
      // A reversed range (29 Dec -> 28 Dec) is read the right way round, never replaced by another period.
      [f, t] = from <= to ? [from, to] : [to, from];
      break;
    default:
      throw badRequest('period must be day, week, month or range');
  }
  const days = Math.round((Date.parse(t) - Date.parse(f)) / 86400000) + 1;
  if (days > MAX_RANGE_DAYS) throw badRequest(`A report can cover at most ${MAX_RANGE_DAYS} days`);
  const label = f === t ? fmtDay(f)
    : period === 'month' ? new Date(`${f}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' })
      : `${fmtDay(f)} – ${fmtDay(t)}`;
  return { period, from: f, to: t, label, days };
}

/** employee (uuid), department (designation uuid | 'none'), status (active | inactive | all; default active). */
export function parseFilters({ employee, department, status } = {}) {
  const out = { employeeId: null, designationId: null, noDesignation: false, status: 'active' };
  if (employee) {
    if (!UUID_RE.test(employee)) throw badRequest('employee must be a valid UUID');
    out.employeeId = employee.toLowerCase();
  }
  if (department === 'none') out.noDesignation = true;
  else if (department) {
    if (!UUID_RE.test(department)) throw badRequest('department must be a designation id');
    out.designationId = department.toLowerCase();
  }
  if (status) {
    if (!['active', 'inactive', 'all'].includes(status)) throw badRequest('status must be active, inactive or all');
    out.status = status;
  }
  return out;
}

// $1 from, $2 to, $3 employee, $4 designation, $5 noDesignation, $6 status
const FILTER_SQL = `
      AND ($3::uuid IS NULL OR e.id = $3)
      AND ($4::uuid IS NULL OR e.designation_id = $4)
      AND (NOT $5::boolean OR e.designation_id IS NULL)
      AND ($6 = 'all' OR ($6 = 'active') = e.is_active)`;
const filterParams = (p, f) => [p.from, p.to, f.employeeId, f.designationId, f.noDesignation, f.status];

/** Per employee + IST day, summed over their PCs. */
export async function employeeDays(pool, period, filters) {
  const { rows } = await pool.query(
    `SELECT e.id AS employee_id, e.name, e.employee_no, e.is_active,
            COALESCE(des.name, 'No designation') AS department, to_char(ds.day, 'YYYY-MM-DD') AS day,
            MIN(ds.first_active_at) AS first_active_at, MAX(ds.last_active_at) AS last_active_at,
            SUM(ds.active_seconds)::int AS active, SUM(ds.idle_seconds)::int AS idle,
            SUM(ds.locked_seconds)::int AS locked, SUM(ds.logged_out_seconds)::int AS logged_out,
            SUM(ds.sleep_seconds)::int AS sleep, SUM(ds.working_seconds)::int AS working,
            SUM(ds.break_seconds)::int AS break, SUM(ds.session_count)::int AS sessions,
            string_agg(DISTINCT d.machine_name, ', ') AS pcs
       FROM monitoring.daily_summary ds
       JOIN public.employees e ON e.id = ds.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
       JOIN monitoring.devices d ON d.id = ds.device_id
      WHERE ds.day BETWEEN $1::date AND $2::date ${FILTER_SQL}
      GROUP BY e.id, e.name, e.employee_no, e.is_active, des.name, ds.day
      ORDER BY e.name, e.id, ds.day`,
    filterParams(period, filters)
  );
  return rows;
}

/** Per employee + IST day + session: the session's part of that day, split by state. */
export async function sessionDays(pool, period, filters) {
  const { rows } = await pool.query(
    `WITH b AS (
       SELECT g::date AS day,
              g::date::timestamp AT TIME ZONE 'Asia/Kolkata' AS ds,
              (g::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata' AS de
         FROM generate_series($1::date, $2::date, interval '1 day') g
     )
     SELECT e.id AS employee_id, e.name, e.employee_no, COALESCE(des.name, 'No designation') AS department,
            to_char(b.day, 'YYYY-MM-DD') AS day, i.session_id, d.machine_name,
            s.started_at AS session_started_at, s.ended_at AS session_ended_at, s.end_reason, b.de AS day_end,
            MIN(GREATEST(i.started_at, b.ds)) AS start, MAX(LEAST(i.ended_at, b.de)) AS "end",
            SUM(EXTRACT(EPOCH FROM LEAST(i.ended_at, b.de) - GREATEST(i.started_at, b.ds))) FILTER (WHERE i.state = 'active')::int AS active,
            SUM(EXTRACT(EPOCH FROM LEAST(i.ended_at, b.de) - GREATEST(i.started_at, b.ds))) FILTER (WHERE i.state = 'idle')::int AS idle,
            SUM(EXTRACT(EPOCH FROM LEAST(i.ended_at, b.de) - GREATEST(i.started_at, b.ds))) FILTER (WHERE i.state = 'locked')::int AS locked,
            SUM(EXTRACT(EPOCH FROM LEAST(i.ended_at, b.de) - GREATEST(i.started_at, b.ds))) FILTER (WHERE i.state = 'logged_out')::int AS logged_out,
            SUM(EXTRACT(EPOCH FROM LEAST(i.ended_at, b.de) - GREATEST(i.started_at, b.ds))) FILTER (WHERE i.state = 'sleep')::int AS sleep
       FROM monitoring.status_intervals i
       JOIN b ON i.started_at < b.de AND i.ended_at > b.ds
       JOIN monitoring.sessions s ON s.id = i.session_id
       JOIN monitoring.devices d ON d.id = i.device_id
       JOIN public.employees e ON e.id = i.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
      WHERE TRUE ${FILTER_SQL}
      GROUP BY e.id, e.name, e.employee_no, des.name, b.day, b.de, i.session_id, d.machine_name, s.started_at, s.ended_at, s.end_reason
      ORDER BY e.name, e.id, b.day, MIN(GREATEST(i.started_at, b.ds))`,
    filterParams(period, filters)
  );
  return rows.map((r) => ({
    ...r,
    active: r.active || 0, idle: r.idle || 0, locked: r.locked || 0, logged_out: r.logged_out || 0, sleep: r.sleep || 0,
  }));
}

const sumKeys = (rows, keys) => Object.fromEntries(keys.map((k) => [k, rows.reduce((a, r) => a + (r[k] || 0), 0)]));
const pct = (active, working) => (working > 0 ? Math.round((active * 1000) / working) / 10 : null);
const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.values()];
};
const DUR = ['active', 'idle', 'locked', 'logged_out', 'sleep', 'working', 'break', 'sessions'];

/** Working hours: one row per employee per day; per-employee subtotal when the period spans days. */
export function buildWorkingHours(days, period) {
  const columns = [
    { key: 'day', label: 'Date', type: 'date' },
    { key: 'name', label: 'Employee', type: 'text' },
    { key: 'employee_no', label: 'Emp. no', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'first_active_at', label: 'First login', type: 'time' },
    { key: 'last_active_at', label: 'Last logout', type: 'time' },
    { key: 'active', label: 'Active', type: 'duration' },
    { key: 'idle', label: 'Idle', type: 'duration' },
    { key: 'break', label: 'Break', type: 'duration' },
    { key: 'locked', label: 'Locked', type: 'duration' },
    { key: 'sleep', label: 'Sleep', type: 'duration' },
    { key: 'working', label: 'Total working', type: 'duration' },
  ];
  const rows = [];
  const perEmployee = groupBy(days, (r) => r.employee_id);
  for (const emp of perEmployee) {
    for (const r of emp) rows.push({ kind: 'row', values: r });
    if (period.days > 1) {
      rows.push({ kind: 'subtotal', values: { name: `${emp[0].name} · ${emp.length} day(s)`, employee_no: emp[0].employee_no, department: emp[0].department, ...sumKeys(emp, DUR) } });
    }
  }
  if (perEmployee.length > 1) {
    rows.push({ kind: 'total', values: { name: `All (${perEmployee.length} employees)`, ...sumKeys(days, DUR) } });
  }
  return { title: REPORTS['working-hours'], columns, rows, notes: [] };
}

/** Productivity: one row per employee over the period, plus a summary. */
export function buildProductivity(days) {
  const columns = [
    { key: 'name', label: 'Employee', type: 'text' },
    { key: 'employee_no', label: 'Emp. no', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'days_worked', label: 'Days', type: 'int' },
    { key: 'working', label: 'Working', type: 'duration' },
    { key: 'active', label: 'Productive', type: 'duration' },
    { key: 'idle', label: 'Idle', type: 'duration' },
    { key: 'break', label: 'Break', type: 'duration' },
    { key: 'avg_working', label: 'Avg working/day', type: 'duration' },
    { key: 'productivity', label: 'Productivity', type: 'percent' },
  ];
  const people = groupBy(days, (r) => r.employee_id).map((emp) => {
    const s = sumKeys(emp, DUR);
    const worked = emp.filter((r) => r.working > 0).length;
    return {
      name: emp[0].name, employee_no: emp[0].employee_no, department: emp[0].department,
      days_worked: worked, ...s, avg_working: worked ? Math.round(s.working / worked) : 0, productivity: pct(s.active, s.working),
    };
  });
  const t = sumKeys(people, [...DUR, 'days_worked']);
  const rows = people.map((p) => ({ kind: 'row', values: p }));
  if (people.length) {
    rows.push({ kind: 'total', values: { name: `All (${people.length} employees)`, ...t, avg_working: t.days_worked ? Math.round(t.working / t.days_worked) : 0, productivity: pct(t.active, t.working) } });
  }
  // Rank only people with at least an hour of working time, so a 5-minute day doesn't top the list.
  const ranked = people.filter((p) => p.working >= 3600 && p.productivity !== null).sort((a, b) => b.productivity - a.productivity);
  const notes = [];
  if (people.length) {
    notes.push(pct(t.active, t.working) === null ? 'No working time in this period.'
      : `Team productivity: ${pct(t.active, t.working)}% (${hm(t.active)} productive of ${hm(t.working)} working).`);
    if (ranked.length > 1) {
      notes.push(`Highest: ${ranked[0].name} ${ranked[0].productivity}%. Lowest: ${ranked.at(-1).name} ${ranked.at(-1).productivity}%.`);
    }
    notes.push('Productivity = active time ÷ working time (active + idle). Locked, logged-out and sleep time is not working time.');
  }
  return { title: REPORTS.productivity, columns, rows, notes };
}

const END_LABEL = { shutdown: 'Shutdown', service_stop: 'Agent stopped', unclean: 'Power loss / crash' };

/** Daily activity: each session's part of each day, then a daily summary row per employee-day. */
export function buildDailyActivity(sessions, days) {
  const columns = [
    { key: 'day', label: 'Date', type: 'date' },
    { key: 'name', label: 'Employee', type: 'text' },
    { key: 'session', label: 'Session', type: 'text' },
    { key: 'start', label: 'Login', type: 'time' },
    { key: 'end', label: 'Logout', type: 'time' },
    { key: 'ended_by', label: 'Ended by', type: 'text' },
    { key: 'active', label: 'Active', type: 'duration' },
    { key: 'idle', label: 'Idle', type: 'duration' },
    { key: 'break', label: 'Break', type: 'duration' },
    { key: 'locked', label: 'Locked', type: 'duration' },
    { key: 'sleep', label: 'Sleep', type: 'duration' },
    { key: 'working', label: 'Working', type: 'duration' },
  ];
  const summaryByKey = new Map(days.map((d) => [`${d.employee_id}|${d.day}`, d]));
  const rows = [];
  for (const group of groupBy(sessions, (s) => `${s.employee_id}|${s.day}`)) {
    group.forEach((s, n) => {
      const continues = !s.session_ended_at || new Date(s.session_ended_at) > new Date(s.day_end);
      rows.push({
        kind: 'row',
        values: {
          day: s.day, name: s.name, session: `#${n + 1} · ${s.machine_name}`, start: s.start, end: s.end,
          ended_by: continues ? (s.session_ended_at ? 'Continues next day' : 'Running') : (END_LABEL[s.end_reason] ?? s.end_reason ?? '—'),
          active: s.active, idle: s.idle, locked: s.locked, sleep: s.sleep,
          break: s.locked + s.logged_out, working: s.active + s.idle,
        },
      });
    });
    const d = summaryByKey.get(`${group[0].employee_id}|${group[0].day}`);
    const t = sumKeys(group, ['active', 'idle', 'locked', 'logged_out', 'sleep']);
    rows.push({
      kind: 'subtotal',
      values: {
        day: group[0].day, name: group[0].name, session: `Daily summary (${group.length} session${group.length > 1 ? 's' : ''})`,
        start: d?.first_active_at ?? group[0].start, end: d?.last_active_at ?? group.at(-1).end,
        ended_by: pct(t.active, t.active + t.idle) === null ? 'No working time' : `Productivity ${pct(t.active, t.active + t.idle)}%`,
        ...t, break: t.locked + t.logged_out, working: t.active + t.idle,
      },
    });
  }
  return { title: REPORTS['daily-activity'], columns, rows, notes: ['Login/Logout = first and last moment at the desk within that session on that day.'] };
}

/** Load + build one report. params: { report, period, date, from, to, employee, department, status } */
export async function buildReport(pool, params) {
  const report = params.report || 'working-hours';
  if (!REPORTS[report]) throw badRequest('Unknown report');
  const period = resolvePeriod(params);
  const filters = parseFilters(params);
  const days = await employeeDays(pool, period, filters);
  let spec;
  if (report === 'working-hours') spec = buildWorkingHours(days, period);
  else if (report === 'productivity') spec = buildProductivity(days);
  else spec = buildDailyActivity(await sessionDays(pool, period, filters), days);
  return { ...spec, report, period, filters };
}

/** Filter choices for the report form. */
export async function reportFilterOptions(pool) {
  const [emps, depts] = await Promise.all([
    pool.query(`SELECT DISTINCT e.id, e.name, e.employee_no, e.is_active
                  FROM monitoring.daily_summary ds JOIN public.employees e ON e.id = ds.employee_id
                 ORDER BY e.name`),
    pool.query(`SELECT id, name FROM public.designations ORDER BY name`),
  ]);
  return { employees: emps.rows, departments: depts.rows };
}

/** "8:05" style h:mm for notes. */
export function hm(seconds) {
  const m = Math.round((seconds || 0) / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
