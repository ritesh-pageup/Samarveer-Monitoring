import { auditBetween, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { rangeParams } from '@/lib/rangeParams';
import { Card } from '../_dashboard/ui';
import { auditRows } from '../_detail/alerts';
import { RangePicker } from '../people/[id]/manage';
import AuditBoard from './board';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Audit log · Samarveer Monitoring' };

// Audit log: every admin action (assignments, edits, live views, screenshots, uninstall codes, alerts, reports,
// settings, sign-ins) in the chosen window (?ar= / ?ao=, default last 30 days).

export default async function AuditPage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const today = todayIst();
  const range = rangeParams(one, today, 30);
  const rows = auditRows(await auditBetween(pool, { from: range.start, to: range.end }), today);
  const by = (c) => rows.filter((r) => r.category === c).length;
  const tiles = [
    ['Entries', rows.length, `in the ${range.label.toLowerCase().startsWith('last') ? range.label.toLowerCase() : `period ${range.label}`}`],
    ['Live views', by('Live view'), 'started or stopped'],
    ['Changes', by('Assignment') + by('Edit') + by('Enable/Disable') + by('Settings'), 'assignments, edits, settings'],
    ['Refused / failed', rows.filter((r) => r.isDanger).length, 'failed sign-ins, refused uninstalls'],
  ];
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Audit log</h1>
          <p className="font-body text-body-md text-light-text-muted">Every admin action and security event · kept permanently · IST</p>
        </div>
        <RangePicker days={range.days} offset={range.offset} label={range.label} tab={null} defaultDays={30} />
      </div>
      <Card className="p-lg">
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-y-lg lg:divide-x divide-light-border">
          {tiles.map(([l, n, note], i) => (
            <div key={l} className={i ? 'lg:pl-lg' : ''}>
              <dt className="font-body text-body-sm text-light-text-muted">{l}</dt>
              <dd className={`mt-sm font-display text-[30px] leading-[36px] font-bold tabular-nums ${l === 'Refused / failed' && n ? 'text-light-danger' : 'text-light-text'}`}>{n}</dd>
              <dd className="mt-xs font-body text-body-sm text-light-text-muted">{note}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <AuditBoard rows={rows} />
    </main>
  );
}
