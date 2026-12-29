/**
 * Pure time-tracking rules: a session's ordered events -> state intervals -> per-day totals.
 * No database here, so the rules are easy to test and to change.
 *
 * States: active | idle | locked | logged_out | sleep
 *   working = active + idle      break = locked + logged_out      productivity = active / working
 */
export const STATES = ['active', 'idle', 'locked', 'logged_out', 'sleep'];
export const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata, no DST

/** Next state after an event. `ctx.beforeSleep` remembers the state to restore after resume. */
function transition(state, e, ctx) {
  switch (e.type) {
    case 'session_start':
      // Sets the INITIAL state only (booted to the logon screen = logged out until logon); it must never
      // undo a state change, e.g. an idle back-dated to the session start.
      if (ctx.changed) return state;
      return e.data && Object.hasOwn(e.data, 'windowsUser') && !e.data.windowsUser ? 'logged_out' : 'active';
    case 'lock':
      return state === 'sleep' ? state : 'locked';
    case 'unlock':
    case 'logon':
      return state === 'sleep' ? state : 'active';
    case 'logoff':
      return 'logged_out';
    case 'idle':
      if (missedReturn(state, ctx)) return 'idle';
      return state === 'active' ? 'idle' : state;     // idle only means something while unlocked
    case 'active':
      if (missedReturn(state, ctx)) return 'active';
      return state === 'idle' ? 'active' : state;
    case 'sleep':
      if (state !== 'sleep') ctx.beforeSleep = state;
      return 'sleep';
    case 'resume':
      if (state !== 'sleep') return state;
      // Back from sleep: still locked / logged out if it was; otherwise the user is back (the agent also
      // restarts idle detection from "active" after resume).
      return ctx.beforeSleep === 'locked' || ctx.beforeSleep === 'logged_out' ? ctx.beforeSleep : 'active';
    default:
      return state; // session_end, agent_start, screenshot, unknown: no state change
  }
}

/**
 * The agent sends idle/active only from a signed-in, unlocked desktop. One arriving while we still have the PC as
 * locked / signed out means its unlock / sign-in notification never came (seen: a sign-out, Fast Startup "shut down",
 * then a sign-in Windows didn't report): the person is back. Within RETURN_GRACE_MS of the lock it is ignored instead:
 * Win+L is itself a key press, so an "active" can land on the lock's own timestamp.
 */
const RETURN_GRACE_MS = 60000;
function missedReturn(state, ctx) {
  return (state === 'locked' || state === 'logged_out') && ctx.t - ctx.since >= RETURN_GRACE_MS;
}

/**
 * @param {{ startedAt: Date|string, endAt: Date|string }} session  endAt = session end, or "now" if still open
 * @param {{ type: string, at: Date|string, data?: object }[]} events  this session's events, any order
 * @returns {{ state: string, start: Date, end: Date }[]}  contiguous, non-overlapping, merged
 */
export function deriveIntervals(session, events) {
  const start = new Date(session.startedAt).getTime();
  const end = new Date(session.endAt).getTime();
  if (!(end > start)) return [];
  // Same timestamp: session_start first (it opens the session), then arrival order.
  const first = (e) => (e.type === 'session_start' ? 0 : 1);
  const sorted = [...events]
    .map((e, i) => ({ ...e, t: new Date(e.at).getTime(), i }))
    .sort((a, b) => a.t - b.t || first(a) - first(b) || a.i - b.i);

  const ctx = { beforeSleep: null, changed: false };
  let state = 'active';
  let since = start;
  const out = [];
  const close = (until) => {
    if (until > since) {
      const last = out.at(-1);
      if (last && last.state === state && last.end.getTime() === since) last.end = new Date(until);
      else out.push({ state, start: new Date(since), end: new Date(until) });
    }
  };
  for (const e of sorted) {
    const t = Math.min(Math.max(e.t, start), end); // clamp events outside the session window
    ctx.t = t;
    ctx.since = since;
    const next = transition(state, e, ctx);
    if (e.type !== 'session_start' && next !== state) ctx.changed = true;
    if (next !== state) {
      close(t);
      state = next;
      since = t;
    }
  }
  close(end);
  return out;
}

/** IST calendar day (YYYY-MM-DD) of an instant. */
export function istDay(t) {
  return new Date(new Date(t).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** [start, end) of an IST day as Dates. */
export function istDayBounds(day) {
  const s = Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS;
  return [new Date(s), new Date(s + 86400000)];
}

/** Every IST day touched by [start, end). */
export function istDaysBetween(start, end) {
  const days = [];
  let d = istDay(start);
  const last = istDay(new Date(new Date(end).getTime() - 1));
  while (d <= last) {
    days.push(d);
    d = istDay(istDayBounds(d)[1]);
  }
  return days;
}

/**
 * Per-day totals for a list of intervals (clipped to IST days).
 * @returns {Map<string, {active,idle,locked,logged_out,sleep, firstActive: Date|null, lastActive: Date|null}>}
 */
export function summarizeByDay(intervals) {
  const days = new Map();
  for (const iv of intervals) {
    for (const day of istDaysBetween(iv.start, iv.end)) {
      const [ds, de] = istDayBounds(day);
      const s = Math.max(iv.start.getTime(), ds.getTime());
      const e = Math.min(iv.end.getTime(), de.getTime());
      if (e <= s) continue;
      if (!days.has(day)) days.set(day, { active: 0, idle: 0, locked: 0, logged_out: 0, sleep: 0, firstActive: null, lastActive: null });
      const sum = days.get(day);
      sum[iv.state] += (e - s) / 1000;
      if (iv.state === 'active' || iv.state === 'idle') {
        if (!sum.firstActive || s < sum.firstActive.getTime()) sum.firstActive = new Date(s);
        if (!sum.lastActive || e > sum.lastActive.getTime()) sum.lastActive = new Date(e);
      }
    }
  }
  return days;
}
