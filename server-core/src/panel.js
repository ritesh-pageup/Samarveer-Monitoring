import crypto from 'node:crypto';
import { withTransaction } from './db.js';
import { audit } from './admin.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { OFFLINE_AFTER_SECONDS, SHUTDOWN_AFTER_LOGOFF_SECONDS } from './presence.js';
import { istDayBounds } from './timeline.js';
import { UUID_RE } from './validate.js';

// Device panel (UI redesign): edit details, archive, on-demand screenshot, and the per-device queries behind the
// device detail page (sessions, events, state changes).

const checkId = (v) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw badRequest('Invalid device id');
  return v.toLowerCase();
};
export const MAX_TAGS = 10;
const cleanTags = (tags) => {
  const list = (Array.isArray(tags) ? tags : String(tags ?? '').split(','))
    .map((t) => String(t).trim().replace(/\s+/g, ' ')).filter(Boolean);
  const seen = new Map();
  for (const t of list) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); // keep the first spelling
  const unique = [...seen.values()];
  if (unique.length > MAX_TAGS) throw badRequest(`At most ${MAX_TAGS} tags`);
  if (unique.some((t) => t.length > 30)) throw badRequest('A tag can be at most 30 characters');
  return unique;
};

/** Location (desk / room text) and tags. Audited as device_edit with before/after. */
export async function updateDeviceDetails(pool, deviceId, { location, tags }, actor) {
  deviceId = checkId(deviceId);
  const loc = String(location ?? '').trim().replace(/\s+/g, ' ');
  if (loc.length > 200) throw badRequest('Location can be at most 200 characters');
  const nextTags = cleanTags(tags);
  return withTransaction(pool, async (db) => {
    const { rows: [cur] } = await db.query(
      'SELECT machine_name, location, tags FROM monitoring.devices WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [deviceId]);
    if (!cur) throw notFound('Device not found');
    const same = (cur.location ?? '') === loc && JSON.stringify(cur.tags) === JSON.stringify(nextTags);
    if (same) return { changed: false };
    await db.query('UPDATE monitoring.devices SET location = $2, tags = $3, updated_at = NOW() WHERE id = $1',
      [deviceId, loc || null, nextTags]);
    await audit(db, actor, 'device_edit', {
      targetType: 'device', targetId: deviceId,
      details: { machine: cur.machine_name, from: { location: cur.location, tags: cur.tags }, to: { location: loc || null, tags: nextTags } },
    });
    return { changed: true };
  });
}

/**
 * Archive = the redesign's "delete": hidden from every list, its token stops working and re-registering is refused
 * (status disabled), but its history stays for reports and the audit log. Uninstall the agent first.
 */
export async function archiveDevice(pool, deviceId, actor) {
  deviceId = checkId(deviceId);
  return withTransaction(pool, async (db) => {
    const { rows: [d] } = await db.query(
      `UPDATE monitoring.devices
          SET archived_at = NOW(), status = 'disabled', token_hash = $2, capture_requested_at = NULL, updated_at = NOW()
        WHERE id = $1 AND archived_at IS NULL RETURNING machine_name`,
      [deviceId, crypto.randomBytes(32).toString('hex')]
    );
    if (!d) throw notFound('Device not found');
    await db.query(`UPDATE monitoring.alerts SET resolved_at = NOW() WHERE device_id = $1 AND resolved_at IS NULL`, [deviceId]);
    await audit(db, actor, 'device_archive', { targetType: 'device', targetId: deviceId, details: { machine: d.machine_name } });
    return { archived: true };
  });
}

/**
 * Restore an archived or disabled PC: back in the lists as 'offline', and its agent may report / re-register again.
 * An archived PC's old token was revoked, so its agent has to be installed again (that re-registers it). The current
 * assignment, if any, is kept. Audited as device_restore.
 */
export async function restoreDevice(pool, deviceId, actor) {
  deviceId = checkId(deviceId);
  return withTransaction(pool, async (db) => {
    const { rows: [d] } = await db.query(
      `UPDATE monitoring.devices d
          SET archived_at = NULL, status = 'offline', updated_at = NOW()
         FROM (SELECT id, archived_at FROM monitoring.devices WHERE id = $1 FOR UPDATE) old
        WHERE d.id = old.id AND (d.archived_at IS NOT NULL OR d.status = 'disabled')
        RETURNING d.machine_name, old.archived_at IS NOT NULL AS was_archived`,
      [deviceId]
    );
    if (!d) {
      const exists = await db.query('SELECT 1 FROM monitoring.devices WHERE id = $1', [deviceId]);
      if (!exists.rowCount) throw notFound('Device not found');
      throw badRequest('This PC is not archived or disabled');
    }
    await audit(db, actor, 'device_restore', {
      targetType: 'device', targetId: deviceId, details: { machine: d.machine_name, from: d.was_archived ? 'archived' : 'disabled' },
    });
    return { restored: true, wasArchived: d.was_archived };
  });
}

/** Archived and disabled PCs, for the Devices page's "Archived & disabled" section. Newest change first. */
export async function removedDevices(pool) {
  const { rows } = await pool.query(
    `SELECT d.id, d.machine_name, d.os_version, d.agent_version, d.last_seen, d.uninstalled_at, d.archived_at, d.updated_at,
            d.archived_at IS NOT NULL AS archived,
            e.id AS employee_id, e.name AS employee_name, e.employee_no,
            (SELECT a.at FROM monitoring.audit_log a
              WHERE a.target_type = 'device' AND a.target_id = d.id AND a.action IN ('device_disable', 'device_archive')
              ORDER BY a.at DESC LIMIT 1) AS removed_at,
            (SELECT COALESCE(ae.name, a.actor_username) FROM monitoring.audit_log a LEFT JOIN public.employees ae ON ae.id = a.actor_employee_id
              WHERE a.target_type = 'device' AND a.target_id = d.id AND a.action IN ('device_disable', 'device_archive')
              ORDER BY a.at DESC LIMIT 1) AS removed_by
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
      WHERE d.archived_at IS NOT NULL OR d.status = 'disabled'
      ORDER BY COALESCE(d.archived_at, d.updated_at) DESC`
  );
  return rows;
}

/** Ask the PC for one screenshot now: delivered in its next heartbeat (within ~15 s). Assigned, online PCs only. */
export async function requestScreenshot(pool, deviceId, actor) {
  deviceId = checkId(deviceId);
  return withTransaction(pool, async (db) => {
    const { rows: [d] } = await db.query(
      `SELECT d.machine_name, d.status, d.archived_at, d.capture_requested_at > NOW() - INTERVAL '20 seconds' AS pending,
              (d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $2)) AS online,
              EXISTS (SELECT 1 FROM monitoring.device_assignments da WHERE da.device_id = d.id AND da.valid_to IS NULL) AS assigned
         FROM monitoring.devices d WHERE d.id = $1 FOR UPDATE`,
      [deviceId, OFFLINE_AFTER_SECONDS]
    );
    if (!d || d.archived_at) throw notFound('Device not found');
    if (d.status === 'disabled') throw badRequest('This PC is disabled');
    if (!d.assigned) throw new HttpError(409, 'Assign this PC to an employee first: screenshots are off until then');
    if (!d.online) throw new HttpError(409, 'This PC is offline');
    if (d.pending) throw new HttpError(429, 'A screenshot was just requested for this PC; it arrives within about 30 s');
    await db.query('UPDATE monitoring.devices SET capture_requested_at = NOW() WHERE id = $1', [deviceId]);
    await audit(db, actor, 'screenshot_request', { targetType: 'device', targetId: deviceId, details: { machine: d.machine_name } });
    return { requested: true };
  });
}

/** For the heartbeat route: true (once) if a screenshot was requested in the last 2 minutes. */
export async function takeCaptureRequest(pool, deviceId) {
  const { rowCount } = await pool.query(
    `UPDATE monitoring.devices SET capture_requested_at = NULL
      WHERE id = $1 AND capture_requested_at > NOW() - INTERVAL '2 minutes'`,
    [deviceId]
  );
  return rowCount > 0;
}

/** Sessions (boot / service runs) of a device that overlap an IST day, newest first. */
export async function deviceSessions(pool, deviceId, day) {
  const [from, to] = istDayBounds(day);
  const { rows } = await pool.query(
    `SELECT id, started_at, ended_at, end_reason FROM monitoring.sessions
      WHERE device_id = $1 AND started_at < $3 AND COALESCE(ended_at, NOW()) > $2
      ORDER BY started_at DESC LIMIT 50`,
    [checkId(deviceId), from, to]
  );
  return rows;
}

/** Raw agent events of a device on an IST day, newest first (paged). */
export async function deviceEvents(pool, deviceId, day, { limit = 50, offset = 0 } = {}) {
  const [from, to] = istDayBounds(day);
  const { rows } = await pool.query(
    `WITH page AS (
       SELECT event_id, session_id, type, at, payload, received_at, COUNT(*) OVER ()::int AS total
         FROM monitoring.activity_events
        WHERE device_id = $1 AND at >= $2 AND at < $3
        ORDER BY at DESC, received_at DESC LIMIT $4 OFFSET $5
     )
     SELECT p.event_id, p.type, p.at, p.payload, p.total,
            CASE WHEN p.type = 'sleep' THEN ${FAST_STARTUP_SLEEP('p')}
                 WHEN p.type = 'resume' THEN COALESCE((
                   SELECT ${FAST_STARTUP_SLEEP('sl')} FROM monitoring.activity_events sl
                    WHERE sl.device_id = $1 AND sl.session_id = p.session_id AND sl.type = 'sleep' AND sl.at <= p.at
                    ORDER BY sl.at DESC LIMIT 1), false)
                 ELSE false END AS power_off
       FROM page p
      ORDER BY p.at DESC, p.received_at DESC`,
    [checkId(deviceId), from, to, Math.min(limit, 200), Math.max(0, offset), SHUTDOWN_AFTER_LOGOFF_SECONDS]
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

/**
 * SQL: is sleep event <t> really a Fast Startup shutdown? Its latest sign-in/sign-out in the same session ($6 s
 * back at most) is a sign-out. See SHUTDOWN_AFTER_LOGOFF_SECONDS. Needs $1 = device id.
 */
const FAST_STARTUP_SLEEP = (t) => `COALESCE((
  SELECT lo.type = 'logoff' FROM monitoring.activity_events lo
   WHERE lo.device_id = $1 AND lo.session_id = ${t}.session_id AND lo.type IN ('logon', 'logoff')
     AND lo.at <= ${t}.at AND lo.at >= ${t}.at - make_interval(secs => $6)
   ORDER BY lo.at DESC LIMIT 1), false)`;

/** The device's last state changes (from the rebuilt intervals), newest first: [{ at, from, to }]. */
export async function recentStateChanges(pool, deviceId, limit = 20) {
  const { rows } = await pool.query(
    `SELECT state, started_at FROM monitoring.status_intervals WHERE device_id = $1
      ORDER BY started_at DESC LIMIT $2`,
    [checkId(deviceId), limit + 1]
  );
  const out = [];
  for (let i = 0; i < rows.length - 1 && out.length < limit; i += 1) {
    if (rows[i].state !== rows[i + 1].state) out.push({ at: rows[i].started_at, from: rows[i + 1].state, to: rows[i].state });
  }
  return out;
}
