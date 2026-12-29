-- Live view for several screens and admins at once (Dec 2026, agent 0.5.6).
--
-- Before: one full live session in the whole organisation, one card view per admin, one card stream per PC.
-- Now:
--   * screen    a browser tab (the panel gives each tab a random screen_id). An admin may have up to 4 screens with
--               live view (cards or full) open at once; a 5th takes over from the oldest.
--   * stream    what the PC publishes on its channel. Everyone watching the same PC shares one stream (stream_id): the
--               agent captures and encodes once and sends it to every viewer (agent 0.5.6+). Older agents serve one
--               viewer, so the server keeps them at one viewer per PC.
-- stream_id is the id of the first viewer row of that stream, so for older agents nothing changes.

ALTER TABLE monitoring.live_sessions ADD COLUMN IF NOT EXISTS stream_id UUID;
ALTER TABLE monitoring.live_sessions ADD COLUMN IF NOT EXISTS screen_id VARCHAR(64);
UPDATE monitoring.live_sessions SET stream_id = id WHERE stream_id IS NULL;
DROP INDEX IF EXISTS monitoring.uq_mon_live_one_active;
CREATE INDEX IF NOT EXISTS idx_mon_live_active_device
  ON monitoring.live_sessions (device_id) WHERE status IN ('requested', 'live');
CREATE INDEX IF NOT EXISTS idx_mon_live_active_admin
  ON monitoring.live_sessions (admin_username) WHERE status IN ('requested', 'live');
CREATE INDEX IF NOT EXISTS idx_mon_live_stream ON monitoring.live_sessions (stream_id);

ALTER TABLE monitoring.live_preview_views ADD COLUMN IF NOT EXISTS screen_id VARCHAR(64);

ALTER TABLE monitoring.live_previews ADD COLUMN IF NOT EXISTS stream_id UUID;
UPDATE monitoring.live_previews SET stream_id = id WHERE stream_id IS NULL;
DROP INDEX IF EXISTS monitoring.uq_mon_preview_one_per_device;
CREATE INDEX IF NOT EXISTS idx_mon_previews_active_device
  ON monitoring.live_previews (device_id) WHERE status IN ('requested', 'live');
CREATE INDEX IF NOT EXISTS idx_mon_previews_stream ON monitoring.live_previews (stream_id);
