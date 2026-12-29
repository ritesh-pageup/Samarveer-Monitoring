import { finishLiveSession } from './live.js';
import { endView } from './livePreview.js';

/**
 * Screens: each browser tab of the panel sends its own random screen id with live requests (card view and full live
 * view). An admin may keep live view open on up to LIVE_MAX_SCREENS_PER_ADMIN screens at once (default 4), e.g. the
 * Devices page on two monitors and two full live views; opening live on one more screen ends it on the screen that
 * started live longest ago (end reason 'screen_limit', which that screen shows). Logging in itself is not limited.
 */

const SCREEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function maxScreensPerAdmin(env = process.env) {
  const n = Number(env.LIVE_MAX_SCREENS_PER_ADMIN);
  return Number.isFinite(n) && env.LIVE_MAX_SCREENS_PER_ADMIN !== '' && env.LIVE_MAX_SCREENS_PER_ADMIN !== undefined
    ? Math.min(20, Math.max(1, Math.round(n))) : 4;
}

/** A valid screen id, or null (an old page without one: each of its views / sessions then counts as its own screen). */
export function checkScreenId(v) {
  return typeof v === 'string' && SCREEN_RE.test(v) ? v : null;
}

/** Serialize one admin's live starts (cards and full live), so concurrent starts can't exceed the screen limit. */
export async function lockAdminScreens(db, username) {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`screens:${username}`]);
}

/**
 * Make room for live on `screenId`: end live on this admin's other screens beyond (maxScreens - 1), oldest first.
 * Call inside the transaction, after lockAdminScreens. Returns how many screens were ended.
 */
export async function enforceScreenLimit(db, username, screenId, maxScreens = maxScreensPerAdmin()) {
  const { rows } = await db.query(
    `SELECT key, MAX(started) AS started, array_agg(kind) AS kinds, array_agg(id) AS ids FROM (
       SELECT COALESCE(screen_id, 'view:' || id::text) AS key, started_at AS started, 'view' AS kind, id
         FROM monitoring.live_preview_views WHERE admin_username = $1 AND ended_at IS NULL
       UNION ALL
       SELECT COALESCE(screen_id, 'live:' || id::text), requested_at, 'live', id
         FROM monitoring.live_sessions WHERE admin_username = $1 AND status IN ('requested', 'live')
     ) x
     WHERE key IS DISTINCT FROM $2
     GROUP BY key ORDER BY MAX(started) DESC`,
    [username, screenId]
  );
  const over = rows.slice(Math.max(0, maxScreens - 1));
  for (const s of over) {
    for (let i = 0; i < s.ids.length; i++) {
      if (s.kinds[i] === 'view') await endView(db, s.ids[i], 'screen_limit');
      else await finishLiveSession(db, s.ids[i], 'ended', 'screen_limit');
    }
  }
  return over.length;
}
