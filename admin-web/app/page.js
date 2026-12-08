import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { buildDashboard, dailySummary, listAlerts, liveSettings, liveStatus, liveUsageToday, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { dur, fmtTime, fmtTimeSec, since } from '@/lib/format';
import { deviceStatus } from '@/lib/view';
import { StatusBadge } from '@/components/StatusBadge';
import AutoRefresh from './auto-refresh';
import AlertAckButton from '@/components/AlertAckButton';
import RefreshButton from '@/components/RefreshButton';

export const dynamic = 'force-dynamic';

const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
const th = 'px-base py-md font-label text-label-sm text-light-text-muted';

// Dashboard (design: UI-example DashboardView.tsx): today's picture, refreshed every 15 s.
export default async function DashboardPage() {
  const [live, today, alerts, usedSec] = await Promise.all([
    liveStatus(pool), dailySummary(pool, { day: todayIst() }), listAlerts(pool, { needsAttention: true, limit: 20 }), liveUsageToday(pool),
  ]);
  const { totals: t, departments } = buildDashboard(live, today);
  const now = live[0]?.db_now ? new Date(live[0].db_now).getTime() : Date.now();
  const capMin = Math.round(liveSettings().dailyCapSeconds / 60);
  const usedMin = Math.round(usedSec / 60);
  const livePct = capMin ? Math.min(100, Math.round((usedMin / capMin) * 100)) : 100;
  const prod = t.productivity ?? 0;

  const kpis = [
    { label: 'PCs', value: t.devices, color: 'text-light-text', status: '' },
    { label: 'Online', value: t.online, color: 'text-status-online-text', status: 'Online' },
    { label: 'Working', value: t.active, color: 'text-status-working-text', status: 'Working' },
    { label: 'Idle', value: t.idle, color: 'text-status-idle-text', status: 'Idle' },
    { label: 'On break', value: t.onBreak, color: 'text-status-break-text', status: 'On break' },
    { label: 'Asleep', value: t.asleep, color: 'text-status-asleep-text', status: 'Asleep' },
    { label: 'Offline', value: t.offline, color: 'text-status-offline-text', status: 'Offline' },
  ];

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-xl py-xl flex flex-col gap-xl">
      <AutoRefresh seconds={15} />
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-text">Dashboard</h1>
          <p className="font-body text-body-md text-light-text-muted">Today, IST · refreshes every 15 s</p>
        </div>
        <div className="flex items-center gap-sm text-light-text-muted">
          <span className="font-body text-body-sm tabular-nums">Updated {fmtTimeSec(now)}</span>
          <RefreshButton label="Refresh dashboard" />
        </div>
      </div>

      <section aria-label="Device status counts" className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-base items-stretch">
        {kpis.map((k) => (
          <Link key={k.label} href={k.status ? `/devices?status=${encodeURIComponent(k.status)}` : '/devices'}
            className="text-left bg-light-surface border border-light-border rounded-md p-base flex flex-col gap-xs h-full hover:border-light-primary/50 hover:bg-light-surface-muted/40 transition-colors duration-150">
            <h2 className="font-label text-label-sm text-light-text-muted">{k.label}</h2>
            <p className={`font-kpi text-kpi-md ${k.color} tabular-nums`}>{k.value}</p>
          </Link>
        ))}
      </section>

      <section aria-label="Today's hours and productivity" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-base items-stretch">
        {[['Working hours today', dur(t.workingSeconds)], ['Idle hours today', dur(t.idleSeconds)], ['Break hours today', dur(t.breakSeconds)]].map(([label, value]) => (
          <article key={label} className="bg-light-surface border border-light-border rounded-md p-base flex flex-col gap-xs h-full">
            <h2 className="font-label text-label-sm text-light-text-muted">{label}</h2>
            <p className="font-kpi text-kpi-md text-light-text tabular-nums">{value}</p>
          </article>
        ))}
        <article className="bg-light-surface border border-light-border rounded-md p-base flex items-center justify-between gap-base h-full">
          <div className="flex flex-col gap-xs">
            <h2 className="font-label text-label-sm text-light-text-muted">Avg productivity</h2>
            <p className="font-kpi text-kpi-md text-light-text tabular-nums">{pct(t.productivity)}</p>
          </div>
          <svg className="w-3xl h-3xl -rotate-90 shrink-0" viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="15" fill="none" className="stroke-light-surface-muted" strokeWidth="3.5" />
            <circle cx="18" cy="18" r="15" fill="none" className="stroke-status-working-text" strokeWidth="3.5"
              strokeDasharray="94.25" strokeDashoffset={(94.25 * (1 - Math.min(100, prod) / 100)).toFixed(2)} strokeLinecap="round" />
          </svg>
        </article>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-base items-start">
        <section className="lg:col-span-2 bg-light-surface border border-light-border rounded-md overflow-hidden">
          <div className="px-base py-md border-b border-light-border flex items-center justify-between gap-base">
            <h2 className="font-title text-title-md text-light-text">Live status</h2>
            <Link href="/devices" className="font-label text-label-md text-light-primary hover:underline whitespace-nowrap shrink-0">View all devices</Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-light-surface-muted border-b border-light-border">
                <tr>
                  <th scope="col" className={th}>Status</th><th scope="col" className={th}>Employee</th><th scope="col" className={th}>Department</th>
                  <th scope="col" className={th}>PC</th><th scope="col" className={th}>Since</th><th scope="col" className={th}>For</th>
                  <th scope="col" className={`${th} text-right`}>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-border">
                {live.length === 0 && (
                  <tr><td colSpan={7} className="px-base py-xl text-center font-body text-body-md text-light-text-muted">No monitored PCs yet. Install the agent on a PC to see it here.</td></tr>
                )}
                {live.map((r) => (
                  <tr key={r.device_id} className="hover:bg-light-surface-muted transition-colors duration-150">
                    <td className="px-base py-md"><StatusBadge status={deviceStatus({ status: 'online', employee_id: r.employee_id }, r)} /></td>
                    <td className="px-base py-md">
                      {r.employee_name ? (
                        <div className="flex flex-col">
                          <span className="font-body text-body-md text-light-text">{r.employee_name}</span>
                          <span className="font-body text-body-sm text-light-text-muted">{r.employee_no}</span>
                        </div>
                      ) : <span className="font-body text-body-md text-light-text-muted">—</span>}
                    </td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted">{r.employee_id ? r.department : '—'}</td>
                    <td className="px-base py-md font-label text-label-md text-light-text whitespace-nowrap">{r.machine_name}</td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted tabular-nums">{fmtTime(r.since)}</td>
                    <td className="px-base py-md font-body text-body-md text-light-text tabular-nums whitespace-nowrap">{since(r.since, now)}</td>
                    <td className="px-base py-md text-right">
                      <Link href={`/devices/${r.device_id}`} className="font-label text-label-md text-light-primary hover:underline whitespace-nowrap">View</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="flex flex-col gap-base">
          <section id="alerts-panel" className="bg-light-surface border border-light-border rounded-md overflow-hidden">
            <div className="px-base py-md border-b border-light-border">
              <h2 className="font-title text-title-md text-light-text">Alerts ({alerts.length})</h2>
            </div>
            {alerts.length === 0 ? (
              <div className="p-xl flex flex-col items-center text-center gap-sm">
                <CheckCircle2 className="w-xl h-xl text-status-working-text" aria-hidden="true" />
                <p className="font-label text-label-md text-light-text">No open alerts</p>
                <p className="font-body text-body-sm text-light-text-muted">All PCs are reporting normally.</p>
              </div>
            ) : (
              <ul className="divide-y divide-light-border">
                {alerts.map((a) => (
                  <li key={a.id} className="p-base flex flex-col gap-sm">
                    <div className="flex items-center justify-between gap-sm">
                      <Link href={`/devices/${a.device_id}`} className="flex items-center gap-sm hover:text-light-primary">
                        <span aria-hidden="true" className="w-sm h-sm rounded-full bg-light-danger shrink-0" />
                        <span className="font-label text-label-md text-light-text">{a.machine_name}</span>
                      </Link>
                      <span className="font-body text-body-sm text-light-text-muted tabular-nums">{fmtTime(a.raised_at)}</span>
                    </div>
                    <p className="font-body text-body-sm text-light-text-muted">{a.message}</p>
                    <div className="flex justify-end"><AlertAckButton alertId={a.id} /></div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-light-surface border border-light-border rounded-md p-base flex flex-col gap-md">
            <div className="flex items-center justify-between gap-sm">
              <h2 className="font-title text-title-md text-light-text">Live view today</h2>
              <span className="font-body text-body-sm text-light-text-muted tabular-nums">{livePct}% used</span>
            </div>
            <p className="font-body text-body-md text-light-text tabular-nums">{usedMin} min of {capMin} min</p>
            <div className="w-full h-sm rounded-full bg-light-surface-muted overflow-hidden" role="progressbar" aria-valuenow={usedMin} aria-valuemin={0} aria-valuemax={capMin}>
              <div className="h-full bg-light-primary rounded-full" style={{ width: `${Math.max(2, livePct)}%` }} />
            </div>
          </section>
        </div>
      </div>

      <section className="bg-light-surface border border-light-border rounded-md overflow-hidden">
        <div className="px-base py-md border-b border-light-border">
          <h2 className="font-title text-title-md text-light-text">By department</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-light-surface-muted border-b border-light-border">
              <tr>
                <th scope="col" className={th}>Department</th>
                {['Employees', 'Online', 'Working', 'Idle', 'On break', 'Offline', 'Working h', 'Idle h', 'Break h', 'Productivity'].map((h) => (
                  <th key={h} scope="col" className={`${th} text-right`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-border tabular-nums">
              {departments.length === 0 && (
                <tr><td colSpan={11} className="px-base py-xl text-center font-body text-body-md text-light-text-muted">No monitored PCs yet.</td></tr>
              )}
              {departments.map((d) => {
                const muted = d.name === 'Unassigned PCs';
                const c = muted ? 'text-light-text-muted' : 'text-light-text';
                return (
                  <tr key={d.name} className={muted ? 'bg-light-surface-muted' : 'hover:bg-light-surface-muted transition-colors duration-150'}>
                    <td className={`px-base py-md font-label text-label-md ${c}`}>{d.name}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${c}`}>{d.employees}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${c}`}>{d.online}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${muted ? c : 'text-status-working-text'}`}>{d.active}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${muted ? c : 'text-status-idle-text'}`}>{d.idle}</td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted text-right">{d.onBreak}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${!muted && d.offline > 0 ? 'text-status-offline-text' : 'text-light-text-muted'}`}>{d.offline}</td>
                    <td className={`px-base py-md font-body text-body-md text-right ${c}`}>{dur(d.workingSeconds)}</td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted text-right">{dur(d.idleSeconds)}</td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted text-right">{dur(d.breakSeconds)}</td>
                    <td className={`px-base py-md font-label text-label-md text-right ${c}`}>{pct(d.productivity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
