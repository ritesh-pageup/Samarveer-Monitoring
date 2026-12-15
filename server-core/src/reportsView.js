import { dayStats } from './performance.js';
import { IDLE_ALERT_MINUTES, PRODUCTIVITY_TARGET } from './overview.js';
import { istDay, istDayBounds } from './timeline.js';

/**
 * Reports page (redesign): per employee and IST day the numbers of the three reports, for the period and the period
 * before it ("vs last week"), worked out from the status intervals (same rules as Performance):
 *   working = active + idle,  productivity = active / working,  break = locked / signed out between the first and
 *   last moment at work,  locked / sleep / loggedOut = all such time that day.
 * Plus every session in the period with how it ended and its own numbers (Daily activity).
 *
 * Employees: everyone who had a monitored PC at some point of the period (status / employee / department filters
 * as in reports.js parseFilters()).
 */

const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (f, t) => { const out = []; for (let d = f; d <= t; d = addDays(d, 1)) out.push(d); return out; };

/** The period before `period` (same length; a calendar month for a month). */
export function previousPeriod(period) {
  const days = daysBetween(period.from, period.to).length;
  if (period.period === 'month') {
    const [y, m] = period.from.split('-').map(Number);
    return { from: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), to: addDays(period.from, -1) };
  }
  return { from: addDays(period.from, -days), to: addDays(period.from, -1) };
}

const pick = (d) => d && ({
  active: d.active, idle: d.idle, working: d.working, break: d.break, breakCount: d.breakCount,
  locked: d.locked, sleep: d.sleep, loggedOut: d.loggedOut,
  first: d.first, last: d.last, firstMin: d.firstMin, lastMin: d.lastMin === undefined ? null : d.lastMin,
  longestIdle: d.longestIdle?.sec ?? 0,
});

export async function reportData(pool, { period, filters }) {
  const today = istDay(Date.now());
  const prev = previousPeriod(period);
  const [qFrom] = istDayBounds(prev.from);
  const [pStart] = istDayBounds(period.from);
  const [, qTo] = istDayBounds(period.to);
  const f = filters ?? {};

  const { rows: people } = await pool.query(
    `SELECT e.id, e.name, e.employee_no, e.is_active, e.designation_id, des.name AS designation, e.branch_id, b.name AS branch
       FROM public.employees e
       LEFT JOIN public.designations des ON des.id = e.designation_id
       LEFT JOIN public.branches b ON b.id = e.branch_id
      WHERE EXISTS (SELECT 1 FROM monitoring.device_assignments da JOIN monitoring.devices dv ON dv.id = da.device_id
                     WHERE da.employee_id = e.id AND da.valid_from < $2
                       AND LEAST(COALESCE(da.valid_to, 'infinity'), COALESCE(dv.archived_at, 'infinity')) > $1)
        AND ($3::uuid IS NULL OR e.id = $3)
        AND ($4::uuid IS NULL OR e.designation_id = $4)
        AND (NOT $5::boolean OR e.designation_id IS NULL)
        AND ($6 = 'all' OR ($6 = 'active') = e.is_active)
      ORDER BY e.name`,
    [pStart, qTo, f.employeeId ?? null, f.designationId ?? null, Boolean(f.noDesignation), f.status ?? 'active']
  );
  const ids = people.map((p) => p.id);
  const [{ rows: intervals }, { rows: sessions }, { rows: [{ now }] }] = await Promise.all([
    ids.length ? pool.query(
      `SELECT employee_id, session_id, device_id, state, started_at, ended_at FROM monitoring.status_intervals
        WHERE employee_id = ANY($1::uuid[]) AND started_at < $3 AND ended_at > $2 ORDER BY employee_id, started_at`,
      [ids, qFrom, qTo]
    ) : { rows: [] },
    ids.length ? pool.query(
      `SELECT DISTINCT ON (s.id, i.employee_id) s.id, s.device_id, d.machine_name, s.started_at, s.ended_at, s.end_reason, i.employee_id
         FROM monitoring.sessions s
         JOIN monitoring.status_intervals i ON i.session_id = s.id AND i.employee_id = ANY($1::uuid[])
         JOIN monitoring.devices d ON d.id = s.device_id
        WHERE s.started_at < $3 AND COALESCE(s.ended_at, NOW()) > $2
        ORDER BY s.id, i.employee_id`,
      [ids, pStart, qTo]
    ) : { rows: [] },
    pool.query('SELECT NOW() AS now'),
  ]);

  const byEmp = new Map(ids.map((id) => [id, []]));
  for (const i of intervals) {
    byEmp.get(i.employee_id).push({
      state: i.state, deviceId: i.device_id, sessionId: i.session_id,
      start: Math.max(new Date(i.started_at).getTime(), qFrom.getTime()), end: Math.min(new Date(i.ended_at).getTime(), qTo.getTime()),
    });
  }
  const periodDays = daysBetween(period.from, period.to);
  const prevDays = daysBetween(prev.from, prev.to);

  const employees = people.map((p) => {
    const list = byEmp.get(p.id);
    const stats = dayStats(list, IDLE_ALERT_MINUTES * 60);
    const days = {}; const prevStats = {};
    for (const d of periodDays) if (stats.get(d)?.working > 0 || stats.get(d)?.locked > 0) days[d] = pick(stats.get(d));
    for (const d of prevDays) if (stats.get(d)?.working > 0) prevStats[d] = pick(stats.get(d));
    // sessions of this employee, with their own numbers (only the part inside the period)
    const own = sessions.filter((s) => s.employee_id === p.id).map((s) => {
      const parts = list.filter((x) => x.sessionId === s.id && x.end > pStart.getTime());
      const sum = { active: 0, idle: 0, locked: 0, sleep: 0, loggedOut: 0 };
      let first = null; let last = null;
      for (const x of parts) {
        const sec = (x.end - x.start) / 1000;
        if (x.state === 'active' || x.state === 'idle') { sum[x.state] += sec; first = first ?? x.start; last = x.end; }
        else if (x.state === 'locked') sum.locked += sec;
        else if (x.state === 'sleep') sum.sleep += sec;
        else if (x.state === 'logged_out') sum.loggedOut += sec;
      }
      const brk = first === null ? 0 : parts.filter((x) => (x.state === 'locked' || x.state === 'logged_out') && x.end > first && x.start < last)
        .reduce((a, x) => a + (Math.min(x.end, last) - Math.max(x.start, first)) / 1000, 0);
      const startDay = istDay(Math.max(new Date(s.started_at).getTime(), pStart.getTime()));
      const ended = s.ended_at ? new Date(s.ended_at) : null;
      return {
        id: s.id, pcName: s.machine_name, deviceId: s.device_id, start: s.started_at, end: s.ended_at, day: startDay,
        endReason: s.end_reason, running: !ended,
        continues: Boolean(ended && istDay(ended.getTime()) > startDay) || (!ended && startDay < today),
        ...sum, working: sum.active + sum.idle, break: brk,
      };
    }).sort((a, b) => new Date(a.start) - new Date(b.start));
    return {
      id: p.id, name: p.name, employeeNo: p.employee_no, isActive: p.is_active,
      designationId: p.designation_id, department: p.designation, branchId: p.branch_id, branch: p.branch,
      days, prevDays: prevStats, sessions: own,
    };
  });
  return { now, today, period, prev, periodDays, prevDays, employees, productivityTarget: PRODUCTIVITY_TARGET };
}
