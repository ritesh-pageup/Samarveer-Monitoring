import { audit } from './admin.js';
import { withTransaction } from './db.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { compareVersions } from './overview.js';
import { OFFLINE_AFTER_SECONDS } from './presence.js';
import { UUID_RE } from './validate.js';

/**
 * Card live view: the Devices page streams a small (240p, ~2 FPS) picture of every PC on the page, up to 9, instead
 * of its last screenshot. Independent of full live view (live.js): its own tables, its own signaling channel per PC
 * ("<deviceId>.p"), its own publisher slot on the PC, and its own daily limit.
 *
 *   view     one Devices page shown to one admin. Starting a view ends that admin's previous one (page switch, second
 *            tab), so a closed page's streams can't linger. The per-admin daily limit counts view time, once per page
 *            (not per card). One audit entry per view. Ends on stop, on a newer view, when the page stops sending
 *            heartbeats (VIEW_STALE_SECONDS), or when the limit runs out.
 *   preview  one card's stream from one PC. A PC streams to one card at a time (another admin's card shows "in use").
 *            The PC's agent learns of it in its heartbeat (previewCommandForAgent), like full live view.
 *
 * Settings: LIVE_PREVIEW_ENABLED (true), LIVE_PREVIEW_DAILY_CAP_MINUTES (480, per admin), LIVE_PREVIEW_MAX_TOTAL
 * (27 streams at once, all admins), LIVE_PREVIEW_WIDTH (426 px = 240p), LIVE_PREVIEW_FPS (2), LIVE_PREVIEW_KBPS (150).
 */

export const MAX_PREVIEW_CARDS = 9;
export const MIN_PREVIEW_AGENT = '0.5.4';  // first agent with the second (preview) publisher
const VIEW_STALE_SECONDS = 30;             // the page sends a heartbeat every ~10 s
const AGENT_WAIT_SECONDS = 60;             // agents check in every 15 s; then 5 s while streaming
export const PREVIEW_HEARTBEAT_SECONDS = 5;

export function previewSettings(env = process.env) {
  const n = (v, d, lo, hi) => {
    const x = Number(v);
    return Number.isFinite(x) && v !== '' && v !== undefined ? Math.min(hi, Math.max(lo, x)) : d;
  };
  return {
    enabled: (env.LIVE_PREVIEW_ENABLED ?? 'true') !== 'false',
    dailyCapSeconds: n(env.LIVE_PREVIEW_DAILY_CAP_MINUTES, 480, 0, 1440) * 60,
    maxTotal: n(env.LIVE_PREVIEW_MAX_TOTAL, 27, 1, 500),
    maxWidth: n(env.LIVE_PREVIEW_WIDTH, 426, 160, 854),
    fps: n(env.LIVE_PREVIEW_FPS, 2, 1, 5),
    targetKbps: n(env.LIVE_PREVIEW_KBPS, 150, 100, 400),
  };
}

const checkId = (v, what = 'id') => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw badRequest(`Invalid ${what}`);
  return v.toLowerCase();
};

/** Seconds of card live view this admin used today (IST): view time, not per card. */
export async function previewUsedToday(db, username) {
  const { rows: [r] } = await db.query(
    `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM COALESCE(ended_at, last_seen_at) - started_at)), 0)::int AS used
       FROM monitoring.live_preview_views
      WHERE admin_username = $1
        AND started_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
    [username]
  );
  return r.used;
}

/** End a view and its card streams (idempotent). */
async function endView(db, viewId, reason) {
  await db.query(
    `UPDATE monitoring.live_preview_views SET ended_at = NOW(), end_reason = $2
      WHERE id = $1 AND ended_at IS NULL`,
    [viewId, reason]
  );
  await db.query(
    `UPDATE monitoring.live_previews
        SET status = CASE WHEN media_started_at IS NULL THEN 'failed' ELSE 'ended' END, ended_at = NOW(), end_reason = $2
      WHERE view_id = $1 AND status IN ('requested', 'live')`,
    [viewId, reason]
  );
}

/**
 * Start card streams for the PCs on a Devices page (in page order, at most 9). Ends the admin's previous view.
 * Returns { viewId, remainingSeconds, encoder, cards: [{ deviceId, state, previewId?, viewer? }] } where state is
 *   starting     stream requested (viewer = signed signaling URL + ICE servers for this card)
 *   offline | unassigned | disabled | unavailable | update_agent | busy (another admin's card) | limit (too many streams)
 * getViewerConfig(channel, clientId) is injectable for tests (defaults to the live provider).
 */
export async function startPreviewView(pool, live, actor, deviceIds, { settings = previewSettings(), getViewerConfig, seq = null } = {}) {
  const clientSeq = Number.isSafeInteger(Number(seq)) && seq !== null && seq !== '' ? Number(seq) : null;
  if (!Array.isArray(deviceIds)) throw badRequest('deviceIds must be a list');
  const ids = [...new Set(deviceIds.map((d) => checkId(String(d), 'device id')))];
  if (ids.length > MAX_PREVIEW_CARDS) throw badRequest(`At most ${MAX_PREVIEW_CARDS} cards per page`);
  if (!settings.enabled) throw new HttpError(503, 'Card live view is off (Settings)');

  const { view, cards } = await withTransaction(pool, async (db) => {
    // Serialize this admin's starts: rapid page switching can't leave two views (and their streams) open.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`preview:${actor.username}`]);
    const { rows: open } = await db.query(
      'SELECT id, client_seq FROM monitoring.live_preview_views WHERE admin_username = $1 AND ended_at IS NULL', [actor.username]);
    // A start the page already gave up on (rapid page switching) that arrives after the newer page's start: refuse it.
    if (clientSeq !== null && open.some((v) => v.client_seq !== null && Number(v.client_seq) > clientSeq)) {
      throw new HttpError(409, 'A newer Devices page is already showing live cards');
    }
    for (const v of open) await endView(db, v.id, 'replaced');

    const used = await previewUsedToday(db, actor.username);
    if (used >= settings.dailyCapSeconds) {
      throw new HttpError(429, `Today's card live view limit (${Math.round(settings.dailyCapSeconds / 3600 * 10) / 10} h) is used up: cards show screenshots`);
    }
    const { rows: [v] } = await db.query(
      `INSERT INTO monitoring.live_preview_views (admin_username, admin_employee_id, client_seq) VALUES ($1, $2, $3) RETURNING *`,
      [actor.username, actor.employeeId || null, clientSeq]
    );
    v.remainingSeconds = settings.dailyCapSeconds - used;

    const { rows: devs } = await db.query(
      `SELECT d.id, d.machine_name, d.status, d.archived_at, d.agent_version, da.employee_id,
              (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online
         FROM monitoring.devices d
         LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
        WHERE d.id = ANY($1::uuid[])`,
      [ids, OFFLINE_AFTER_SECONDS]
    );
    const byId = new Map(devs.map((d) => [d.id, d]));
    let { rows: [{ n: active }] } = await db.query(
      `SELECT COUNT(*)::int AS n FROM monitoring.live_previews WHERE status IN ('requested', 'live')`);

    const out = [];
    for (const id of ids) {
      const d = byId.get(id);
      let state = null;
      if (!d || d.archived_at) state = 'unavailable';
      else if (d.status === 'disabled') state = 'disabled';
      else if (!d.online) state = 'offline';
      else if (!d.employee_id) state = 'unassigned';
      else if (!d.agent_version || compareVersions(d.agent_version, MIN_PREVIEW_AGENT) < 0) state = 'update_agent';
      else if (active >= settings.maxTotal) state = 'limit';
      if (state) { out.push({ deviceId: id, machineName: d?.machine_name ?? null, state }); continue; }
      await db.query('SAVEPOINT card');
      try {
        const { rows: [p] } = await db.query(
          'INSERT INTO monitoring.live_previews (view_id, device_id) VALUES ($1, $2) RETURNING id', [v.id, id]);
        await db.query('RELEASE SAVEPOINT card');
        active += 1;
        out.push({ deviceId: id, machineName: d.machine_name, state: 'starting', previewId: p.id });
      } catch (err) {
        await db.query('ROLLBACK TO SAVEPOINT card');
        if (err.code !== '23505') throw err;
        out.push({ deviceId: id, machineName: d.machine_name, state: 'busy' }); // another admin's card streams it
      }
    }
    const started = out.filter((c) => c.previewId);
    if (started.length) {
      await audit(db, actor, 'live_preview', {
        details: { view: v.id, count: started.length, machines: started.map((c) => c.machineName) },
      });
    }
    return { view: v, cards: out };
  });

  try {
    for (const c of cards) {
      if (!c.previewId) continue;
      const channel = live ? await live.channel(pool, c.deviceId, 'preview') : `${c.deviceId}.p`;
      c.viewer = getViewerConfig ? await getViewerConfig(channel, c.previewId) : await live.viewer(channel, c.previewId);
    }
  } catch (err) {
    await endView(pool, view.id, 'setup_error');
    throw err;
  }
  return {
    viewId: view.id,
    remainingSeconds: view.remainingSeconds,
    encoder: { maxWidth: settings.maxWidth, fps: settings.fps, targetKbps: settings.targetKbps },
    cards: cards.map(({ machineName, ...c }) => c),
  };
}

/**
 * The page's heartbeat (~every 10 s): keeps the view alive, records which cards show video (playing = preview ids),
 * enforces the daily limit. Returns { stop, reason?, remainingSeconds, cards: [{ previewId, deviceId, status, agentReady, endReason }] }.
 */
export async function previewHeartbeat(pool, viewId, actor, { playing = [] } = {}, settings = previewSettings()) {
  viewId = checkId(viewId, 'view id');
  const playingIds = (Array.isArray(playing) ? playing : []).filter((p) => typeof p === 'string' && UUID_RE.test(p)).slice(0, MAX_PREVIEW_CARDS);
  return withTransaction(pool, async (db) => {
    const { rows: [v] } = await db.query('SELECT * FROM monitoring.live_preview_views WHERE id = $1 FOR UPDATE', [viewId]);
    if (!v) throw notFound('Card view not found');
    if (v.admin_username !== actor.username) throw new HttpError(403, 'Not your card view');
    if (v.ended_at) return { stop: true, reason: v.end_reason, remainingSeconds: null, cards: [] };
    await db.query('UPDATE monitoring.live_preview_views SET last_seen_at = NOW() WHERE id = $1', [viewId]);
    if (playingIds.length) {
      await db.query(
        `UPDATE monitoring.live_previews SET status = 'live', media_started_at = COALESCE(media_started_at, NOW())
          WHERE view_id = $1 AND id = ANY($2::uuid[]) AND status IN ('requested', 'live')`,
        [viewId, playingIds]
      );
    }
    const remaining = settings.dailyCapSeconds - await previewUsedToday(db, actor.username);
    if (remaining <= 0 || !settings.enabled) {
      const reason = settings.enabled ? 'daily_cap' : 'disabled';
      await endView(db, viewId, reason);
      return { stop: true, reason, remainingSeconds: Math.max(0, remaining), cards: [] };
    }
    const { rows } = await db.query(
      `SELECT id, device_id, status, agent_ready_at IS NOT NULL AS agent_ready, end_reason
         FROM monitoring.live_previews WHERE view_id = $1`, [viewId]);
    return {
      stop: false,
      remainingSeconds: remaining,
      cards: rows.map((r) => ({ previewId: r.id, deviceId: r.device_id, status: r.status, agentReady: r.agent_ready, endReason: r.end_reason })),
    };
  });
}

/** The page closed or switched: end its view and every card stream (the agents stop on their next heartbeat). */
export async function stopPreviewView(pool, viewId, actor, reason = 'page_closed') {
  viewId = checkId(viewId, 'view id');
  return withTransaction(pool, async (db) => {
    const { rows: [v] } = await db.query('SELECT admin_username, ended_at FROM monitoring.live_preview_views WHERE id = $1 FOR UPDATE', [viewId]);
    if (!v) return { stopped: false };
    if (v.admin_username !== actor.username) throw new HttpError(403, 'Not your card view');
    await endView(db, viewId, String(reason).slice(0, 40));
    return { stopped: !v.ended_at };
  });
}

/**
 * What the PC's heartbeat response says about card streams. The agent reports the preview it serves (or null):
 *   active preview it isn't serving -> startPreview { previewId, signed master URL, ICE servers, 240p encoder }
 *   serving one that is no longer active -> stopPreview { previewId }
 * While a preview is active the agent heartbeats every PREVIEW_HEARTBEAT_SECONDS.
 */
export async function previewCommandForAgent(pool, live, deviceId, agentPreviewId, { settings = previewSettings(), getMasterConfig } = {}) {
  const { rows: [active] } = await pool.query(
    `SELECT p.id FROM monitoring.live_previews p JOIN monitoring.live_preview_views v ON v.id = p.view_id AND v.ended_at IS NULL
      WHERE p.device_id = $1 AND p.status IN ('requested', 'live')`,
    [deviceId]
  );
  if (active) {
    if (agentPreviewId === active.id) return { heartbeatSeconds: PREVIEW_HEARTBEAT_SECONDS };
    const encoder = { maxWidth: settings.maxWidth, fps: settings.fps, targetKbps: settings.targetKbps };
    const cfg = getMasterConfig ? await getMasterConfig(deviceId) : await live.master(await live.channel(pool, deviceId, 'preview'));
    const startPreview = { ...cfg, ...encoder, previewId: active.id, sessionId: active.id };
    if (agentPreviewId) return { heartbeatSeconds: PREVIEW_HEARTBEAT_SECONDS, stopPreview: { previewId: agentPreviewId }, startPreview };
    return { heartbeatSeconds: PREVIEW_HEARTBEAT_SECONDS, startPreview };
  }
  return agentPreviewId ? { stopPreview: { previewId: agentPreviewId } } : {};
}

/** The PC is connected to the card's preview channel as master: the card's viewer may now send its offer. */
export async function markPreviewReady(pool, deviceId, previewId) {
  previewId = checkId(previewId, 'preview id');
  const r = await pool.query(
    `UPDATE monitoring.live_previews SET agent_ready_at = COALESCE(agent_ready_at, NOW())
      WHERE id = $1 AND device_id = $2 AND status IN ('requested', 'live')`,
    [previewId, deviceId]
  );
  return r.rowCount > 0;
}

/** Worker sweep: close views whose page went away, and card streams the PC never picked up. Returns counts. */
export async function sweepPreviews(pool) {
  const { rows: stale } = await pool.query(
    `SELECT id FROM monitoring.live_preview_views
      WHERE ended_at IS NULL AND last_seen_at < NOW() - make_interval(secs => $1)`, [VIEW_STALE_SECONDS]);
  for (const v of stale) await endView(pool, v.id, 'viewer_gone');
  const { rowCount: noAgent } = await pool.query(
    `UPDATE monitoring.live_previews SET status = 'failed', ended_at = NOW(), end_reason = 'agent_no_response'
      WHERE status = 'requested' AND agent_ready_at IS NULL AND requested_at < NOW() - make_interval(secs => $1)`,
    [AGENT_WAIT_SECONDS]
  );
  return { views: stale.length, noAgent };
}

/** Rewrite a merged heartbeat response so the shorter interval wins when both full live view and a card stream run. */
export function mergeAgentCommands(liveCmd, previewCmd) {
  const out = { ...liveCmd, ...previewCmd };
  const hs = [liveCmd.heartbeatSeconds, previewCmd.heartbeatSeconds].filter(Boolean);
  if (hs.length) out.heartbeatSeconds = Math.min(...hs);
  return out;
}
