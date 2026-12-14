/** Heartbeat timing shared by the agent defaults, the sweeper and the panel. */
export const HEARTBEAT_SECONDS = 15;
export const OFFLINE_AFTER_SECONDS = 45;
/**
 * Windows Fast Startup (on by default): Start > Shut down signs the user out and then HIBERNATES, so the agent
 * gets a sleep (power Suspend), not a shutdown. A sleep this soon after a sign-out, with no sign-in between,
 * is shown as "Shut down" (and its resume as "Started up"). An ordinary sleep happens while someone is signed in.
 */
export const SHUTDOWN_AFTER_LOGOFF_SECONDS = 60;
/** A service stop that isn't a Windows shutdown is an alert if the agent isn't back by then (an upgrade takes < 1 min). */
export const STOPPED_ALERT_SECONDS = 180;

/**
 * Mark devices offline when their heartbeat stopped without a clean 'stopping' ping, and raise one
 * open 'agent_offline' alert per device. Run every ~10 s: a dead agent shows offline within
 * OFFLINE_AFTER_SECONDS + 10 s (under a minute). Returns the devices that just went offline.
 */
export async function sweepOfflineDevices(pool, offlineAfterSeconds = OFFLINE_AFTER_SECONDS) {
  const { rows } = await pool.query(
    `WITH gone AS (
       UPDATE monitoring.devices
          SET status = 'offline', updated_at = NOW()
        WHERE status = 'online' AND last_seen < NOW() - make_interval(secs => $1)
        RETURNING id, machine_name, last_seen
     )
     INSERT INTO monitoring.alerts (device_id, kind, message)
     SELECT id, 'agent_offline',
            'Agent on ' || machine_name || ' stopped reporting (last seen ' ||
            to_char(last_seen AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') || ' IST)'
       FROM gone
     ON CONFLICT (device_id, kind) WHERE resolved_at IS NULL DO NOTHING
     RETURNING device_id, message`,
    [offlineAfterSeconds]
  );
  // Tamper: the service was stopped / removed while Windows kept running, and the agent didn't come back.
  const { rows: stopped } = await pool.query(
    `INSERT INTO monitoring.alerts (device_id, kind, message)
     SELECT d.id, 'agent_stopped',
            'Monitoring on ' || d.machine_name || ' was stopped without a Windows shutdown at ' ||
            to_char(d.stopped_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') || ' IST' ||
            COALESCE(' (Windows user ' || d.windows_user || ')', '') || ' and has not come back'
       FROM monitoring.devices d
      WHERE d.stop_reason = 'service_stop' AND d.status = 'offline'
        AND d.stopped_at < NOW() - make_interval(secs => $1)
     ON CONFLICT (device_id, kind) WHERE resolved_at IS NULL DO NOTHING
     RETURNING device_id, message`,
    [STOPPED_ALERT_SECONDS]
  );
  return [...rows, ...stopped];
}
