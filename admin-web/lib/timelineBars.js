import { fmtTime } from './format';

/**
 * Day timelines as bars: a window of whole IST hours (default 08:00-20:00, widened when anyone was at work outside
 * it), and per person the segments to draw. A bar shows time at work (working / idle) and the breaks in between;
 * sleep and the hours before the first or after the last moment at work (overnight sign-out) stay empty.
 *
 * @param people  [{ id, group, timeline: [{ state, group, start: Date, end: Date }] }]
 * @param dayStartMs  IST midnight of the day (ms)
 * @param nowMs   database "now"
 */
export function timelineBars(people, { dayStartMs, nowMs, hours = [8, 20], fixed = false }) {
  const work = (p) => p.timeline.filter((s) => s.group === 'working' || s.group === 'idle');
  const segsOf = new Map(people.map((p) => {
    const w = work(p);
    if (!w.length) return [p.id, []];
    const first = w[0].start.getTime();
    const last = p.group === 'break' ? nowMs : w.at(-1).end.getTime();
    return [p.id, p.timeline
      .filter((s) => s.state !== 'sleep' && s.group !== 'offline' && (s.group !== 'break' || (s.end.getTime() > first && s.start.getTime() < last)))
      .map((s) => (s.group === 'break' ? { ...s, start: new Date(Math.max(first, s.start.getTime())), end: new Date(Math.min(last, s.end.getTime())) } : s))
      // Under a minute: nothing to show (they drew as zero-length "On break 12:39–12:39" slivers)
      .filter((s) => s.end.getTime() - s.start.getTime() >= 60000)];
  }));
  let [lo, hi] = hours;
  if (!fixed) {
    for (const segs of segsOf.values()) for (const s of segs) {
      lo = Math.min(lo, Math.floor((s.start.getTime() - dayStartMs) / 3600000));
      hi = Math.max(hi, Math.ceil((s.end.getTime() - dayStartMs) / 3600000));
    }
  }
  lo = Math.max(0, lo); hi = Math.min(24, hi);
  const w0 = dayStartMs + lo * 3600000;
  const span = (hi - lo) * 3600000;
  const toPct = (ms) => Math.min(100, Math.max(0, ((ms - w0) * 100) / span));
  const step = hi - lo > 12 ? 6 : hi - lo > 6 ? 4 : 2;
  const ticks = [];
  for (let h = lo; h <= hi; h += step) ticks.push({ label: `${String(h).padStart(2, '0')}:00`, pct: toPct(dayStartMs + h * 3600000) });
  const nowPct = nowMs >= w0 && nowMs <= w0 + span ? toPct(nowMs) : null;
  const LABEL = { working: 'Working', idle: 'Idle', break: 'On break' };
  const segments = (id) => (segsOf.get(id) ?? []).map((s) => ({
    group: s.group, left: toPct(s.start.getTime()), width: Math.max(0.4, toPct(s.end.getTime()) - toPct(s.start.getTime())),
    title: `${LABEL[s.group]} ${fmtTime(s.start)}–${fmtTime(s.end)}`,
  }));
  return { ticks, nowPct, segments, toPct, lo, hi };
}
