import { OFFLINE_AFTER_SECONDS } from './presence.js';

/**
 * Devices with their current employee for the panel. "online" is computed from last_seen here, so the
 * list is right even between sweeper runs.
 */
export async function listDevices(pool) {
  const { rows } = await pool.query(
    `SELECT d.id, d.machine_name, d.os_version, d.agent_version, d.windows_user, d.registered_at, d.last_seen,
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
      ORDER BY (e.id IS NULL) DESC, e.name, d.machine_name`,
    [OFFLINE_AFTER_SECONDS]
  );
  return rows;
}

export async function listAlerts(pool, { openOnly = false, limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT a.id, a.kind, a.message, a.raised_at, a.resolved_at, d.machine_name, e.name AS employee_name
       FROM monitoring.alerts a
       JOIN monitoring.devices d ON d.id = a.device_id
       LEFT JOIN monitoring.device_assignments da ON da.device_id = d.id AND da.valid_to IS NULL
       LEFT JOIN public.employees e ON e.id = da.employee_id
      WHERE ($1::boolean = false OR a.resolved_at IS NULL)
      ORDER BY a.resolved_at IS NULL DESC, a.raised_at DESC
      LIMIT $2`,
    [openOnly, limit]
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
