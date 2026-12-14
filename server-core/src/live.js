import { audit } from './admin.js';
import { withTransaction } from './db.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { connectionConfig, ensureChannel } from './kvs.js';
import { OFFLINE_AFTER_SECONDS } from './presence.js';
import { UUID_RE } from './validate.js';

/** Live-view settings from env (also sent to agents in the heartbeat). */
export function liveSettings(env = process.env) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== undefined ? Number(v) : d);
  return {
    liveEnabled: (env.LIVE_ENABLED ?? 'true') !== 'false',
    dailyCapSeconds: Math.max(0, n(env.LIVE_DAILY_CAP_MINUTES, 500)) * 60,
    channelPrefix: env.KVS_CHANNEL_PREFIX || 'monitoring',
    maxWidth: Math.min(1920, Math.max(640, n(env.LIVE_MAX_WIDTH, 1280))),
    // Plan change C2: standard = 10 FPS at 0.8-1.0 Mbps (default 900 kbps); high quality = 15 FPS.
    fps: Math.min(15, Math.max(2, n(env.LIVE_FPS, 10))),
    targetKbps: Math.min(1000, Math.max(800, n(env.LIVE_TARGET_KBPS, 900))),
    hqFps: Math.min(30, Math.max(2, n(env.LIVE_HQ_FPS, 15))),
    hqTargetKbps: Math.min(4000, Math.max(800, n(env.LIVE_HQ_TARGET_KBPS, 1500))),
  };
}

export const LIVE_QUALITIES = ['standard', 'hq'];

/** Encoder settings for a session's quality. */
export function encoderSettings(quality, settings = liveSettings()) {
  return quality === 'hq'
    ? { quality: 'hq', fps: settings.hqFps, targetKbps: settings.hqTargetKbps, maxWidth: settings.maxWidth }
    : { quality: 'standard', fps: settings.fps, targetKbps: settings.targetKbps, maxWidth: settings.maxWidth };
}

const STALE_LIVE_SECONDS = 45;    // no viewer heartbeat for this long: the viewer is gone
/** Agent heartbeat interval while its PC has an active live session (normal interval: HEARTBEAT_SECONDS). */
export const LIVE_HEARTBEAT_SECONDS = 5;
const NO_MEDIA_SECONDS = 90;      // requested but video never started: failed

/** The device's KVS signaling channel ARN, created on first use. */
export async function deviceChannelArn(pool, kvs, deviceId, settings = liveSettings()) {
  const { rows: [d] } = await pool.query('SELECT kvs_channel_arn FROM monitoring.devices WHERE id = $1', [deviceId]);
  if (!d) throw notFound('Device not found');
  if (d.kvs_channel_arn) return d.kvs_channel_arn;
  const arn = await ensureChannel(kvs, `${settings.channelPrefix}-${deviceId}`);
  await pool.query('UPDATE monitoring.devices SET kvs_channel_arn = $2 WHERE id = $1', [deviceId, arn]);
  return arn;
}

/** For the agent: connect to its channel as MASTER (presigned URL + ICE servers + encoder settings for quality). */
export async function masterConfig(pool, kvs, deviceId, settings = liveSettings(), quality = 'standard') {
  if (!settings.liveEnabled) throw new HttpError(503, 'Live view is disabled');
  const arn = await deviceChannelArn(pool, kvs, deviceId, settings);
  const cfg = await connectionConfig(kvs, arn, 'MASTER');
  return { ...cfg, ...encoderSettings(quality, settings) };
}

/**
 * Plan change C1: what the agent's heartbeat response should say about live view. The agent reports the
 * session it is serving (agentSessionId, or null); the server is the source of truth:
 *   - active session for this PC that the agent isn't serving -> startLive { sessionId, presigned master
 *     URL, ICE servers, encoder settings } (fresh each time, so a lost connection self-heals)
 *   - agent serving a session that is no longer active      -> stopLive { sessionId }
 * While a session is active the agent is asked to heartbeat every LIVE_HEARTBEAT_SECONDS.
 * getMasterConfig is injectable for tests (defaults to KVS).
 */
export async function liveCommandForAgent(pool, kvs, deviceId, agentSessionId, { settings = liveSettings(), getMasterConfig } = {}) {
  const { rows: [active] } = await pool.query(
    `SELECT id, quality FROM monitoring.live_sessions WHERE device_id = $1 AND status IN ('requested', 'live')`,
    [deviceId]
  );
  if (active) {
    if (agentSessionId === active.id) {
      // Carry the current quality so a mid-session change (changeLiveQuality) reaches the agent; it re-encodes
      // at the new fps/bitrate only when these differ from what it already applied (no reconnect).
      return { heartbeatSeconds: LIVE_HEARTBEAT_SECONDS, liveReconfigure: { sessionId: active.id, ...encoderSettings(active.quality, settings) } };
    }
    const cfg = getMasterConfig
      ? { ...(await getMasterConfig(deviceId)), ...encoderSettings(active.quality, settings) }
      : await masterConfig(pool, kvs, deviceId, settings, active.quality);
    return { heartbeatSeconds: LIVE_HEARTBEAT_SECONDS, startLive: { sessionId: active.id, ...cfg } };
  }
  return agentSessionId ? { stopLive: { sessionId: agentSessionId } } : {};
}

/** The agent is connected to the session's channel as master: the viewer may now send its offer. */
export async function markAgentReady(pool, deviceId, sessionId) {
  sessionId = checkId(sessionId);
  const r = await pool.query(
    `UPDATE monitoring.live_sessions SET agent_ready_at = COALESCE(agent_ready_at, NOW())
      WHERE id = $1 AND device_id = $2 AND status IN ('requested', 'live')`,
    [sessionId, deviceId]
  );
  return r.rowCount > 0;
}

/** Seconds of live video watched today (IST), all admins. */
export async function liveUsageToday(pool) {
  const { rows: [r] } = await pool.query(
    `SELECT COALESCE(SUM(media_seconds), 0)::int AS used FROM monitoring.live_sessions
      WHERE media_started_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`
  );
  return r.used;
}

function checkId(v) {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw badRequest('Invalid id');
  return v.toLowerCase();
}

/**
 * Start a live session for an admin. Checks: live enabled, device online and enabled, daily cap left, no
 * other session active (DB-enforced). getViewerConfig(channelArn, clientId) defaults to KVS; tests pass a fake.
 */
export async function startLiveSession(pool, kvs, deviceId, actor, { settings = liveSettings(), getViewerConfig, quality = 'standard' } = {}) {
  deviceId = checkId(deviceId);
  if (!LIVE_QUALITIES.includes(quality)) throw badRequest('quality must be standard or hq');
  if (!settings.liveEnabled) throw new HttpError(503, 'Live view is disabled');
  const { rows: [dev] } = await pool.query(
    `SELECT d.id, d.machine_name, d.status, (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online,
            da.employee_id, e.name AS employee_name
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
      WHERE d.id = $1`,
    [deviceId, OFFLINE_AFTER_SECONDS]
  );
  if (!dev) throw notFound('Device not found');
  if (dev.status === 'disabled') throw badRequest('This PC is disabled');
  if (!dev.online) throw new HttpError(409, 'This PC is offline');
  if (!dev.employee_id) throw new HttpError(409, 'Assign this PC to an employee first (Devices): live view is off until then');
  const used = await liveUsageToday(pool);
  if (used >= settings.dailyCapSeconds) {
    throw new HttpError(429, `Today's live-view limit (${Math.round(settings.dailyCapSeconds / 60)} min) is used up`);
  }

  let session;
  try {
    const { rows } = await pool.query(
      `INSERT INTO monitoring.live_sessions (device_id, employee_id, admin_employee_id, admin_username, quality)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [deviceId, dev.employee_id, actor.employeeId || null, actor.username, quality]
    );
    session = rows[0];
  } catch (err) {
    if (err.code !== '23505') throw err;
    const { rows: [busy] } = await pool.query(
      `SELECT ls.admin_username, d.machine_name, e.name AS employee_name FROM monitoring.live_sessions ls
         JOIN monitoring.devices d ON d.id = ls.device_id LEFT JOIN public.employees e ON e.id = ls.employee_id
        WHERE ls.status IN ('requested', 'live') LIMIT 1`
    );
    throw new HttpError(409, busy
      ? `Another live session is in progress (${busy.admin_username} is viewing ${busy.employee_name ?? busy.machine_name}). Only one at a time.`
      : 'Another live session is in progress. Only one at a time.');
  }

  try {
    const arn = await deviceChannelArn(pool, kvs, deviceId, settings);
    const viewer = getViewerConfig ? await getViewerConfig(arn, session.id) : await connectionConfig(kvs, arn, 'VIEWER', session.id);
    // await audit(pool, actor, 'live_start', {
    //   targetType: 'device', targetId: deviceId,
    //   details: { session: session.id, machine: dev.machine_name, employee: dev.employee_name, quality },
    // });
    return {
      session: { id: session.id, deviceId, machineName: dev.machine_name, employeeName: dev.employee_name, ...encoderSettings(quality, settings) },
      viewer,
      remainingSeconds: settings.dailyCapSeconds - used,
    };
  } catch (err) {
    await finish(pool, session.id, 'failed', 'setup_error');
    throw err;
  }
}

async function finish(db, sessionId, status, reason) {
  const { rows } = await db.query(
    `UPDATE monitoring.live_sessions
        SET status = CASE WHEN media_started_at IS NULL AND $2 <> 'cap_reached' THEN 'failed' ELSE $2 END,
            end_reason = $3, ended_at = NOW(),
            -- Count to NOW() if video was still playing (last heartbeat < 15 s ago, e.g. the admin pressed
            -- Stop), else only to the last heartbeat with video (viewer vanished).
            media_seconds = CASE WHEN media_started_at IS NULL THEN 0
                                 ELSE GREATEST(media_seconds, EXTRACT(EPOCH FROM
                                   (CASE WHEN status = 'live' AND last_media_at >= NOW() - interval '15 seconds' THEN NOW()
                                         ELSE COALESCE(last_media_at, media_started_at) END) - media_started_at)::int) END
      WHERE id = $1 AND status IN ('requested', 'live')
      RETURNING *`,
    [sessionId, status, reason]
  );
  return rows[0] || null;
}

/**
 * Viewer heartbeat (~every 10 s). playing=true while video frames show. Returns the remaining daily
 * allowance; stop=true tells the viewer to hang up (cap reached, or the session was ended elsewhere).
 */
export async function liveHeartbeat(pool, sessionId, actor, { playing = false } = {}, settings = liveSettings()) {
  sessionId = checkId(sessionId);
  return withTransaction(pool, async (db) => {
    const { rows: [s] } = await db.query('SELECT * FROM monitoring.live_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    if (!s) throw notFound('Live session not found');
    if (s.admin_username !== actor.username) throw new HttpError(403, 'Not your live session');
    if (!['requested', 'live'].includes(s.status)) return { stop: true, status: s.status, reason: s.end_reason, remainingSeconds: null, agentReady: false };
    if (playing) {
      await db.query(
        `UPDATE monitoring.live_sessions
            SET status = 'live', media_started_at = COALESCE(media_started_at, NOW()), last_media_at = NOW(),
                media_seconds = EXTRACT(EPOCH FROM NOW() - COALESCE(media_started_at, NOW()))::int
          WHERE id = $1`,
        [sessionId]
      );
    }
    const used = await liveUsageToday(db);
    const remaining = settings.dailyCapSeconds - used;
    if (remaining <= 0) {
      await finish(db, sessionId, 'cap_reached', 'daily_cap');
      await audit(db, actor, 'live_stop', { targetType: 'device', targetId: s.device_id, details: { session: sessionId, reason: 'daily_cap' } });
      return { stop: true, status: 'cap_reached', reason: 'daily_cap', remainingSeconds: 0, agentReady: false };
    }
    return { stop: false, status: playing ? 'live' : s.status, remainingSeconds: remaining, agentReady: !!s.agent_ready_at };
  });
}

/**
 * Change the quality (10 FPS standard / 15 FPS hq) of an in-progress live session. The agent re-encodes at the
 * new rate on its next live heartbeat, without reconnecting. Only the admin who owns the active session may.
 */
export async function changeLiveQuality(pool, sessionId, actor, quality, settings = liveSettings()) {
  sessionId = checkId(sessionId);
  if (!LIVE_QUALITIES.includes(quality)) throw badRequest('quality must be standard or hq');
  const { rows: [s] } = await pool.query(
    `UPDATE monitoring.live_sessions SET quality = $3
       WHERE id = $1 AND admin_username = $2 AND status IN ('requested', 'live') RETURNING device_id`,
    [sessionId, actor.username, quality]
  );
  if (!s) throw new HttpError(409, 'This live session is not active (or not yours)');
  return { quality, ...encoderSettings(quality, settings) };
}

export async function stopLiveSession(pool, sessionId, actor, reason = 'admin_stop') {
  sessionId = checkId(sessionId);
  const s = await finish(pool, sessionId, 'ended', reason);
  if (s) {
    // await audit(pool, actor, 'live_stop', {
    //   targetType: 'device', targetId: s.device_id,
    //   details: { session: sessionId, reason, seconds: s.media_seconds, status: s.status },
    // });
  }
  return s;
}

/** Consumer sweep: close sessions whose viewer vanished or whose video never started. */
export async function sweepLiveSessions(pool) {
  const { rows } = await pool.query(
    `SELECT id, (media_started_at IS NULL) AS no_media FROM monitoring.live_sessions
      WHERE (status = 'requested' AND requested_at < NOW() - make_interval(secs => $1))
         OR (status = 'live' AND last_media_at < NOW() - make_interval(secs => $2))`,
    [NO_MEDIA_SECONDS, STALE_LIVE_SECONDS]
  );
  for (const r of rows) await finish(pool, r.id, 'ended', r.no_media ? 'no_media' : 'viewer_gone');
  return rows.length;
}

export async function listLiveSessions(pool, { limit = 200, deviceId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT ls.*, d.machine_name, e.name AS employee_name, e.employee_no, a.name AS admin_name
       FROM monitoring.live_sessions ls
       JOIN monitoring.devices d ON d.id = ls.device_id
       LEFT JOIN public.employees e ON e.id = ls.employee_id
       LEFT JOIN public.employees a ON a.id = ls.admin_employee_id
      WHERE ($2::uuid IS NULL OR ls.device_id = $2)
      ORDER BY ls.requested_at DESC LIMIT $1`,
    [Math.min(limit, 1000), deviceId]
  );
  return rows;
}

export async function activeLiveSession(pool) {
  const { rows } = await pool.query(
    `SELECT ls.*, d.machine_name, e.name AS employee_name FROM monitoring.live_sessions ls
       JOIN monitoring.devices d ON d.id = ls.device_id LEFT JOIN public.employees e ON e.id = ls.employee_id
      WHERE ls.status IN ('requested', 'live') LIMIT 1`
  );
  return rows[0] || null;
}
