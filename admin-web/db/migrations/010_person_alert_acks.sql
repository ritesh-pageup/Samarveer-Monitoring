-- People pages (Dec 2026): alerts about a person (late start, left early, absent, idle over the limit, low
-- productivity) are worked out from the activity data when shown; this table only remembers which of them an admin
-- acknowledged. alert_key identifies one alert, e.g. late:2026-12-10, idle:2026-12-14T05:41:00.000Z.
CREATE TABLE IF NOT EXISTS monitoring.person_alert_acks (
  employee_id        UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  alert_key          VARCHAR(80) NOT NULL,
  acknowledged_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_by    VARCHAR(255),          -- admin username
  acknowledged_name  VARCHAR(255),          -- admin display name at the time
  note               VARCHAR(500),
  PRIMARY KEY (employee_id, alert_key)
);
