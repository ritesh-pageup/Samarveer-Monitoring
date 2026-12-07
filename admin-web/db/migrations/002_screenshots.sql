-- Phase 2: screenshots. Images live in S3 (private bucket); this table is the index the panel reads.
-- A row is written by the consumer only after the agent has PUT the image to S3. Rows and objects are
-- deleted by the consumer's purge job once captured_at is 24 h old (the S3 lifecycle rule is a backstop
-- for orphans, since lifecycle expiry is day-granular and can keep an object up to ~48 h).
CREATE TABLE IF NOT EXISTS monitoring.screenshots (
  id           UUID PRIMARY KEY,           -- agent-generated; also the event id, so retries are idempotent
  device_id    UUID NOT NULL REFERENCES monitoring.devices(id) ON DELETE CASCADE,
  employee_id  UUID REFERENCES public.employees(id) ON DELETE SET NULL, -- mapping at capture time
  session_id   UUID,
  s3_key       VARCHAR(255) NOT NULL UNIQUE, -- derived by the server from device/time/id, never taken from the agent
  captured_at  TIMESTAMPTZ NOT NULL,         -- agent clock
  received_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  bytes        INTEGER,
  width        INTEGER,
  height       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mon_screenshots_device_captured ON monitoring.screenshots (device_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_screenshots_employee_captured ON monitoring.screenshots (employee_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_screenshots_captured ON monitoring.screenshots (captured_at);
