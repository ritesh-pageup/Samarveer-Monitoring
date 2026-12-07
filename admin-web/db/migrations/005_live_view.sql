-- Phase 6: live screen view over Amazon Kinesis Video Streams WebRTC.
-- One signaling channel per device (created on first use); one live session at a time across the whole
-- organisation; a daily cap (default 500 min, shared by all admins) counted only while video plays.

ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS kvs_channel_arn TEXT;

CREATE TABLE IF NOT EXISTS monitoring.live_sessions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),  -- also the viewer's KVS client id
  device_id          UUID NOT NULL REFERENCES monitoring.devices(id) ON DELETE CASCADE,
  employee_id        UUID REFERENCES public.employees(id) ON DELETE SET NULL,  -- who was being watched
  admin_employee_id  UUID REFERENCES public.employees(id) ON DELETE SET NULL,  -- who watched
  admin_username     VARCHAR(255) NOT NULL,
  status             VARCHAR(20) NOT NULL DEFAULT 'requested'
                     CHECK (status IN ('requested', 'live', 'ended', 'failed', 'cap_reached')),
  end_reason         VARCHAR(50),   -- admin_stop, viewer_gone, no_media, daily_cap, ...
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  media_started_at   TIMESTAMPTZ,   -- first video frame shown in the admin's browser
  last_media_at      TIMESTAMPTZ,   -- last viewer heartbeat while video was playing
  ended_at           TIMESTAMPTZ,
  media_seconds      INTEGER NOT NULL DEFAULT 0  -- counts toward the daily cap
);
-- One active live session in the whole organisation (the plan's "one active session").
CREATE UNIQUE INDEX IF NOT EXISTS uq_mon_live_one_active
  ON monitoring.live_sessions ((true)) WHERE status IN ('requested', 'live');
CREATE INDEX IF NOT EXISTS idx_mon_live_requested ON monitoring.live_sessions (requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_live_device ON monitoring.live_sessions (device_id, requested_at DESC);
