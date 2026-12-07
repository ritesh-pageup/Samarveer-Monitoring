import { withTransaction } from './db.js';
import { OFFLINE_AFTER_SECONDS } from './presence.js';
import { deriveIntervals, istDaysBetween } from './timeline.js';

/**
 * Rebuild one session's status_intervals from its events, then recompute daily_summary for every IST day
 * the session touches (old and new extent). The open interval of a running session ends "now" while the
 * device is online, else at its last heartbeat. Clears dirty_at only if no new events arrived meanwhile.
 * Returns false if the session no longer exists.
 */
export async function rollupSession(pool, sessionId) {
  return withTransaction(pool, async (db) => {
    const { rows: [s] } = await db.query(
      `SELECT s.id, s.device_id, s.started_at, s.ended_at,
              s.dirty_at::text AS dirty_token, -- exact (microseconds); a JS Date would round to ms
              d.last_seen, (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online,
              NOW() AS now
         FROM monitoring.sessions s JOIN monitoring.devices d ON d.id = s.device_id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [sessionId, OFFLINE_AFTER_SECONDS]
    );
    if (!s) return false;

    const { rows: events } = await db.query(
      `SELECT type, at, payload AS data FROM monitoring.activity_events
        WHERE session_id = $1 ORDER BY at, received_at`,
      [sessionId]
    );
    const lastEventAt = events.length ? events.at(-1).at : s.started_at;
    let endAt = s.ended_at ?? (s.online ? s.now : (s.last_seen ?? lastEventAt));
    // Agent clocks can run ahead of the server's: never end before the session's own last event.
    if (!s.ended_at && endAt < lastEventAt) endAt = lastEventAt;

    const { rows: assignments } = await db.query(
      `SELECT employee_id, valid_from, valid_to FROM monitoring.device_assignments
        WHERE device_id = $1 ORDER BY valid_from`,
      [s.device_id]
    );
    // Split at re-mapping moments so each piece belongs to the employee mapped at that time.
    const intervals = attribute(deriveIntervals({ startedAt: s.started_at, endAt }, events), assignments);

    // Days to recompute: where the session's intervals were before, and where they are now.
    const { rows: [old] } = await db.query(
      `SELECT MIN(started_at) AS lo, MAX(ended_at) AS hi FROM monitoring.status_intervals WHERE session_id = $1`,
      [sessionId]
    );
    const days = new Set(intervals.length ? istDaysBetween(intervals[0].start, intervals.at(-1).end) : []);
    if (old.lo) for (const d of istDaysBetween(old.lo, old.hi)) days.add(d);

    await db.query('DELETE FROM monitoring.status_intervals WHERE session_id = $1', [sessionId]);
    if (intervals.length) {
      await db.query(
        `INSERT INTO monitoring.status_intervals (device_id, session_id, employee_id, state, started_at, ended_at)
         SELECT $1, $2, u.emp, u.state, u.s, u.e
           FROM unnest($3::uuid[], $4::text[], $5::timestamptz[], $6::timestamptz[]) AS u(emp, state, s, e)`,
        [s.device_id, sessionId, intervals.map((i) => i.employeeId),
          intervals.map((i) => i.state), intervals.map((i) => i.start), intervals.map((i) => i.end)]
      );
    }
    for (const day of [...days].sort()) await recomputeDay(db, s.device_id, day);

    await db.query(
      'UPDATE monitoring.sessions SET dirty_at = NULL WHERE id = $1 AND dirty_at IS NOT DISTINCT FROM $2::timestamptz',
      [sessionId, s.dirty_token]
    );
    return true;
  });
}

/**
 * Cut intervals at assignment boundaries and tag each piece with the employee mapped at that time. Time when
 * the PC had no employee (before an admin assigned it) stays unassigned (null): it isn't counted for anyone.
 */
export function attribute(intervals, assignments) {
  if (!assignments.length) return intervals.map((i) => ({ ...i, employeeId: null }));
  const spans = assignments.map((a) => ({
    from: new Date(a.valid_from).getTime(),
    to: a.valid_to ? new Date(a.valid_to).getTime() : Infinity,
    employeeId: a.employee_id,
  }));
  const cuts = [...new Set(spans.flatMap((a) => [a.from, a.to]).filter(Number.isFinite))].sort((x, y) => x - y);
  const who = (t) => spans.findLast((a) => a.from <= t && t < a.to)?.employeeId ?? null;
  const out = [];
  for (const iv of intervals) {
    let s = iv.start.getTime();
    const e = iv.end.getTime();
    for (const c of cuts) {
      // Cut only where the mapped employee actually changes.
      if (c > s && c < e && who(c) !== who(s)) {
        out.push({ state: iv.state, start: new Date(s), end: new Date(c), employeeId: who(s) });
        s = c;
      }
    }
    out.push({ state: iv.state, start: new Date(s), end: new Date(e), employeeId: who(s) });
  }
  return out;
}

/** daily_summary rows of one device + IST day, from ALL its intervals clipped to that day. */
export async function recomputeDay(db, deviceId, day) {
  await db.query('DELETE FROM monitoring.daily_summary WHERE device_id = $1 AND day = $2', [deviceId, day]);
  await db.query(
    `WITH b AS (
       SELECT ($2::date)::timestamp AT TIME ZONE 'Asia/Kolkata' AS ds,
              ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata' AS de
     ), c AS (
       SELECT i.employee_id, i.state, i.session_id,
              GREATEST(i.started_at, b.ds) AS s, LEAST(i.ended_at, b.de) AS e
         FROM monitoring.status_intervals i, b
        WHERE i.device_id = $1 AND i.employee_id IS NOT NULL
          AND i.started_at < b.de AND i.ended_at > b.ds
     )
     INSERT INTO monitoring.daily_summary
       (device_id, employee_id, day, active_seconds, idle_seconds, locked_seconds, logged_out_seconds,
        sleep_seconds, first_active_at, last_active_at, session_count, updated_at)
     SELECT $1, employee_id, $2::date,
            ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM e - s)) FILTER (WHERE state = 'active'), 0)),
            ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM e - s)) FILTER (WHERE state = 'idle'), 0)),
            ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM e - s)) FILTER (WHERE state = 'locked'), 0)),
            ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM e - s)) FILTER (WHERE state = 'logged_out'), 0)),
            ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM e - s)) FILTER (WHERE state = 'sleep'), 0)),
            MIN(s) FILTER (WHERE state IN ('active', 'idle')),
            MAX(e) FILTER (WHERE state IN ('active', 'idle')),
            COUNT(DISTINCT session_id), NOW()
       FROM c
      GROUP BY employee_id`,
    [deviceId, day]
  );
}

/** Process up to `limit` dirty sessions, oldest first. Returns how many were rebuilt. */
export async function runRollups(pool, { limit = 50 } = {}) {
  const { rows } = await pool.query(
    `SELECT id FROM monitoring.sessions WHERE dirty_at IS NOT NULL ORDER BY dirty_at LIMIT $1`,
    [limit]
  );
  let n = 0;
  for (const r of rows) if (await rollupSession(pool, r.id)) n += 1;
  return n;
}

/**
 * Open sessions grow with time even without new events (the current state keeps accruing). Mark those of
 * recently-seen devices dirty so today's totals stay current. Call about once a minute.
 */
export async function touchOpenSessions(pool) {
  const res = await pool.query(
    `UPDATE monitoring.sessions s SET dirty_at = NOW()
       FROM monitoring.devices d
      WHERE d.id = s.device_id AND s.ended_at IS NULL AND s.dirty_at IS NULL
        AND d.last_seen >= NOW() - interval '10 minutes'`
  );
  return res.rowCount;
}
