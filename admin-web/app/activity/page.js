import { dailySummary, dayIntervals, istDayBounds, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import AutoRefresh from '../auto-refresh';

export const dynamic = 'force-dynamic';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const one = (v) => (Array.isArray(v) ? v[0] : v) || '';
const STATE_LABEL = { active: 'Active', idle: 'Idle', locked: 'Locked', logged_out: 'Logged out', sleep: 'Sleep' };

const dur = (sec) => {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
const time = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) : '—');
const shiftDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export default async function ActivityPage({ searchParams }) {
  const sp = await searchParams;
  const today = todayIst();
  const day = DAY_RE.test(one(sp.day)) ? one(sp.day) : today;
  const employee = UUID_RE.test(one(sp.employee)) ? one(sp.employee) : '';

  const allRows = await dailySummary(pool, { day });
  const rows = employee ? allRows.filter((r) => r.employee_id === employee) : allRows;
  const employees = [...new Map(allRows.map((r) => [r.employee_id, r])).values()];
  const intervals = await dayIntervals(pool, { day, deviceIds: [...new Set(rows.map((r) => r.device_id))] });
  const [ds] = istDayBounds(day);
  const dayStart = ds.getTime();

  const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const totalWorking = sum('working_seconds');
  const totalProd = totalWorking ? Math.round((sum('active_seconds') * 1000) / totalWorking) / 10 : null;
  const q = (over) => `?${new URLSearchParams(Object.entries({ day, employee, ...over }).filter(([, v]) => v))}`;

  return (
    <main>
      {day === today && <AutoRefresh seconds={30} />}
      <header>
        <h1>Activity</h1>
        <p className="muted">
          Working = active + idle · Break = locked + logged out · Productivity = active ÷ working.
          IST days{day === today ? '; today keeps updating while PCs are on' : ''}.
        </p>
      </header>

      <form className="filters" method="get">
        <a href={q({ day: shiftDay(day, -1) })} aria-label="Previous day">‹</a>
        <label>Day <input type="date" name="day" defaultValue={day} max={today} /></label>
        <a href={day < today ? q({ day: shiftDay(day, 1) }) : undefined} aria-disabled={day >= today} aria-label="Next day">›</a>
        <label>Employee
          <select name="employee" defaultValue={employee}>
            <option value="">All employees</option>
            {employees.map((e) => <option key={e.employee_id} value={e.employee_id}>{e.employee_name}{e.employee_no ? ` (${e.employee_no})` : ''}</option>)}
          </select>
        </label>
        <button type="submit">Show</button>
      </form>

      <section className="cards">
        <div className="card"><span>Working</span><strong>{dur(totalWorking)}</strong></div>
        <div className="card"><span>Active</span><strong>{dur(sum('active_seconds'))}</strong></div>
        <div className="card"><span>Idle</span><strong>{dur(sum('idle_seconds'))}</strong></div>
        <div className="card"><span>Productivity</span><strong>{totalProd === null ? '—' : `${totalProd}%`}</strong></div>
      </section>

      <div className="legend" aria-hidden="true">
        {Object.entries(STATE_LABEL).map(([k, v]) => <span key={k}><i className={`st-${k}`} />{v}</span>)}
      </div>

      <table className="activity">
        <thead>
          <tr>
            <th>Employee</th><th>Device</th><th>First</th><th>Last</th><th>Active</th><th>Idle</th>
            <th>Working</th><th>Break</th><th>Sleep</th><th>Prod.</th><th>Sess.</th>
            <th className="tl-head"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={12} className="muted">No activity recorded for this day.</td></tr>}
          {rows.map((r) => (
            <tr key={`${r.device_id}-${r.employee_id}`}>
              <td>{r.employee_name}{r.employee_no ? <span className="muted"> · {r.employee_no}</span> : null}</td>
              <td>{r.machine_name}</td>
              <td>{time(r.first_active_at)}</td>
              <td>{time(r.last_active_at)}</td>
              <td>{dur(r.active_seconds)}</td>
              <td>{dur(r.idle_seconds)}</td>
              <td><strong>{dur(r.working_seconds)}</strong></td>
              <td title={`Locked ${dur(r.locked_seconds)} · Logged out ${dur(r.logged_out_seconds)}`}>{dur(r.break_seconds)}</td>
              <td>{dur(r.sleep_seconds)}</td>
              <td>{r.productivity === null ? '—' : `${Number(r.productivity)}%`}</td>
              <td>{r.session_count}</td>
              <td className="tl-cell">
                <div className="timeline" role="img" aria-label={`Timeline for ${r.employee_name} on ${r.machine_name}`}>
                  {intervals.filter((i) => i.device_id === r.device_id && i.employee_id === r.employee_id).map((i, n) => {
                    const s = new Date(i.started_at).getTime();
                    const e = new Date(i.ended_at).getTime();
                    return (
                      <span key={n} className={`st-${i.state}`}
                        style={{ left: `${((s - dayStart) / 864e5) * 100}%`, width: `${Math.max(((e - s) / 864e5) * 100, 0.08)}%` }}
                        title={`${STATE_LABEL[i.state]} ${time(s)}–${time(e)} (${dur((e - s) / 1000)})`} />
                    );
                  })}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
