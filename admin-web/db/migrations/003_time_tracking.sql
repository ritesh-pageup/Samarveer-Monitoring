-- Phase 3: time tracking. Raw events (monitoring.activity_events) are turned into state intervals per
-- session, then into per-day totals (IST calendar days). Both tables are DERIVED: the consumer rebuilds a
-- session's intervals whenever that session gets new events (sessions.dirty_at), so late or out-of-order
-- events (offline outbox) simply correct the numbers.

-- Set when a session's events change; cleared by the rollup job once its intervals are rebuilt.
ALTER TABLE monitoring.sessions ADD COLUMN IF NOT EXISTS dirty_at TIMESTAMPTZ DEFAULT NOW();
UPDATE monitoring.sessions SET dirty_at = NOW() WHERE dirty_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_mon_sessions_dirty ON monitoring.sessions (dirty_at) WHERE dirty_at IS NOT NULL;

-- States:
--   active      unlocked, input within the idle threshold          } working time
--   idle        unlocked, no input for >= the idle threshold         }
--   locked      workstation locked                                   } break
--   logged_out  PC on, nobody logged on (e.g. after boot, logoff)    }
--   sleep       sleep / hibernate
CREATE TABLE IF NOT EXISTS monitoring.status_intervals (
  id           BIGSERIAL PRIMARY KEY,
  device_id    UUID NOT NULL REFERENCES monitoring.devices(id) ON DELETE CASCADE,
  session_id   UUID NOT NULL REFERENCES monitoring.sessions(id) ON DELETE CASCADE,
  employee_id  UUID REFERENCES public.employees(id) ON DELETE SET NULL, -- mapping at session start
  state        VARCHAR(20) NOT NULL CHECK (state IN ('active', 'idle', 'locked', 'logged_out', 'sleep')),
  started_at   TIMESTAMPTZ NOT NULL,
  ended_at     TIMESTAMPTZ NOT NULL,
  CHECK (ended_at > started_at)
);
CREATE INDEX IF NOT EXISTS idx_mon_intervals_device_start ON monitoring.status_intervals (device_id, started_at);
CREATE INDEX IF NOT EXISTS idx_mon_intervals_session ON monitoring.status_intervals (session_id);
CREATE INDEX IF NOT EXISTS idx_mon_intervals_employee_start ON monitoring.status_intervals (employee_id, started_at);

-- One row per employee + device + IST day. Seconds are clipped to the day, so a session across midnight
-- counts on both days.
CREATE TABLE IF NOT EXISTS monitoring.daily_summary (
  device_id            UUID NOT NULL REFERENCES monitoring.devices(id) ON DELETE CASCADE,
  employee_id          UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  day                  DATE NOT NULL,
  active_seconds       INTEGER NOT NULL DEFAULT 0,
  idle_seconds         INTEGER NOT NULL DEFAULT 0,
  locked_seconds       INTEGER NOT NULL DEFAULT 0,
  logged_out_seconds   INTEGER NOT NULL DEFAULT 0,
  sleep_seconds        INTEGER NOT NULL DEFAULT 0,
  working_seconds      INTEGER GENERATED ALWAYS AS (active_seconds + idle_seconds) STORED,
  break_seconds        INTEGER GENERATED ALWAYS AS (locked_seconds + logged_out_seconds) STORED,
  -- active / working, 0-100; NULL when there was no working time
  productivity         NUMERIC(5, 2) GENERATED ALWAYS AS (
                         CASE WHEN active_seconds + idle_seconds > 0
                              THEN ROUND(active_seconds * 100.0 / (active_seconds + idle_seconds), 2) END) STORED,
  first_active_at      TIMESTAMPTZ,  -- first moment at the desk (active/idle) that day
  last_active_at       TIMESTAMPTZ,  -- last moment at the desk that day
  session_count        INTEGER NOT NULL DEFAULT 0,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_id, employee_id, day)
);
CREATE INDEX IF NOT EXISTS idx_mon_daily_day ON monitoring.daily_summary (day);
CREATE INDEX IF NOT EXISTS idx_mon_daily_employee_day ON monitoring.daily_summary (employee_id, day);
