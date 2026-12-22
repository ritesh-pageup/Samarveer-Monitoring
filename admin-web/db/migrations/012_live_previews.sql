-- Card live view (Dec 2026): small 240p streams on the Devices page cards, independent of full live view
-- (monitoring.live_sessions). One "view" = one Devices page shown to one admin (up to 9 cards); it carries the
-- per-admin daily limit and the audit entry. One "preview" = one card's stream from one PC, on its own signaling
-- channel ("<deviceId>.p"), so it never interferes with a full live view of the same PC.
CREATE TABLE IF NOT EXISTS monitoring.live_preview_views (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_username     VARCHAR(255) NOT NULL,
  admin_employee_id  UUID,
  started_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),   -- last viewer heartbeat (the page is open)
  ended_at           TIMESTAMPTZ,
  end_reason         VARCHAR(40),
  -- The page's own increasing number for its starts: an old start that arrives late (rapid page switching) can't
  -- replace a newer page.
  client_seq         BIGINT
);
CREATE INDEX IF NOT EXISTS idx_mon_preview_views_admin ON monitoring.live_preview_views (admin_username, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_preview_views_open ON monitoring.live_preview_views (last_seen_at) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS monitoring.live_previews (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  view_id            UUID NOT NULL REFERENCES monitoring.live_preview_views(id) ON DELETE CASCADE,
  device_id          UUID NOT NULL REFERENCES monitoring.devices(id),
  status             VARCHAR(20) NOT NULL DEFAULT 'requested'
                     CHECK (status IN ('requested', 'live', 'ended', 'failed')),
  requested_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  agent_ready_at     TIMESTAMPTZ,
  media_started_at   TIMESTAMPTZ,
  ended_at           TIMESTAMPTZ,
  end_reason         VARCHAR(40)
);
-- A PC streams one card at a time (its agent serves one card viewer); another admin's card shows "in use".
CREATE UNIQUE INDEX IF NOT EXISTS uq_mon_preview_one_per_device
  ON monitoring.live_previews (device_id) WHERE status IN ('requested', 'live');
CREATE INDEX IF NOT EXISTS idx_mon_previews_view ON monitoring.live_previews (view_id);
