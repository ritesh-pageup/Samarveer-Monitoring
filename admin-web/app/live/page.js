import { activeLiveSession, listLiveSessions, liveSettings, liveUsageToday } from '@monitoring/core';
import { pool } from '@/lib/server';
import { dur, fmtDateTime } from '@/lib/format';

export const dynamic = 'force-dynamic';

const STATUS = { requested: 'Connecting', live: 'Live', ended: 'Ended', failed: 'No video', cap_reached: 'Limit reached' };
const REASON = { admin_stop: 'stopped by admin', tab_closed: 'viewer closed the tab', viewer_gone: 'viewer disconnected', no_media: 'video never started', daily_cap: 'daily limit', setup_error: 'setup error' };

export default async function LiveHistoryPage() {
  const [rows, used, active] = await Promise.all([listLiveSessions(pool, { limit: 300 }), liveUsageToday(pool), activeLiveSession(pool)]);
  const s = liveSettings();
  const pct = s.dailyCapSeconds ? Math.min(100, Math.round((used * 100) / s.dailyCapSeconds)) : 100;
  return (
    <main>
      <header>
        <h1>Live monitoring history</h1>
        <p className="muted">Who viewed whose screen, when and for how long. Start a live view from Dashboard or Devices.</p>
      </header>
      <section className="cards">
        <div className="card"><span>Used today</span><strong>{dur(used)}</strong></div>
        <div className="card"><span>Daily limit</span><strong>{dur(s.dailyCapSeconds)}</strong></div>
        <div className="card"><span>Left today</span><strong>{dur(Math.max(0, s.dailyCapSeconds - used))}</strong></div>
        <div className="card"><span>Now</span><strong>{active ? `${active.admin_username} → ${active.employee_name ?? active.machine_name}` : 'No live session'}</strong></div>
      </section>
      <div className="usage" role="img" aria-label={`${pct}% of today's live-view limit used`}><span style={{ width: `${pct}%` }} /></div>
      <table>
        <thead><tr><th>Employee</th><th>Emp. no</th><th>PC</th><th>Admin</th><th>Requested</th><th>Video from</th><th>Ended</th><th>Duration</th><th>Quality</th><th>Status</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={10} className="muted">No live sessions yet.</td></tr>}
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.employee_name ?? '—'}</td>
              <td>{r.employee_no ?? '—'}</td>
              <td>{r.machine_name}</td>
              <td>{r.admin_name ?? r.admin_username}</td>
              <td>{fmtDateTime(r.requested_at)}</td>
              <td>{fmtDateTime(r.media_started_at)}</td>
              <td>{fmtDateTime(r.ended_at)}</td>
              <td>{dur(r.media_seconds)}</td>
              <td>{r.quality === 'hq' ? 'High (15 FPS)' : 'Standard'}</td>
              <td>{STATUS[r.status] ?? r.status}{r.end_reason ? <span className="muted"> · {REASON[r.end_reason] ?? r.end_reason}</span> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
