import { HEARTBEAT_SECONDS, OFFLINE_AFTER_SECONDS, listSettings } from '@monitoring/core';
import { pool } from '@/lib/server';
import { fmtDayTime } from '@/lib/format';
import { Card } from '../_dashboard/ui';
import SettingsForm from './form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Settings · Samarveer Monitoring' };

// Settings: monitoring settings stored in the database (server-core/src/settings.js). Saved values apply to the
// panel at once and to the PCs on their next check-in (every 15 s). Every change is in the audit log.

export default async function SettingsPage() {
  const settings = (await listSettings(pool)).map((s) => ({ ...s, updatedAtText: s.updatedAt ? fmtDayTime(s.updatedAt) : null, updatedAt: null }));
  const fixed = [
    ['PCs check in every', `${HEARTBEAT_SECONDS} seconds`], ['Offline after', `${OFFLINE_AFTER_SECONDS} seconds without a check-in`],
    ['Screenshots kept for', '24 hours'], ['Work days', 'Monday–Saturday, minus HRMS holidays'], ['Time zone', 'IST (Asia/Kolkata)'],
  ];
  return (
    <main className="flex-1 w-full max-w-[1100px] mx-auto px-base md:px-2xl pt-xl pb-[110px] flex flex-col gap-lg">
      <div>
        <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Settings</h1>
        <p className="font-body text-body-md text-light-text-muted">Changes apply to the panel at once and to every PC on its next check-in. Each change is recorded in the audit log.</p>
      </div>
      <SettingsForm settings={settings} />
      <Card className="p-lg">
        <h2 className="font-title text-[17px] font-semibold text-light-text">Fixed</h2>
        <p className="font-body text-body-sm text-light-text-muted">Built into the system</p>
        <dl className="mt-base grid grid-cols-1 sm:grid-cols-2 gap-x-lg gap-y-sm font-body text-body-md">
          {fixed.map(([l, v]) => <div key={l} className="flex justify-between gap-sm border-b border-light-border/60 py-xs"><dt className="text-light-text-muted">{l}</dt><dd className="text-light-text text-right">{v}</dd></div>)}
        </dl>
      </Card>
    </main>
  );
}
