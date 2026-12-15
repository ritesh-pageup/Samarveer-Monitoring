// Reports page: everything the three tabs show, worked out from reportData() (server-core/src/reportsView.js).
// Pure functions; "person-day" = one employee on one day with time at work. Averages are per person-day.
// Definitions (as everywhere in the panel): working = active + idle, productivity = active / working,
// break = locked / signed out between the first and last moment at work that day.

const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);
const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const sum = (list, k) => list.reduce((a, x) => a + (x[k] ?? 0), 0);
export const UNEXPECTED = new Set(['service_stop', 'unclean']);

/** Totals and averages over a list of day stats (person-days with time at work). */
export function stats(pds) {
  const n = pds.length;
  const active = sum(pds, 'active'); const idle = sum(pds, 'idle'); const brk = sum(pds, 'break');
  return {
    n, active, idle, break: brk, working: active + idle, productivity: pct(active, active + idle),
    avgActive: n ? active / n : null, avgIdle: n ? idle / n : null, avgBreak: n ? brk / n : null, avgWorking: n ? (active + idle) / n : null,
    avgLocked: n ? sum(pds, 'locked') / n : null, avgSleep: n ? sum(pds, 'sleep') / n : null,
    avgFirst: avg(pds.map((d) => d.firstMin).filter((v) => v !== null && v !== undefined)),
    avgLast: avg(pds.map((d) => d.lastMin).filter((v) => v !== null && v !== undefined)),
    avgBreaks: n ? sum(pds, 'breakCount') / n : null,
    longestIdle: pds.reduce((m, d) => Math.max(m, d.longestIdle ?? 0), 0),
  };
}

const workedDays = (e, key = 'days') => Object.entries(e[key]).filter(([, d]) => d.working > 0).map(([day, d]) => ({ ...d, day }));
const groupKey = (e, by) => (by === 'branch' ? (e.branchId ?? 'none') : by === 'none' ? 'all' : (e.designationId ?? 'none'));
const groupName = (e, by) => (by === 'branch' ? (e.branch ?? 'No branch') : by === 'none' ? 'All employees' : (e.department ?? 'No department'));

/** Unexpected / running / continues / shut down: how a session ended. */
export function endedAs(s) {
  if (s.running) return 'running';
  if (s.endReason === 'service_stop') return 'agent_stopped';
  if (s.endReason === 'unclean') return 'power_loss';
  if (s.continues) return 'continues';
  return 'shutdown';
}

/** Group employees (department / branch / none) with their numbers; `columnsOf(e)` adds per-column values. */
function groups(emps, by, extra = () => ({})) {
  const map = new Map();
  for (const e of emps) {
    const k = groupKey(e, by);
    if (!map.has(k)) map.set(k, { key: k, name: groupName(e, by), employees: [] });
    map.get(k).employees.push(e);
  }
  return [...map.values()].map((g) => {
    const pds = g.employees.flatMap((e) => workedDays(e));
    const prev = g.employees.flatMap((e) => workedDays(e, 'prevDays'));
    return { key: g.key, name: g.name, people: g.employees.length, worked: g.employees.filter((e) => workedDays(e).length).length,
      ...stats(pds), prevProductivity: stats(prev).productivity, sessions: g.employees.reduce((a, e) => a + e.sessions.length, 0),
      unexpected: g.employees.reduce((a, e) => a + e.sessions.filter((s) => UNEXPECTED.has(s.endReason)).length, 0),
      pcs: new Set(g.employees.flatMap((e) => e.sessions.map((s) => s.pcName))).size,
      employees: g.employees, ...extra(g.employees) };
  }).sort((a, b) => (a.key === 'none') - (b.key === 'none') || (b.productivity ?? -1) - (a.productivity ?? -1) || a.name.localeCompare(b.name));
}

export function aggregate(data, { groupBy = 'department' } = {}) {
  const emps = data.employees;
  const all = emps.flatMap((e) => workedDays(e));
  const allPrev = emps.flatMap((e) => workedDays(e, 'prevDays'));
  const cur = stats(all); const prev = stats(allPrev);
  const days = data.periodDays; const prevDays = data.prevDays;

  // per day of the period (and the same position in the period before)
  const perDay = days.map((day, i) => {
    const pds = emps.map((e) => e.days[day]).filter((d) => d && d.working > 0);
    const p = prevDays[i] ? emps.map((e) => e.prevDays[prevDays[i]]).filter((d) => d && d.working > 0) : [];
    return { day, future: day > data.today, today: day === data.today, ...stats(pds), prev: stats(p) };
  });

  // employees with their period numbers
  const people = emps.map((e) => {
    const pds = workedDays(e); const pp = workedDays(e, 'prevDays');
    const s = stats(pds); const ps = stats(pp);
    return { id: e.id, name: e.name, employeeNo: e.employeeNo, department: e.department ?? 'No department', branch: e.branch,
      ...s, prevProductivity: ps.productivity, delta: s.productivity !== null && ps.productivity !== null ? Math.round((s.productivity - ps.productivity) * 10) / 10 : null };
  });
  const ranked = people.filter((p) => p.n > 0).sort((a, b) => b.productivity - a.productivity || a.name.localeCompare(b.name));

  // sessions
  const sessions = emps.flatMap((e) => e.sessions.map((s) => ({ ...s, employeeId: e.id, name: e.name, department: e.department ?? 'No department', ended: endedAs(s) })));
  const ended = { shutdown: 0, running: 0, continues: 0, agent_stopped: 0, power_loss: 0 };
  for (const s of sessions) ended[s.ended] += 1;

  return {
    cur, prev, perDay, people, ranked,
    groups: groups(emps, groupBy),
    departments: groups(emps, 'department'),
    worked: people.filter((p) => p.n > 0).length, total: emps.length,
    bestDay: perDay.filter((d) => d.productivity !== null).sort((a, b) => b.productivity - a.productivity)[0] ?? null,
    worstDay: perDay.filter((d) => d.productivity !== null).sort((a, b) => a.productivity - b.productivity)[0] ?? null,
    sessions, ended, unexpected: sessions.filter((s) => UNEXPECTED.has(s.endReason)).sort((a, b) => new Date(b.end ?? b.start) - new Date(a.end ?? a.start)),
  };
}

/** Heatmap columns: every day for up to 14 days, else Monday-based weeks. */
export function heatColumns(days) {
  if (days.length <= 14) return days.map((d) => ({ key: d, days: [d] }));
  const cols = [];
  for (const d of days) {
    const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    if (!cols.length || wd === 0) cols.push({ key: d, days: [] });
    cols.at(-1).days.push(d);
  }
  return cols;
}

/** Productivity of a set of employees over some days (null: no time at work). */
export function productivityOf(emps, days) {
  const pds = emps.flatMap((e) => days.map((d) => e.days[d]).filter((x) => x && x.working > 0));
  return stats(pds).productivity;
}
