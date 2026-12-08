-- UI redesign (Dec 7): device tiles and the device detail page.
-- location: free text shown under the PC name (desk / room). tags: admin labels for filtering.
-- archived_at: "Archive device" (the redesign's delete) - hidden from lists, token revoked, history kept for reports.
-- capture_requested_at: "Request screenshot" - the next heartbeat tells the agent to capture once.
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS location VARCHAR(200);
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE monitoring.devices ADD COLUMN IF NOT EXISTS capture_requested_at TIMESTAMPTZ;
