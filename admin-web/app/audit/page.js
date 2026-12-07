import { listAudit } from '@monitoring/core';
import { pool } from '@/lib/server';
import { fmtDateTime } from '@/lib/format';

export const dynamic = 'force-dynamic';

const LABEL = {
  login: 'Signed in', login_failed: 'Sign-in failed', logout: 'Signed out',
  device_reassign: 'Re-assigned device', device_disable: 'Disabled device', device_enable: 'Enabled device',
  alert_acknowledge: 'Acknowledged alert', report_export: 'Exported report',
  live_start: 'Started live view', live_stop: 'Stopped live view',
};

function describe(a) {
  const d = a.details || {};
  switch (a.action) {
    case 'device_reassign': return `${d.machine}: ${d.from ?? 'unassigned'} → ${d.to}`;
    case 'device_disable': case 'device_enable': return d.machine ?? a.machine_name ?? '';
    case 'alert_acknowledge': return d.message ?? '';
    case 'login_failed': return d.reason ?? '';
    case 'login': return d.role ? `role ${d.role}` : '';
    case 'live_start': return `${d.employee ?? ''} · ${d.machine ?? ''}`;
    case 'live_stop': return `${d.reason ?? ''}${d.seconds !== undefined ? `, ${Math.round(d.seconds / 60)} min` : ''}`;
    case 'report_export': return `${d.report} (${d.format}) ${d.from}${d.to !== d.from ? ` – ${d.to}` : ''}, ${d.rows} rows`;
    default: return '';
  }
}

export default async function AuditPage() {
  const rows = await listAudit(pool, { limit: 300 });
  return (
    <main>
      <header>
        <h1>Audit log</h1>
        <p className="muted">Every sign-in and admin change in this panel, newest first (last 300).</p>
      </header>
      <table>
        <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Details</th><th>IP</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={5} className="muted">Nothing yet.</td></tr>}
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{fmtDateTime(a.at)}</td>
              <td>{a.actor_name ?? a.actor_username ?? '—'}</td>
              <td>{LABEL[a.action] ?? a.action}</td>
              <td>{describe(a)}</td>
              <td className="muted">{a.ip ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
