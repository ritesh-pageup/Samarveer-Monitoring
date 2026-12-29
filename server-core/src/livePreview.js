import { audit } from './admin.js';
import { withTransaction } from './db.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { MIN_MULTI_VIEWER_AGENT } from './live.js';
import { compareVersions } from './overview.js';
import { OFFLINE_AFTER_SECONDS } from './presence.js';
import { checkScreenId, enforceScreenLimit, lockAdminScreens } from './screens.js';
import { UUID_RE } from './validate.js';

/**
 * Card live view: the Devices page streams a small (240p, ~2 FPS) picture of every PC on the page, up to 9, instead
 * of its last screenshot. Independent of full live view (live.js): its own tables, its own signaling channel per PC
 * ("<deviceId>.p"), its own publisher slot on the PC, and its own daily limit.
 *
 *   view     one Devices page on one screen (browser tab, screens.js). Starting a view ends the previous view of the
 *            same screen only (page switch), so other screens and other admins keep theirs; an admin may have up to 4
 *            screens with live open. The per-admin daily limit counts view time, once per page (not per card). One
 *            audit entry per view. Ends on stop, on a newer view of its screen, when the page stops sending heartbeats
 *            (VIEW_STALE_SECONDS), when the limit runs out, or when a 5th screen takes over ('screen_limit').
 *   preview  one card's stream from one PC to one viewer. Every card watching the same PC shares the PC's one stream
 *            (stream_id): the agent (0.5.6+) encodes once and sends to each viewer, up to LIVE_PREVIEW_MAX_VIEWERS_PER_PC.
 *            Older agents serve one viewer: a second card shows "busy". The agent learns of the stream in its
 *            heartbeat (previewCommandForAgent), like full live view.
 *
 * Settings: LIVE_PREVIEW_ENABLED (true), LIVE_PREVIEW_DAILY_CAP_MINUTES (480, per admin), LIVE_PREVIEW_MAX_TOTAL
 * (108 card viewers at once, all admins), LIVE_PREVIEW_MAX_VIEWERS_PER_PC (8), LIVE_PREVIEW_WIDTH (426 px = 240p),
 * LIVE_PREVIEW_FPS (2), LIVE_PREVIEW_KBPS (150).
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
    maxTotal: n(env.LIVE_PREVIEW_MAX_TOTAL, 108, 1, 1000),
    maxViewersPerPc: n(env.LIVE_PREVIEW_MAX_VIEWERS_PER_PC, 8, 1, 10),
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
export async function endView(db, viewId, reason) {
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
 * Start card streams for the PCs on a Devices page (in page order, at most 9). Ends the previous view of the same
 * screen (screenId: the browser tab) and makes room under the admin's screen limit.
 * Returns { viewId, remainingSeconds, encoder, cards: [{ deviceId, state, previewId?, viewer? }] } where state is
 *   starting     stream requested (viewer = signed signaling URL + ICE servers for this card)
 *   offline | unassigned | disabled | unavailable | update_agent
 *   busy         the PC already streams to another card and its agent (< 0.5.6) serves one viewer
 *   full         the PC already streams to LIVE_PREVIEW_MAX_VIEWERS_PER_PC cards
 *   limit        too many card viewers at once (all admins)
 * getViewerConfig(channel, clientId) is injectable for tests (defaults to the live provider).
 */
export async function startPreviewView(pool, live, actor, deviceIds, { settings = previewSettings(), getViewerConfig, seq = null, screenId = null } = {}) {
  const clientSeq = Number.isSafeInteger(Number(seq)) && seq !== null && seq !== '' ? Number(seq) : null;
  const screen = checkScreenId(screenId);
  if (!Array.isArray(deviceIds)) throw badRequest('deviceIds must be a list');
  const ids = [...new Set(deviceIds.map((d) => checkId(String(d), 'device id')))];
  if (ids.length > MAX_PREVIEW_CARDS) throw badRequest(`At most ${MAX_PREVIEW_CARDS} cards per page`);
  if (!settings.enabled) throw new HttpError(503, 'Card live view is off (Settings)');

  const { view, cards } = await withTransaction(pool, async (db) => {
    // Serialize this admin's live starts: rapid page switching can't leave two views of one screen open, and
    // concurrent starts can't pass the screen limit.
    await lockAdminScreens(db, actor.username);
    // This screen's open views (none for an old page without a screen id: it never replaces anything but itself).
    const { rows: open } = screen ? await db.query(
      `SELECT id, client_seq FROM monitoring.live_preview_views
        WHERE admin_username = $1 AND screen_id = $2 AND ended_at IS NULL`, [actor.username, screen]) : { rows: [] };
    // A start the page already gave up on (rapid page switching) that arrives after the same tab's newer start: refuse
    // it. Only the same tab's numbers are compared (each PC's clock differs).
    if (clientSeq !== null && open.some((v) => v.client_seq !== null && Number(v.client_seq) > clientSeq)) {
      throw new HttpError(409, 'A newer Devices page is already showing live cards');
    }
    for (const v of open) await endView(db, v.id, 'replaced');
    await enforceScreenLimit(db, actor.username, screen);

    const used = await previewUsedToday(db, actor.username);
    if (used >= settings.dailyCapSeconds) {
      throw new HttpError(429, `Today's card live view limit (${Math.round(settings.dailyCapSeconds / 3600 * 10) / 10} h) is used up: cards show screenshots`);
    }
    const { rows: [v] } = await db.query(
      `INSERT INTO monitoring.live_preview_views (admin_username, admin_employee_id, client_seq, screen_id) VALUES ($1, $2, $3, $4) RETURNING *`,
      [actor.username, actor.employeeId || null, clientSeq, screen]
    );
    v.remainingSeconds = settings.dailyCapSeconds - used;

    const out = await addCards(db, v, ids, settings, actor);
    return { view: v, cards: out };
  });

  try {
    await attachViewers(pool, live, cards, getViewerConfig);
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
 * Add cards for these PCs to view `v` (inside the caller's transaction): one preview row each that can stream, joining
 * the PC's running stream when there is one, or the reason it can't (offline, busy, ...). One audit entry for the
 * started ones. Returns [{ deviceId, machineName, state, previewId? }] in `ids` order.
 */
async function addCards(db, v, ids, settings, actor) {
  if (!ids.length) return [];
  const { rows: devs } = await db.query(
    `SELECT d.id, d.machine_name, d.status, d.archived_at, d.agent_version, da.employee_id,
            (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
      WHERE d.id = ANY($1::uuid[])`,
    [ids, OFFLINE_AFTER_SECONDS]
  );
  const byId = new Map(devs.map((d) => [d.id, d]));
  // One stream per PC however many admins / screens watch it: lock the PCs (sorted: no deadlock between two pages)
  // so two concurrent starts can't create two streams for one PC.
  for (const id of [...ids].sort()) await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`preview-pc:${id}`]);
  let { rows: [{ n: active }] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM monitoring.live_previews WHERE status IN ('requested', 'live')`);
  const { rows: streams } = await db.query(
    `SELECT device_id, MIN(stream_id::text)::uuid AS stream_id, COUNT(*)::int AS viewers, MIN(agent_ready_at) AS ready_at
       FROM monitoring.live_previews WHERE device_id = ANY($1::uuid[]) AND status IN ('requested', 'live')
      GROUP BY device_id`, [ids]);
  const streamOf = new Map(streams.map((r) => [r.device_id, r]));

  const out = [];
  for (const id of ids) {
    const d = byId.get(id);
    const st = streamOf.get(id);
    const multi = d?.agent_version && compareVersions(d.agent_version, MIN_MULTI_VIEWER_AGENT) >= 0;
    let state = null;
    if (!d || d.archived_at) state = 'unavailable';
    else if (d.status === 'disabled') state = 'disabled';
    else if (!d.online) state = 'offline';
    else if (!d.employee_id) state = 'unassigned';
    else if (!d.agent_version || compareVersions(d.agent_version, MIN_PREVIEW_AGENT) < 0) state = 'update_agent';
    else if (st && !multi) state = 'busy';
    else if (st && st.viewers >= settings.maxViewersPerPc) state = 'full';
    else if (active >= settings.maxTotal) state = 'limit';
    if (state) { out.push({ deviceId: id, machineName: d?.machine_name ?? null, state }); continue; }
    // Join the PC's running stream (already connected: ready at once), or start a new one (stream id = this row).
    const { rows: [p] } = await db.query(
      `WITH n AS (SELECT gen_random_uuid() AS id)
       INSERT INTO monitoring.live_previews (id, view_id, device_id, stream_id, agent_ready_at)
       SELECT n.id, $1, $2, COALESCE($3::uuid, n.id), $4 FROM n RETURNING id`,
      [v.id, id, st?.stream_id ?? null, st?.ready_at ?? null]
    );
    active += 1;
    out.push({ deviceId: id, machineName: d.machine_name, state: 'starting', previewId: p.id });
  }
  const started = out.filter((c) => c.previewId);
  if (started.length) {
    await audit(db, actor, 'live_preview', {
      details: { view: v.id, count: started.length, machines: started.map((c) => c.machineName) },
    });
  }
  return out;
}

/** Signed signaling URL + ICE servers for every card that streams (after the transaction). */
async function attachViewers(pool, live, cards, getViewerConfig) {
  for (const c of cards) {
    if (!c.previewId) continue;
    const channel = live ? await live.channel(pool, c.deviceId, 'preview') : `${c.deviceId}.p`;
    c.viewer = getViewerConfig ? await getViewerConfig(channel, c.previewId) : await live.viewer(channel, c.previewId);
  }
}

/**
 * The page's PCs changed (a status refresh re-sorted or re-filtered them, or the admin paged): change the open view in
 * place instead of starting a new one, so the cards that stay keep streaming. Cards of PCs no longer on the page end
 * ('page_changed'); new PCs get cards (same rules as a start). Returns { viewId, cards } where a card that stays has
 * state 'kept', or { stop, reason } when the view has ended (the page then starts a new one).
 */
export async function updatePreviewView(pool, live, actor, viewId, deviceIds, { settings = previewSettings(), getViewerConfig } = {}) {
  viewId = checkId(viewId, 'view id');
  if (!Array.isArray(deviceIds)) throw badRequest('deviceIds must be a list');
  const ids = [...new Set(deviceIds.map((d) => checkId(String(d), 'device id')))];
  if (ids.length > MAX_PREVIEW_CARDS) throw badRequest(`At most ${MAX_PREVIEW_CARDS} cards per page`);
  const result = await withTransaction(pool, async (db) => {
    await lockAdminScreens(db, actor.username);
    const { rows: [v] } = await db.query('SELECT * FROM monitoring.live_preview_views WHERE id = $1 FOR UPDATE', [viewId]);
    if (!v) throw notFound('Card view not found');
    if (v.admin_username !== actor.username) throw new HttpError(403, 'Not your card view');
    if (v.ended_at) return { stop: true, reason: v.end_reason };
    if (!settings.enabled) { await endView(db, viewId, 'disabled'); return { stop: true, reason: 'disabled' }; }
    await db.query('UPDATE monitoring.live_preview_views SET last_seen_at = NOW() WHERE id = $1', [viewId]);
    const { rows: current } = await db.query(
      `SELECT id, device_id FROM monitoring.live_previews WHERE view_id = $1 AND status IN ('requested', 'live')`, [viewId]);
    const want = new Set(ids);
    const gone = current.filter((p) => !want.has(p.device_id)).map((p) => p.id);
    if (gone.length) {
      await db.query(
        `UPDATE monitoring.live_previews
            SET status = CASE WHEN media_started_at IS NULL THEN 'failed' ELSE 'ended' END, ended_at = NOW(), end_reason = 'page_changed'
          WHERE id = ANY($1::uuid[]) AND status IN ('requested', 'live')`, [gone]);
    }
    const kept = new Map(current.filter((p) => want.has(p.device_id)).map((p) => [p.device_id, p.id]));
    const added = await addCards(db, v, ids.filter((id) => !kept.has(id)), settings, actor);
    const addedBy = new Map(added.map((c) => [c.deviceId, c]));
    return { cards: ids.map((id) => (kept.has(id) ? { deviceId: id, state: 'kept', previewId: kept.get(id) } : addedBy.get(id))) };
  });
  if (result.stop) return result;
  await attachViewers(pool, live, result.cards.filter((c) => c.state !== 'kept'), getViewerConfig);
  return { viewId, cards: result.cards.map(({ machineName, ...c }) => c) };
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
  // Every card watching this PC shares one stream: the agent serves stream_id (= the first card's id).
  const { rows: [active] } = await pool.query(
    `SELECT p.stream_id AS id FROM monitoring.live_previews p JOIN monitoring.live_preview_views v ON v.id = p.view_id AND v.ended_at IS NULL
      WHERE p.device_id = $1 AND p.status IN ('requested', 'live')
      ORDER BY p.requested_at LIMIT 1`,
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
  // Nothing to stream: while any Devices page with live cards is open, check in every PREVIEW_HEARTBEAT_SECONDS
  // anyway, so a card that asks for this PC starts within ~5 s instead of the normal 15 s heartbeat.
  const warm = (await anyOpenView(pool)) ? { heartbeatSeconds: PREVIEW_HEARTBEAT_SECONDS } : {};
  return agentPreviewId ? { ...warm, stopPreview: { previewId: agentPreviewId } } : warm;
}

/** Is any card view open (its page sent a heartbeat in the last 30 s)? Cached for 5 s: every agent heartbeat asks. */
let openViewCache = { at: 0, value: false };
async function anyOpenView(pool) {
  if (Date.now() - openViewCache.at < 5000) return openViewCache.value;
  const { rows: [r] } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM monitoring.live_preview_views
                     WHERE ended_at IS NULL AND last_seen_at > NOW() - interval '30 seconds') AS open`);
  openViewCache = { at: Date.now(), value: r.open };
  return r.open;
}
/** Tests: forget the cached answer. */
export function forgetOpenViewCache() { openViewCache = { at: 0, value: false }; }

/** The PC is connected to its preview channel as master (previewId = the stream it serves): every card of that stream may now offer. */
export async function markPreviewReady(pool, deviceId, previewId) {
  previewId = checkId(previewId, 'preview id');
  const r = await pool.query(
    `UPDATE monitoring.live_previews SET agent_ready_at = COALESCE(agent_ready_at, NOW())
      WHERE stream_id = $1 AND device_id = $2 AND status IN ('requested', 'live')`,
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
