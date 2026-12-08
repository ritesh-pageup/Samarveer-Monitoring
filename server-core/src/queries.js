import { OFFLINE_AFTER_SECONDS } from './presence.js';

/**
 * Devices with their current employee for the panel. "online" is computed from last_seen here, so the
 * list is right even between sweeper runs.
 */
export async function listDevices(pool, { deviceId = null, includeArchived = false } = {}) {
  const { rows } = await pool.query(
    `SELECT d.id, d.machine_name, d.os_version, d.agent_version, d.windows_user, d.registered_at, d.last_seen,
            d.stop_reason, d.stopped_at, d.uninstalled_at, d.location, d.tags, d.archived_at,
            shot.s3_key AS last_shot_key, shot.captured_at AS last_shot_at, shot.width AS last_shot_width, shot.height AS last_shot_height,
            (SELECT COUNT(*)::int FROM monitoring.screenshots sc
              WHERE sc.device_id = d.id AND sc.captured_at >= NOW() - INTERVAL '24 hours') AS screenshot_count,
            CASE WHEN d.status = 'disabled' THEN 'disabled'
                 WHEN d.status = 'online' AND d.last_seen >= NOW() - make_interval(secs => $1) THEN 'online'
                 ELSE 'offline' END AS status,
            e.id AS employee_id, e.name AS employee_name, e.employee_no,
            des.name AS designation, b.name AS branch,
            (SELECT COUNT(*)::int FROM monitoring.alerts a
              WHERE a.device_id = d.id AND a.resolved_at IS NULL) AS open_alerts
       FROM monitoring.devices d
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
       LEFT JOIN public.designations des ON des.id = e.designation_id
       LEFT JOIN public.branches b ON b.id = e.branch_id
       LEFT JOIN LATERAL (
         SELECT sc.s3_key, sc.captured_at, sc.width, sc.height FROM monitoring.screenshots sc
          WHERE sc.device_id = d.id AND sc.captured_at >= NOW() - INTERVAL '24 hours' -- retention (RETENTION_HOURS)
          ORDER BY sc.captured_at DESC LIMIT 1
       ) shot ON TRUE
      WHERE ($2::uuid IS NULL OR d.id = $2) AND ($3::boolean OR d.archived_at IS NULL)
      ORDER BY (e.id IS NULL) DESC, e.name, d.machine_name`,
    [OFFLINE_AFTER_SECONDS, deviceId, includeArchived]
  );
  return rows;
}

/** openOnly: unresolved. needsAttention: unresolved and not acknowledged (the nav bell / dashboard panel). */
export async function listAlerts(pool, { openOnly = false, needsAttention = false, deviceId = null, limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT a.id, a.kind, a.message, a.raised_at, a.resolved_at, a.acknowledged_at, a.acknowledged_by,
            a.device_id, d.machine_name, d.windows_user, e.name AS employee_name
       FROM monitoring.alerts a
       JOIN monitoring.devices d ON d.id = a.device_id
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
      WHERE ($1::boolean = false OR a.resolved_at IS NULL)
        AND ($3::boolean = false OR (a.resolved_at IS NULL AND a.acknowledged_at IS NULL))
        AND ($4::uuid IS NULL OR a.device_id = $4) AND d.archived_at IS NULL
      ORDER BY a.resolved_at IS NULL DESC, a.raised_at DESC
      LIMIT $2`,
    [openOnly, limit, needsAttention, deviceId]
  );
  return rows;
}

export async function listRecentEvents(pool, deviceId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT event_id, session_id, type, at, received_at, payload
       FROM monitoring.activity_events WHERE device_id = $1 ORDER BY at DESC LIMIT $2`,
    [deviceId, limit]
  );
  return rows;
}
