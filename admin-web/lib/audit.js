import { durSec, fmtDayTime } from '@/lib/format';

// monitoring.audit_log rows -> what the Audit tables show (design: Action pill, category filter, red for refusals).
const LIVE_REASON = {
  admin_stop: 'stopped by admin', tab_closed: 'viewer closed the tab', viewer_gone: 'viewer disconnected',
  no_media: 'video never started', daily_cap: 'daily limit', setup_error: 'setup error',
};
/** "late:2026-12-10" -> "Late start · 10 Dec" (person alert keys, see server-core/src/personAlerts.js). */
export function personAlertLabel(key) {
  const [kind, rest = ''] = String(key ?? '').split(/:(.*)/s);
  const name = { late: 'Late start', early: 'Left early', absent: 'Absent', lowprod: 'Low productivity', idle: 'Idle over the limit' }[kind] ?? kind;
  const d = new Date(kind === 'idle' ? rest : `${rest}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return name;
  const day = d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
  return kind === 'idle' ? `${name} · ${day} ${d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}` : `${name} · ${day}`;
}
const list = (v) => (Array.isArray(v) && v.length ? v.join(', ') : '—');

const ACTIONS = {
  device_reassign: ['Assigned employee', 'Assignment', (d) => `${d.machine ? `${d.machine}: ` : ''}${d.from ?? 'Unassigned'} → ${d.to ?? '—'}${d.note ? ` · “${d.note}”` : ''}`],
  device_unassign: ['Unassigned', 'Assignment', (d) => `${d.machine ? `${d.machine}: ` : ''}${d.from ?? '—'} → Unassigned${d.note ? ` · “${d.note}”` : ''}`],
  settings_change: ['Settings changed', 'Settings', (d) => (d.changes ?? []).map((c) => `${c.label}: ${c.from} → ${c.to}${c.reset ? ' (default)' : ''}`).join(' · ') || '—'],
  person_alert_acknowledge: ['Alert acknowledged', 'Alerts', (d) => `${personAlertLabel(d.alert)}${d.note ? ` · “${d.note}”` : ''}`],
  device_disable: ['Disabled', 'Enable/Disable', () => 'monitoring paused'],
  device_enable: ['Enabled', 'Enable/Disable', () => 'monitoring resumed'],
  device_edit: ['Details edited', 'Edit', (d) => {
    const parts = [];
    if ((d.from?.location ?? null) !== (d.to?.location ?? null)) parts.push(`location: ${d.from?.location || '—'} → ${d.to?.location || '—'}`);
    if (JSON.stringify(d.from?.tags ?? []) !== JSON.stringify(d.to?.tags ?? [])) parts.push(`tags: ${list(d.from?.tags)} → ${list(d.to?.tags)}`);
    return parts.join(' · ') || '—';
  }],
  device_archive: ['Archived', 'Edit', () => 'hidden from lists, token revoked'],
  device_restore: ['Restored', 'Enable/Disable', (d) => (d.from === 'archived' ? 'back in the list · install the agent again' : 'monitoring resumed')],
  screenshot_request: ['Screenshot requested', 'Screenshot', () => 'on demand'],
  live_preview: ['Live cards shown', 'Live view', (d) => `${d.count ?? 0} PC${d.count === 1 ? '' : 's'} on the Devices page${Array.isArray(d.machines) && d.machines.length ? `: ${d.machines.join(', ')}` : ''}`],
  live_start: ['Live view started', 'Live view', (d) => (d.quality === 'hq' ? 'High quality' : 'Standard')],
  live_stop: ['Live view stopped', 'Live view', (d) => [d.seconds ? durSec(d.seconds) : null, LIVE_REASON[d.reason] ?? d.reason].filter(Boolean).join(' · ') || '—'],
  uninstall_code_created: ['Uninstall code created', 'Uninstall', (d) => `valid ${d.validMinutes ?? 60} min`],
  uninstall_code_rejected: ['Uninstall attempt refused', 'Uninstall', (d) => `wrong or expired code${d.windowsUser ? ` · Windows user ${d.windowsUser}` : ''}`, true],
  device_uninstall_authorized: ['Uninstalled (authorized)', 'Uninstall', (d) => (d.windowsUser ? `Windows user ${d.windowsUser}` : '—')],
  alert_acknowledge: ['Alert acknowledged', 'Alerts', (d) => d.message ?? '—'],
  report_export: ['Report exported', 'Reports', (d) => `${d.report ?? ''} · ${String(d.format ?? '').toUpperCase()} · ${d.from ?? ''}–${d.to ?? ''} · ${d.rows ?? 0} rows`],
  login: ['Signed in', 'Sign-in', (d) => d.role ?? '—'],
  login_failed: ['Sign-in failed', 'Sign-in', (d) => d.reason ?? '—', true],
  logout: ['Signed out', 'Sign-in', () => '—'],
};

export { AUDIT_CATEGORIES } from './audit-categories';

export function auditView(r) {
  const [label, category, describe, danger] = ACTIONS[r.action] ?? [r.action, 'Other', () => '—'];
  const details = r.details ?? {};
  let text = '—';
  try { text = describe(details); } catch { /* keep — */ }
  return {
    id: String(r.id),
    when: fmtDayTime(r.at),
    whenMs: new Date(r.at).getTime(),
    who: r.actor_name ?? r.actor_username ?? '—',
    action: label,
    category,
    isDanger: Boolean(danger),
    details: text,
    ip: r.ip ?? '—',
    deviceId: r.target_type === 'device' ? r.target_id : null,
    pcName: r.machine_name ?? details.machine ?? null,
  };
}
