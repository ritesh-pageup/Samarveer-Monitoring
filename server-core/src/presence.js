/** Heartbeat timing shared by the agent defaults, the sweeper and the panel. */
export const HEARTBEAT_SECONDS = 15;
export const OFFLINE_AFTER_SECONDS = 45;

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
  return rows;
}
