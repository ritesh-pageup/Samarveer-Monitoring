-- Plan change C2: live view quality per session. standard = 10 FPS at ~0.8-1.0 Mbps (default),
-- hq = 15 FPS high-quality option. The agent gets the matching encoder settings in startLive.
ALTER TABLE monitoring.live_sessions ADD COLUMN IF NOT EXISTS quality VARCHAR(10) NOT NULL DEFAULT 'standard'
  CHECK (quality IN ('standard', 'hq'));
