-- Uninstall protection (Dec 7): the agent can only be uninstalled with a one-time code an admin creates in the panel
-- (Devices -> Uninstall code), and a service stop that is not a Windows shutdown raises an 'agent_stopped' alert.

-- One-time uninstall codes: per device, valid 60 min, single use, only a hash is stored; 5 wrong tries cancel it.
CREATE TABLE IF NOT EXISTS monitoring.uninstall_codes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id        UUID NOT NULL REFERENCES monitoring.devices(id) ON DELETE CASCADE,
  code_hash        TEXT NOT NULL,
  created_by       VARCHAR(100) NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at       TIMESTAMPTZ NOT NULL,
  used_at          TIMESTAMPTZ,
  failed_attempts  INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mon_uninstall_codes_device ON monitoring.uninstall_codes (device_id, created_at DESC);

-- Why the agent last stopped: 'service_stop' (stopped/removed, not a Windows shutdown: alert if it doesn't come back)
-- or 'uninstalled' (an authorized uninstall). Cleared by the next heartbeat.
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS stop_reason VARCHAR(20);
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS stopped_at TIMESTAMPTZ;
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS uninstalled_at TIMESTAMPTZ;
