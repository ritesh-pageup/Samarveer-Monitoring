-- Phase 4: audit trail of admin actions in the monitoring panel (logins, device re-mapping, enable/disable,
-- alert acknowledgements; Phase 6 adds live-view sessions). Admins are Samarveer employees who sign in with
-- their Samarveer login, so the actor references public.employees.
CREATE TABLE IF NOT EXISTS monitoring.audit_log (
  id                 BIGSERIAL PRIMARY KEY,
  at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_employee_id  UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  actor_username     VARCHAR(255),
  action             VARCHAR(50) NOT NULL,   -- login, login_failed, logout, device_reassign, device_disable, ...
  target_type        VARCHAR(30),            -- device, alert, ...
  target_id          UUID,
  details            JSONB,
  ip                 VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_mon_audit_at ON monitoring.audit_log (at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_audit_target ON monitoring.audit_log (target_type, target_id);
