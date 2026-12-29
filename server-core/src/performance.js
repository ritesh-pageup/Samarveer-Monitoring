import { IDLE_ALERT_MINUTES, PRODUCTIVITY_TARGET } from './overview.js';
import { istDay, istDayBounds, IST_OFFSET_MS } from './timeline.js';
import { HttpError, badRequest } from './errors.js';
import { UUID_RE } from './validate.js';

/**
 * Performance of one employee for a day, a week (Mon-Sun), a month or a custom range, from the time-tracking
 * intervals. A day is compared with the employee's usual day (average of their working days with activity in the
 * 28 days before); a longer period with the period just before it (previous week / month / same length).
 *
 * Rules (user decisions, Dec 2026):
 *   late      = first activity after LATE_AFTER (env, default 09:30 IST)
 *   work days = Monday-Saturday, minus the days in Samarveer's public.holidays (if that table exists)
 */

export const MAX_PERF_DAYS = 93;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const H = 3600000;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
const pct = (num, den) => (den > 0 ? Math.round((num * 1000) / den) / 10 : null);
const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

export function lateAfterMinutes(env = process.env) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(env.LATE_AFTER || '09:30');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 9 * 60 + 30;
}

/** mode: day | week | month | custom.  day: the anchor day (default today).  from/to: custom range. */
export function resolvePerfPeriod({ mode = 'day', day, from, to } = {}, today = istDay(Date.now())) {
  const anchor = DAY_RE.test(day || '') && day <= today ? day : today;
  let f; let t;
  if (mode === 'day') { f = anchor; t = anchor; }
  else if (mode === 'week') { f = addDays(anchor, -weekday(anchor)); t = addDays(f, 6); }
  else if (mode === 'month') {
    f = `${anchor.slice(0, 7)}-01`;
    const [y, m] = anchor.split('-').map(Number);
    t = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  } else if (mode === 'custom') {
    if (!DAY_RE.test(from || '') || !DAY_RE.test(to || '')) throw badRequest('Choose both a From and a To date');
    // A reversed range is read the right way round, never replaced by another period.
    [f, t] = from <= to ? [from, to] : [to, from];
  } else throw badRequest('mode must be day, week, month or custom');
  const days = Math.round((Date.parse(t) - Date.parse(f)) / 86400000) + 1;
  if (days > MAX_PERF_DAYS) throw badRequest(`At most ${MAX_PERF_DAYS} days`);
  // the period before, for "vs last week / month"
  let pf; let pt;
  if (mode === 'month') {
    const [y, m] = f.split('-').map(Number);
    pf = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    pt = addDays(f, -1);
  } else { pt = addDays(f, -1); pf = addDays(f, -days); }
  return { mode, anchor, from: f, to: t, days, prevFrom: pf, prevTo: pt };
}

/** IST minutes after midnight of a moment. */
const minuteOfDay = (ms) => Math.floor(((ms + IST_OFFSET_MS) % 86400000) / 60000);

/**
 * Per IST day: active / idle seconds, first and last moment at work, breaks (locked / logged out between them),
 * the longest idle stretch, idle stretches over the limit, and active / idle seconds per hour.
 */
export function dayStats(intervals, limitSec, now = Date.now()) {
  // merge touching pieces of the same state, so a stretch split at a day / re-mapping boundary counts once
  const merged = [];
  for (const raw of intervals) {
    // Nothing after "now": a PC whose clock runs fast stamps its activity ahead of the server, and a still-running
    // stretch must not turn into a "last logout" in the future (QA, Dec 29).
    if (raw.start >= now) continue;
    const i = raw.end > now ? { ...raw, end: now } : raw;
    const last = merged.at(-1);
    if (last && last.state === i.state && last.deviceId === i.deviceId && Math.abs(last.end - i.start) < 1000) last.end = i.end;
    else merged.push({ ...i });
  }
  const days = new Map();
  const get = (day) => {
    if (!days.has(day)) days.set(day, { day, active: 0, idle: 0, locked: 0, sleep: 0, loggedOut: 0, first: null, last: null, hours: Array.from({ length: 24 }, () => ({ active: 0, idle: 0 })), stretches: [] });
    return days.get(day);
  };
  for (const s of merged) {
    // split at IST midnights (and hours, for the per-hour numbers)
    let t = s.start;
    while (t < s.end) {
      const day = istDay(t);
      const dayEnd = istDayBounds(day)[1].getTime();
      const e = Math.min(s.end, dayEnd);
      const d = get(day);
      d.stretches.push({ state: s.state, start: t, end: e, fullStart: s.start, fullEnd: s.end, deviceId: s.deviceId });
      if (s.state === 'locked') d.locked += (e - t) / 1000;
      else if (s.state === 'sleep') d.sleep += (e - t) / 1000;
      else if (s.state === 'logged_out') d.loggedOut += (e - t) / 1000;
      if (s.state === 'active' || s.state === 'idle') {
        d[s.state] += (e - t) / 1000;
        d.first = d.first === null ? t : Math.min(d.first, t);
        d.last = d.last === null ? e : Math.max(d.last, e);
        let h = t;
        while (h < e) {
          const hourEnd = Math.min(e, h - ((h + IST_OFFSET_MS) % H) + H);
          d.hours[Math.floor(minuteOfDay(h) / 60)][s.state] += (hourEnd - h) / 1000;
          h = hourEnd;
        }
      }
      t = e;
    }
  }
  for (const d of days.values()) {
    d.working = d.active + d.idle;
    d.productivity = pct(d.active, d.working);
    const inSpan = (x) => d.first !== null && x.end > d.first && x.start < d.last;
    const breaks = d.stretches.filter((x) => (x.state === 'locked' || x.state === 'logged_out') && inSpan(x));
    d.breakCount = breaks.length;
    d.break = breaks.reduce((a, x) => a + (Math.min(x.end, d.last) - Math.max(x.start, d.first)) / 1000, 0);
    const idles = d.stretches.filter((x) => x.state === 'idle');
    const longest = idles.reduce((m, x) => ((x.fullEnd - x.fullStart) > (m ? m.fullEnd - m.fullStart : -1) ? x : m), null);
    d.longestIdle = longest ? { sec: (longest.fullEnd - longest.fullStart) / 1000, start: new Date(longest.fullStart), end: new Date(longest.fullEnd) } : null;
    const over = idles.filter((x) => (x.fullEnd - x.fullStart) / 1000 >= limitSec);
    d.idleAlerts = over.map((x) => new Date(x.fullStart));
    d.idleStretches = over.map((x) => ({ start: new Date(x.fullStart), end: new Date(x.fullEnd), sec: (x.fullEnd - x.fullStart) / 1000, deviceId: x.deviceId }));
    d.lastMin = d.last === null ? null : minuteOfDay(d.last - 1);
    d.firstMin = d.first === null ? null : minuteOfDay(d.first);
    delete d.stretches;
  }
  return days;
}

/**
 * One employee's days from `fromDay` to `toDay` (IST), worked out from the status intervals: dayOf(day) gives the
 * per-day numbers (see dayStats). Also: work-day test (Mon-Sat, not a holiday, not before the first PC assignment),
 * the late rule, and "now" from the database clock.
 */
export async function loadEmployeeDays(pool, employeeId, fromDay, toDay, opts = {}) {
  if (!UUID_RE.test(String(employeeId))) throw new HttpError(404, 'Employee not found');
  return loadDays(pool, { employeeId }, fromDay, toDay, opts);
}

/** The same for one PC: all its time, whoever was assigned (also when nobody was). */
export async function loadDeviceDays(pool, deviceId, fromDay, toDay, opts = {}) {
  if (!UUID_RE.test(String(deviceId))) throw new HttpError(404, 'Device not found');
  return loadDays(pool, { deviceId }, fromDay, toDay, opts);
}

async function loadDays(pool, { employeeId = null, deviceId = null }, fromDay, toDay, { env = process.env } = {}) {
  const today = istDay(Date.now());
  const [qFrom] = istDayBounds(fromDay);
  const [, qTo] = istDayBounds(toDay);
  const limitSec = IDLE_ALERT_MINUTES * 60;
  const lateMin = lateAfterMinutes(env);
  const [intervals, holidays, nowRow, sinceAt] = await Promise.all([
    pool.query(
      `SELECT state, device_id, started_at, ended_at FROM monitoring.status_intervals
        WHERE ${deviceId ? 'device_id' : 'employee_id'} = $1 AND started_at < $3 AND ended_at > $2 ORDER BY started_at`,
      [deviceId ?? employeeId, qFrom, qTo]
    ).then((r) => r.rows.map((i) => ({ state: i.state, deviceId: i.device_id, start: Math.max(new Date(i.started_at).getTime(), qFrom.getTime()), end: Math.min(new Date(i.ended_at).getTime(), qTo.getTime()) }))),
    pool.query(
      `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS day FROM public.holidays
        WHERE to_regclass('public.holidays') IS NOT NULL AND holiday_date BETWEEN $1::date AND $2::date`,
      [fromDay, toDay]
    ).then((r) => new Set(r.rows.map((x) => x.day))).catch(() => new Set()), // no holidays table: no holidays
    pool.query('SELECT NOW() AS now').then((r) => r.rows[0].now),
    // monitored since: the first day a PC was assigned / the PC was registered (days before that are not absences)
    (deviceId
      ? pool.query(`SELECT registered_at AS since FROM monitoring.devices WHERE id = $1`, [deviceId])
      : pool.query(`SELECT MIN(valid_from) AS since FROM monitoring.device_assignments WHERE employee_id = $1`, [employeeId]))
      .then((r) => (r.rows[0]?.since ? new Date(r.rows[0].since).getTime() : null)),
  ]);
  const since = sinceAt === null ? null : istDay(sinceAt);
  // On the first monitored day monitoring only began when the PC was registered / assigned: if that was after
  // LATE_AFTER, the first activity that day says nothing about when the person started work (QA, Dec 29: everyone
  // "late" at 12:38 on the day the PCs were moved to a new server).
  const sinceLate = sinceAt !== null && minuteOfDay(sinceAt) >= lateMin;
  if (!since) throw new HttpError(404, deviceId ? 'Device not found' : 'This employee has never had a monitored PC');
  const stats = dayStats(intervals, limitSec);
  const empty = (day) => ({ day, active: 0, idle: 0, working: 0, productivity: null, first: null, last: null, firstMin: null, lastMin: null, break: 0, breakCount: 0, longestIdle: null, idleAlerts: [], idleStretches: [], hours: Array.from({ length: 24 }, () => ({ active: 0, idle: 0 })) });
  return {
    today, now: new Date(nowRow).getTime(), since, holidays, lateMin, limitSec,
    dayOf: (day) => stats.get(day) ?? empty(day),
    isWorkDay: (day) => weekday(day) !== 6 && !holidays.has(day) && day >= since,
    daysIn: (f, t) => { const out = []; for (let d = f; d <= t; d = addDays(d, 1)) out.push(d); return out; },
    late: (d) => d.firstMin !== null && d.firstMin > lateMin && !(sinceLate && d.day === since),
  };
}

export async function employeePerformance(pool, employeeId, period, opts = {}) {
  return performance(pool, { employeeId }, period, opts);
}

/** Performance of one PC (all its time, whoever used it). */
export async function devicePerformance(pool, deviceId, period, opts = {}) {
  return performance(pool, { deviceId }, period, opts);
}

async function performance(pool, who, period, { env = process.env } = {}) {
  const isDay = period.mode === 'day';
  const baseFrom = isDay ? addDays(period.from, -28) : period.prevFrom;
  const { today, now, since, lateMin, dayOf, isWorkDay, daysIn, late } = who.deviceId
    ? await loadDeviceDays(pool, who.deviceId, baseFrom, period.to, { env })
    : await loadEmployeeDays(pool, who.employeeId, baseFrom, period.to, { env });

  /** Totals of a list of days. */
  const sumUp = (list) => {
    const present = list.filter((d) => d.working > 0);
    const active = present.reduce((a, d) => a + d.active, 0);
    const idle = present.reduce((a, d) => a + d.idle, 0);
    const brk = present.reduce((a, d) => a + d.break, 0);
    return {
      present: present.length, active, idle, break: brk, working: active + idle, productivity: pct(active, active + idle),
      avgFullDay: present.length ? (active + idle + brk) / present.length : null,
      avgIdle: present.length ? idle / present.length : null,
      avgFirstMin: avg(present.map((d) => d.firstMin)),
      late: present.filter(late).map((d) => d.day),
    };
  };

  const base = {
    now, today, period, monitoredSince: since, lateAfterMin: lateMin, idleLimitMinutes: IDLE_ALERT_MINUTES, productivityTarget: PRODUCTIVITY_TARGET,
  };

  if (isDay) {
    const d = dayOf(period.from);
    const usualDays = daysIn(baseFrom, addDays(period.from, -1)).map(dayOf).filter((x) => x.working > 0);
    const usualHours = Array.from({ length: 24 }, (_, h) => (usualDays.length ? usualDays.reduce((a, x) => a + x.hours[h].active + x.hours[h].idle, 0) / usualDays.length : 0));
    const hours = d.hours.map((x, h) => ({ hour: h, active: x.active, idle: x.idle, productivity: pct(x.active, x.active + x.idle), usual: usualHours[h] }));
    const worked = hours.filter((x) => x.active + x.idle >= 60);
    const best = worked.reduce((m, x) => (m === null || x.productivity > m.productivity ? x : m), null);
    const worst = worked.reduce((m, x) => (m === null || x.productivity < m.productivity ? x : m), null);
    const ongoingIdle = Boolean(d.longestIdle && period.from === today && now - d.longestIdle.end.getTime() < 90000);
    return {
      ...base,
      day: {
        active: d.active, idle: d.idle, break: d.break, breakCount: d.breakCount, working: d.working, productivity: d.productivity,
        first: d.first ? new Date(d.first) : null, last: d.last ? new Date(d.last) : null, late: late(d),
        longestIdle: d.longestIdle ? { ...d.longestIdle, ongoing: ongoingIdle } : null,
        idleAlerts: d.idleAlerts, workDay: isWorkDay(period.from),
      },
      usual: usualDays.length ? {
        days: usualDays.length,
        productivity: pct(usualDays.reduce((a, x) => a + x.active, 0), usualDays.reduce((a, x) => a + x.working, 0)),
        working: avg(usualDays.map((x) => x.working)), idle: avg(usualDays.map((x) => x.idle)),
        longestIdle: avg(usualDays.map((x) => x.longestIdle?.sec ?? 0)), firstMin: avg(usualDays.map((x) => x.firstMin)),
      } : null,
      hours, bestHour: best, worstHour: worst,
    };
  }

  // ---- week / month / custom
  const inRange = daysIn(period.from, period.to);
  const list = inRange.map(dayOf);
  const elapsed = inRange.filter((day) => day <= today);
  const workDays = elapsed.filter(isWorkDay);
  const absences = workDays.filter((day) => dayOf(day).working === 0 && day < today); // today may still start
  const cur = sumUp(list);
  const prev = sumUp(daysIn(period.prevFrom, period.prevTo).map(dayOf));
  const shown = list.filter((d) => d.working > 0 || (isWorkDay(d.day) && d.day <= today));
  const present = list.filter((d) => d.working > 0);
  const best = present.reduce((m, d) => (m === null || d.productivity > m.productivity ? d : m), null);
  const worst = present.reduce((m, d) => (m === null || d.productivity < m.productivity ? d : m), null);
  const longest = present.reduce((m, d) => (d.longestIdle && (!m || d.longestIdle.sec > m.longestIdle.sec) ? d : m), null);
  return {
    ...base,
    range: {
      ...cur, workDays: workDays.length, absences, presentOfWork: workDays.filter((day) => dayOf(day).working > 0).length,
      breakDays: present.filter((d) => d.breakCount > 0).length,
      longestIdle: longest ? { ...longest.longestIdle, day: longest.day } : null,
      bestDay: best ? { day: best.day, productivity: best.productivity } : null,
      worstDay: worst ? { day: worst.day, productivity: worst.productivity } : null,
    },
    previous: prev.present ? prev : null,
    days: shown.map((d) => ({
      day: d.day, active: d.active, idle: d.idle, break: d.break, working: d.working, productivity: d.productivity,
      first: d.first ? new Date(d.first) : null, late: late(d), workDay: isWorkDay(d.day),
    })),
  };
}
