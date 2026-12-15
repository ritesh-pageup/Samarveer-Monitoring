-- Settings page (Dec 2026): values an admin changed in the panel. A key that is not here uses the server's environment
-- (env file) or the built-in default. See server-core/src/settings.js for the keys and their ranges.
CREATE TABLE IF NOT EXISTS monitoring.settings (
  key          VARCHAR(64) PRIMARY KEY,
  value        VARCHAR(200) NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by   VARCHAR(255)
);
