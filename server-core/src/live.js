import { audit } from './admin.js';
import { withTransaction } from './db.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { compareVersions } from './overview.js';
import { OFFLINE_AFTER_SECONDS } from './presence.js';
import { checkScreenId, enforceScreenLimit, lockAdminScreens } from './screens.js';
import { UUID_RE } from './validate.js';

/** First agent that streams one PC to several viewers at once (older agents: one viewer per PC). */
export const MIN_MULTI_VIEWER_AGENT = '0.5.6';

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
    // Several admins / screens may watch at once. Each viewer of a PC adds that PC's upload (≈ 1 Mbps standard).
    maxViewersPerPc: Math.min(10, Math.max(1, n(env.LIVE_MAX_VIEWERS_PER_PC, 4))),
    maxSessions: Math.min(200, Math.max(1, n(env.LIVE_MAX_SESSIONS, 20))),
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

/**
 * `live` below is the live provider (liveProvider.js: self-hosted signaling + TURN, or Amazon KVS): it names the
 * PC's channel and signs the connect URLs. Tests pass null plus fake getMasterConfig / getViewerConfig.
 */

/** For the agent: connect to its channel as MASTER (signed URL + ICE servers + encoder settings for quality). */
export async function masterConfig(pool, live, deviceId, settings = liveSettings(), quality = 'standard') {
  if (!settings.liveEnabled) throw new HttpError(503, 'Live view is disabled');
  const channel = await live.channel(pool, deviceId);
  const cfg = await live.master(channel);
  return { ...cfg, ...encoderSettings(quality, settings) };
}

/**
 * Plan change C1: what the agent's heartbeat response should say about live view. The agent reports the
 * session it is serving (agentSessionId, or null); the server is the source of truth:
 *   - active session for this PC that the agent isn't serving -> startLive { sessionId, presigned master
 *     URL, ICE servers, encoder settings } (fresh each time, so a lost connection self-heals)
 *   - agent serving a session that is no longer active      -> stopLive { sessionId }
 * While a session is active the agent is asked to heartbeat every LIVE_HEARTBEAT_SECONDS.
 * getMasterConfig is injectable for tests (defaults to the live provider).
 */
export async function liveCommandForAgent(pool, live, deviceId, agentSessionId, { settings = liveSettings(), getMasterConfig } = {}) {
  // Everyone watching this PC shares one stream (stream_id = the first viewer's session id). Its quality is the
  // highest any viewer picked: one encode serves them all.
  const { rows: [active] } = await pool.query(
    `SELECT stream_id AS id, CASE WHEN bool_or(quality = 'hq') THEN 'hq' ELSE 'standard' END AS quality
       FROM monitoring.live_sessions WHERE device_id = $1 AND status IN ('requested', 'live')
      GROUP BY stream_id ORDER BY MIN(requested_at) LIMIT 1`,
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
      : await masterConfig(pool, live, deviceId, settings, active.quality);
    return { heartbeatSeconds: LIVE_HEARTBEAT_SECONDS, startLive: { sessionId: active.id, ...cfg } };
  }
  return agentSessionId ? { stopLive: { sessionId: agentSessionId } } : {};
}

/** The agent is connected to its channel as master (sessionId = the stream it serves): every viewer of it may now offer. */
export async function markAgentReady(pool, deviceId, sessionId) {
  sessionId = checkId(sessionId);
  const r = await pool.query(
    `UPDATE monitoring.live_sessions SET agent_ready_at = COALESCE(agent_ready_at, NOW())
      WHERE stream_id = $1 AND device_id = $2 AND status IN ('requested', 'live')`,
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
 * Start a live session for an admin on one screen (screenId: the browser tab). Checks: live enabled, device online and
 * enabled, daily cap left, viewers per PC and sessions in total. Several admins and screens may watch at once: viewers of
 * the same PC share its stream (agent 0.5.6+; older agents serve one viewer). A newer start on the same screen replaces
 * that screen's session; the admin's screen limit (screens.js) ends the oldest other screen.
 * getViewerConfig(channel, clientId) defaults to the live provider; tests pass a fake.
 */
export async function startLiveSession(pool, live, deviceId, actor, { settings = liveSettings(), getViewerConfig, quality = 'standard', screenId = null } = {}) {
  deviceId = checkId(deviceId);
  const screen = checkScreenId(screenId);
  if (!LIVE_QUALITIES.includes(quality)) throw badRequest('quality must be standard or hq');
  if (!settings.liveEnabled) throw new HttpError(503, 'Live view is disabled');
  const { rows: [dev] } = await pool.query(
    `SELECT d.id, d.machine_name, d.status, d.agent_version, (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online,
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
  const multi = !!dev.agent_version && compareVersions(dev.agent_version, MIN_MULTI_VIEWER_AGENT) >= 0;

  const session = await withTransaction(pool, async (db) => {
    await lockAdminScreens(db, actor.username);
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`live-pc:${deviceId}`]);
    // A screen shows one live view: a newer start on this tab replaces its previous session.
    if (screen) {
      const { rows: mine } = await db.query(
        `SELECT id FROM monitoring.live_sessions WHERE admin_username = $1 AND screen_id = $2 AND status IN ('requested', 'live')`,
        [actor.username, screen]);
      for (const r of mine) await finishLiveSession(db, r.id, 'ended', 'replaced');
    }
    await enforceScreenLimit(db, actor.username, screen);

    const { rows: viewers } = await db.query(
      `SELECT ls.stream_id, ls.agent_ready_at, ls.admin_username, a.name AS admin_name
         FROM monitoring.live_sessions ls LEFT JOIN public.employees a ON a.id = ls.admin_employee_id
        WHERE ls.device_id = $1 AND ls.status IN ('requested', 'live') ORDER BY ls.requested_at`, [deviceId]);
    if (viewers.length && !multi) {
      const who = viewers[0].admin_name || viewers[0].admin_username;
      throw new HttpError(409, `${who} is already watching this PC. Its agent (${dev.agent_version}) streams to one viewer at a time: update it to ${MIN_MULTI_VIEWER_AGENT} or later so several people can watch.`);
    }
    if (viewers.length >= settings.maxViewersPerPc) {
      throw new HttpError(409, `This PC already has ${viewers.length} viewers (the most at once is ${settings.maxViewersPerPc}). Try again when one closes.`);
    }
    const { rows: [{ n: total }] } = await db.query(
      `SELECT COUNT(*)::int AS n FROM monitoring.live_sessions WHERE status IN ('requested', 'live')`);
    if (total >= settings.maxSessions) {
      throw new HttpError(409, `${total} live views are running (the most at once is ${settings.maxSessions}). Try again shortly.`);
    }
    // Join the PC's running stream (already connected: ready at once), or start a new one (stream id = this session).
    const stream = viewers.find((r) => r.stream_id) ?? null;
    const { rows: [row] } = await db.query(
      `WITH n AS (SELECT gen_random_uuid() AS id)
       INSERT INTO monitoring.live_sessions (id, device_id, employee_id, admin_employee_id, admin_username, quality, stream_id, screen_id, agent_ready_at)
       SELECT n.id, $1, $2, $3, $4, $5, COALESCE($6::uuid, n.id), $7, $8 FROM n RETURNING *`,
      [deviceId, dev.employee_id, actor.employeeId || null, actor.username, quality, stream?.stream_id ?? null, screen,
        viewers.find((r) => r.agent_ready_at)?.agent_ready_at ?? null]
    );
    return row;
  });

  try {
    const channel = live ? await live.channel(pool, deviceId) : deviceId;
    const viewer = getViewerConfig ? await getViewerConfig(channel, session.id) : await live.viewer(channel, session.id);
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
    await finishLiveSession(pool, session.id, 'failed', 'setup_error');
    throw err;
  }
}

/** End a session (idempotent), counting its video time. */
export async function finishLiveSession(db, sessionId, status, reason) {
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
      await finishLiveSession(db, sessionId, 'cap_reached', 'daily_cap');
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
  const s = await finishLiveSession(pool, sessionId, 'ended', reason);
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
  for (const r of rows) await finishLiveSession(pool, r.id, 'ended', r.no_media ? 'no_media' : 'viewer_gone');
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
  return (await activeLiveSessions(pool))[0] || null;
}

/** Every live view running now (newest first), with who watches which PC. */
export async function activeLiveSessions(pool) {
  const { rows } = await pool.query(
    `SELECT ls.*, d.machine_name, e.name AS employee_name, a.name AS admin_name FROM monitoring.live_sessions ls
       JOIN monitoring.devices d ON d.id = ls.device_id LEFT JOIN public.employees e ON e.id = ls.employee_id
       LEFT JOIN public.employees a ON a.id = ls.admin_employee_id
      WHERE ls.status IN ('requested', 'live') ORDER BY ls.requested_at DESC`
  );
  return rows;
}
