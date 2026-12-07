import { buildDashboard, dailySummary, liveStatus, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { STATUS_LABEL, dur, fmtTime, since } from '@/lib/format';
import AutoRefresh from './auto-refresh';

export const dynamic = 'force-dynamic';

const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);

export default async function DashboardPage() {
  const [live, today] = await Promise.all([liveStatus(pool), dailySummary(pool, { day: todayIst() })]);
  const { totals: t, departments } = buildDashboard(live, today);
  // Elapsed times use the DB clock: last_seen and state times come from the DB/agents, not this server.
  const now = live[0]?.db_now ? new Date(live[0].db_now).getTime() : Date.now();

  return (
    <main>
      <AutoRefresh seconds={15} />
      <header>
        <h1>Dashboard</h1>
        <p className="muted">Live status refreshes every 15 s (states lag events by up to ~15 s). Hours are today, IST.</p>
      </header>

      <section className="cards cards-7">
        <div className="card"><span>PCs</span><strong>{t.devices}</strong></div>
        <div className="card"><span>Online</span><strong>{t.online}</strong></div>
        <div className="card"><span>Working</span><strong className="ok">{t.active}</strong></div>
        <div className="card"><span>Idle</span><strong className="warn">{t.idle}</strong></div>
        <div className="card"><span>On break</span><strong>{t.onBreak}</strong></div>
        <div className="card"><span>Asleep</span><strong>{t.asleep}</strong></div>
        <div className="card"><span>Offline</span><strong className={t.offline ? 'bad' : ''}>{t.offline}</strong></div>
      </section>
      <section className="cards">
        <div className="card"><span>Working hours today</span><strong>{dur(t.workingSeconds)}</strong></div>
        <div className="card"><span>Idle hours today</span><strong>{dur(t.idleSeconds)}</strong></div>
        <div className="card"><span>Break hours today</span><strong>{dur(t.breakSeconds)}</strong></div>
        <div className="card"><span>Avg productivity</span><strong>{pct(t.productivity)}</strong></div>
      </section>

      <h2>By department (designation)</h2>
      <table>
        <thead>
          <tr>
            <th>Department</th><th>Employees</th><th>Online</th><th>Working</th><th>Idle</th><th>On break</th><th>Offline</th>
            <th>Working h</th><th>Idle h</th><th>Break h</th><th>Productivity</th>
          </tr>
        </thead>
        <tbody>
          {departments.length === 0 && <tr><td colSpan={11} className="muted">No monitored PCs yet.</td></tr>}
          {departments.map((d) => (
            <tr key={d.name}>
              <td>{d.name}</td><td>{d.employees}</td><td>{d.online}</td><td>{d.active}</td><td>{d.idle}</td>
              <td>{d.onBreak}</td><td>{d.offline}</td>
              <td>{dur(d.workingSeconds)}</td><td>{dur(d.idleSeconds)}</td><td>{dur(d.breakSeconds)}</td>
              <td>{pct(d.productivity)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Live status</h2>
      <table>
        <thead><tr><th>Status</th><th>Employee</th><th>Emp. no</th><th>Department</th><th>PC</th><th>Since</th><th>For</th><th /></tr></thead>
        <tbody>
          {live.length === 0 && <tr><td colSpan={8} className="muted">No monitored PCs yet.</td></tr>}
          {live.map((r) => (
            <tr key={r.device_id}>
              <td><span className={`pill s-${r.status}`}>{STATUS_LABEL[r.status] ?? r.status}</span></td>
              <td>{r.employee_name ?? <em className="muted">unassigned</em>}</td>
              <td>{r.employee_no ?? '—'}</td>
              <td>{r.department}</td>
              <td>{r.machine_name}</td>
              <td>{fmtTime(r.since)}</td>
              <td>{since(r.since, now)}</td>
              <td>{r.status !== 'offline' && r.employee_id && <a className="watch" href={`/live/${r.device_id}`}>Live view</a>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
