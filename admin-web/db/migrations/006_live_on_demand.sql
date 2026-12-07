-- Plan change C1: agents connect to KVS only during a live session. The heartbeat response carries
-- startLive / stopLive; the agent reports when it is connected to the session's channel, and the viewer
-- waits for that before sending its offer.
ALTER TABLE monitoring.live_sessions ADD COLUMN IF NOT EXISTS agent_ready_at TIMESTAMPTZ;
