import { listAlerts, listAssignableEmployees, listDevices } from '@monitoring/core';
import { pool } from '@/lib/server';
import { STATUS_LABEL, fmtDateTime } from '@/lib/format';
import { acknowledgeAction, reassignAction, toggleDeviceAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function DevicesPage({ searchParams }) {
  const sp = await searchParams;
  const [devices, alerts, employees] = await Promise.all([
    listDevices(pool), listAlerts(pool, { limit: 100 }), listAssignableEmployees(pool),
  ]);
  const unassigned = devices.filter((d) => !d.employee_id && d.status !== 'disabled').length;

  return (
    <main>
      <header>
        <h1>Devices</h1>
        <p className="muted">
          PCs appear here when the agent is installed, unassigned. Assign each PC to its employee: until then it reports
          online/offline and activity only, with no screenshots and no live view. Assigning applies from now on;
          earlier time stays with the previous employee (or unassigned).
        </p>
      </header>
      {unassigned > 0 && (
        <p className="notice" role="status">
          {unassigned === 1 ? '1 PC is' : `${unassigned} PCs are`} waiting to be assigned to an employee.
        </p>
      )}
      {typeof sp.msg === 'string' && <p className="notice" role="status">{sp.msg}</p>}
      {typeof sp.err === 'string' && <p className="login-error" role="alert">{sp.err}</p>}

      <table>
        <thead>
          <tr><th>Status</th><th>PC</th><th>Windows user</th><th>Agent</th><th>Last seen</th><th>Employee</th><th /></tr>
        </thead>
        <tbody>
          {devices.length === 0 && <tr><td colSpan={7} className="muted">No devices yet. Install the agent on a PC to see it here.</td></tr>}
          {devices.map((d) => (
            <tr key={d.id}>
              <td>
                <span className={`pill s-${d.status}`}>{STATUS_LABEL[d.status] ?? d.status}</span>
                {d.open_alerts > 0 && <span className="pill s-offline"> alert</span>}
                {!d.employee_id && <span className="pill s-idle"> unassigned</span>}
              </td>
              <td title={d.os_version ?? ''}>{d.machine_name}{d.status === 'online' && d.employee_id && <> · <a className="watch" href={`/live/${d.id}`}>Live view</a></>}</td>
              <td>{d.windows_user ?? '—'}</td>
              <td>{d.agent_version ?? '—'}</td>
              <td>{fmtDateTime(d.last_seen)}</td>
              <td>
                <form action={reassignAction} className="inline-form">
                  <input type="hidden" name="deviceId" value={d.id} />
                  <select name="employeeId" defaultValue={d.employee_id ?? ''} aria-label={`Employee for ${d.machine_name}`} required>
                    {!d.employee_id && <option value="">— choose —</option>}
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>{e.name}{e.employee_no ? ` (${e.employee_no})` : ''}{e.designation ? ` · ${e.designation}` : ''}</option>
                    ))}
                  </select>
                  <button type="submit">Assign</button>
                </form>
              </td>
              <td>
                <form action={toggleDeviceAction}>
                  <input type="hidden" name="deviceId" value={d.id} />
                  <input type="hidden" name="disable" value={d.status === 'disabled' ? '0' : '1'} />
                  <button type="submit" className={d.status === 'disabled' ? '' : 'danger'}>
                    {d.status === 'disabled' ? 'Enable' : 'Disable'}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Disconnect alerts</h2>
      <table>
        <thead><tr><th>State</th><th>Employee</th><th>PC</th><th>Message</th><th>Raised</th><th>Resolved</th><th>Acknowledged</th></tr></thead>
        <tbody>
          {alerts.length === 0 && <tr><td colSpan={7} className="muted">No alerts.</td></tr>}
          {alerts.map((a) => (
            <tr key={a.id}>
              <td><span className={`pill ${a.resolved_at ? 's-active' : 's-offline'}`}>{a.resolved_at ? 'resolved' : 'open'}</span></td>
              <td>{a.employee_name ?? '—'}</td>
              <td>{a.machine_name}</td>
              <td>{a.message}</td>
              <td>{fmtDateTime(a.raised_at)}</td>
              <td>{fmtDateTime(a.resolved_at)}</td>
              <td>
                {a.acknowledged_at ? `${a.acknowledged_by} · ${fmtDateTime(a.acknowledged_at)}` : (
                  <form action={acknowledgeAction}>
                    <input type="hidden" name="alertId" value={a.id} />
                    <button type="submit">Acknowledge</button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
