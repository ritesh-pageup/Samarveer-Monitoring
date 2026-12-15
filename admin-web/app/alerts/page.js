import { allAlerts, IDLE_ALERT_MINUTES, LOW_PRODUCTIVITY, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { rangeParams } from '@/lib/rangeParams';
import { fmtTime } from '@/lib/format';
import AutoRefresh from '../auto-refresh';
import { Card } from '../_dashboard/ui';
import { alertRows } from '../_detail/alerts';
import { RangePicker } from '../people/[id]/manage';
import AlertsBoard from './board';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Alerts · Samarveer Monitoring' };

// Alerts (all people and PCs): the rules from People -> Alerts for everyone, plus PC alerts raised while nobody was
// assigned. ?ar= / ?ao= pick the window (default last 7 days).

const TYPES = [
  ['agent_offline', 'PC stopped reporting'], ['agent_stopped', 'Agent stopped'], ['idle', 'Idle over the limit'],
  ['low_productivity', 'Low productivity'], ['late_start', 'Late start'], ['left_early', 'Left early'], ['absent', 'Absent'],
];

export default async function AlertsPage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const today = todayIst();
  const range = rangeParams(one, today, 7);
  const data = await allAlerts(pool, { from: range.from, to: range.to });
  const rows = alertRows(data.alerts, today).map((r, i) => {
    const a = data.alerts[i];
    return { ...r, kind: a.kind, employeeId: a.employeeId ?? null, who: a.employeeName ?? null, pcName: a.pcName ?? null, deviceId: a.deviceId ?? null, department: a.department ?? null };
  });
  const open = data.alerts.filter((a) => a.open);
  const count = (kinds) => open.filter((a) => kinds.includes(a.kind)).length;
  const tiles = [
    ['Open', open.length, open.length ? 'text-light-danger' : 'text-light-text', `${data.alerts.length} in total`],
    ['PCs not reporting', count(['agent_offline', 'agent_stopped']), 'text-light-text', 'stopped reporting or agent stopped'],
    ['Idle / productivity', count(['idle', 'low_productivity']), 'text-light-text', `idle ${IDLE_ALERT_MINUTES}m+ · below ${LOW_PRODUCTIVITY}%`],
    ['Attendance', count(['late_start', 'left_early', 'absent']), 'text-light-text', 'late, left early, absent'],
  ];
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <AutoRefresh seconds={60} />
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Alerts</h1>
          <p className="font-body text-body-md text-light-text-muted">Raised by the rules for every person and PC · updated {fmtTime(data.now)}</p>
        </div>
        <RangePicker days={range.days} offset={range.offset} label={range.label} tab={null} defaultDays={7} />
      </div>
      <Card className="p-lg">
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-y-lg lg:divide-x divide-light-border">
          {tiles.map(([l, n, cls, note], i) => (
            <div key={l} className={i ? 'lg:pl-lg' : ''}>
              <dt className="font-body text-body-sm text-light-text-muted">{l}{i ? ' · open' : ''}</dt>
              <dd className={`mt-sm font-display text-[30px] leading-[36px] font-bold tabular-nums ${cls}`}>{n}</dd>
              <dd className="mt-xs font-body text-body-sm text-light-text-muted">{note}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <AlertsBoard rows={rows} types={TYPES} />
      <p className="font-body text-body-sm text-light-text-muted">
        Rules and limits are in Settings. Acknowledging an alert here is the same as on the person&apos;s or PC&apos;s page; it is recorded in the audit log.
      </p>
    </main>
  );
}
