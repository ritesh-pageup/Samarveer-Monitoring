import { withTransaction } from './db.js';
import { badRequest } from './errors.js';
import { recordScreenshot } from './screenshots.js';
import { isoDate, str, uuid } from './validate.js';

/** Event types the agent may send. Phase 1 produces the session/lifecycle ones; the rest are accepted now. */
export const EVENT_TYPES = new Set([
  'agent_start',
  'session_start', 'session_end',
  'lock', 'unlock', 'logon', 'logoff',
  'sleep', 'resume',
  'idle', 'active',
  'screenshot', // Phase 2: sent after the image is in S3; eventId = screenshot id
]);
const SESSION_END_REASONS = new Set(['shutdown', 'service_stop', 'unclean']);
export const MAX_BATCH = 100;

/**
 * Validate an agent batch: { events: [{ eventId, type, at, sessionId, data? }] }.
 * Returns normalized events; throws 400 on the first bad one.
 */
export function parseEventBatch(body) {
  const list = body?.events;
  if (!Array.isArray(list) || list.length === 0) throw badRequest('events must be a non-empty array');
  if (list.length > MAX_BATCH) throw badRequest(`events cannot exceed ${MAX_BATCH} per request`);
  return list.map((e, i) => {
    const at = `events[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw badRequest(`${at} must be an object`);
    try {
      const type = str(e, 'type', { required: true, max: 40 });
      if (!EVENT_TYPES.has(type)) throw badRequest(`type '${type}' is not supported`);
      const data = e.data ?? null;
      if (data !== null && (typeof data !== 'object' || Array.isArray(data))) throw badRequest('data must be an object');
      if (data && JSON.stringify(data).length > 4000) throw badRequest('data is too large');
      return {
        eventId: uuid(e, 'eventId', { required: true }),
        type,
        at: isoDate(e, 'at', { required: true }).toISOString(),
        sessionId: uuid(e, 'sessionId', { required: true }),
        data,
      };
    } catch (err) {
      err.message = `${at}: ${err.message}`;
      throw err;
    }
  });
}

/**
 * Write a device's events to Postgres. Idempotent: an event already stored (SQS redelivery, agent retry)
 * is skipped along with its side effects. Session rows are maintained from session_start / session_end;
 * a session_start closes any other open session of the device as 'unclean' (lost shutdown).
 * Every session that changes is marked dirty, so the rollup job rebuilds its time-tracking intervals.
 * Returns { inserted, duplicates }.
 */
export async function applyEvents(pool, deviceId, events) {
  const ordered = [...events].sort((a, b) => a.at.localeCompare(b.at));
  return withTransaction(pool, async (db) => {
    let inserted = 0;
    const touched = new Set();
    for (const e of ordered) {
      if (e.type === 'screenshot') {
        // Screenshots get their own table (deduped on id) instead of a row in activity_events.
        if (await recordScreenshot(db, deviceId, e)) inserted += 1;
        continue;
      }
      const res = await db.query(
        `INSERT INTO monitoring.activity_events (event_id, device_id, session_id, type, at, payload)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (event_id) DO NOTHING`,
        [e.eventId, deviceId, e.sessionId, e.type, e.at, e.data]
      );
      if (res.rowCount === 0) continue;
      inserted += 1;
      touched.add(e.sessionId);

      if (e.type === 'session_start') {
        await db.query(
          `INSERT INTO monitoring.sessions (id, device_id, started_at, boot_time)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET started_at = LEAST(monitoring.sessions.started_at, EXCLUDED.started_at),
                                          boot_time = COALESCE(EXCLUDED.boot_time, monitoring.sessions.boot_time)`,
          [e.sessionId, deviceId, e.at, safeDate(e.data?.bootTime)]
        );
        // Any other session still open started before this one and never sent session_end: close it at its
        // last known event. A late-arriving real session_end overwrites this below.
        await db.query(
          `UPDATE monitoring.sessions s
              SET ended_at = COALESCE(
                    (SELECT MAX(at) FROM monitoring.activity_events ev WHERE ev.session_id = s.id), s.started_at),
                  end_reason = 'unclean', dirty_at = NOW()
            WHERE s.device_id = $1 AND s.id <> $2 AND s.ended_at IS NULL AND s.started_at < $3`,
          [deviceId, e.sessionId, e.at]
        );
      } else if (e.type === 'session_end') {
        const reason = SESSION_END_REASONS.has(e.data?.reason) ? e.data.reason : 'service_stop';
        await db.query(
          `INSERT INTO monitoring.sessions (id, device_id, started_at, ended_at, end_reason)
           VALUES ($1, $2, $3, $3, $4)
           ON CONFLICT (id) DO UPDATE SET ended_at = EXCLUDED.ended_at, end_reason = EXCLUDED.end_reason`,
          [e.sessionId, deviceId, e.at, reason]
        );
        if (reason !== 'unclean') {
          // Clean stop of the device's latest session: offline is expected, so no disconnect alert, even if
          // the agent's final 'stopping' heartbeat was lost. (Compares agent timestamps only, never server
          // time, so agent clock skew can't misfire this.)
          const latest = await db.query(
            `SELECT 1 FROM monitoring.sessions s
              WHERE s.device_id = $1 AND s.started_at > (SELECT started_at FROM monitoring.sessions WHERE id = $2)`,
            [deviceId, e.sessionId]
          );
          if (latest.rowCount === 0) {
            await db.query(
              `UPDATE monitoring.devices SET status = 'offline', updated_at = NOW() WHERE id = $1 AND status = 'online'`,
              [deviceId]
            );
            await db.query(
              `UPDATE monitoring.alerts SET resolved_at = NOW()
                WHERE device_id = $1 AND kind = 'agent_offline' AND resolved_at IS NULL`,
              [deviceId]
            );
          }
        }
      } else {
        // session_start may have been lost or not arrived yet; make sure the session exists.
        await db.query(
          `INSERT INTO monitoring.sessions (id, device_id, started_at) VALUES ($1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET started_at = LEAST(monitoring.sessions.started_at, EXCLUDED.started_at)`,
          [e.sessionId, deviceId, e.at]
        );
      }
    }
    if (touched.size) {
      await db.query('UPDATE monitoring.sessions SET dirty_at = NOW() WHERE id = ANY($1::uuid[])', [[...touched]]);
    }
    return { inserted, duplicates: ordered.length - inserted };
  });
}

function safeDate(v) {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
