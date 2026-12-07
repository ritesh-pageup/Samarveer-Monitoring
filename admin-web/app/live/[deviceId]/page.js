import { notFound } from 'next/navigation';
import { encoderSettings, listDevices, liveSettings, liveUsageToday } from '@monitoring/core';
import { pool } from '@/lib/server';
import LiveViewer from './viewer';

export const dynamic = 'force-dynamic';

export default async function LiveDevicePage({ params, searchParams }) {
  const { deviceId } = await params;
  const sp = await searchParams;
  const device = (await listDevices(pool)).find((d) => d.id === deviceId);
  if (!device) notFound();
  const s = liveSettings();
  const used = await liveUsageToday(pool);
  const label = `${device.employee_name ?? 'Unassigned'}${device.employee_no ? ` (${device.employee_no})` : ''} · ${device.machine_name}`;
  return (
    <main>
      <header>
        <h1>Live view</h1>
        <p className="muted">
          The employee sees an on-screen notice while you watch. Video stops if the PC is locked or goes offline.
          One live session at a time; {Math.round((s.dailyCapSeconds - used) / 60)} of {s.dailyCapSeconds / 60} minutes left today. Every session is logged.
        </p>
      </header>
      {!s.liveEnabled && <p className="login-error">Live view is disabled (LIVE_ENABLED=false).</p>}
      {device.status !== 'online' && <p className="login-error">This PC is {device.status}. Live view needs it online.</p>}
      <LiveViewer deviceId={device.id} label={label} relayOnly={sp.relay === '1'}
        qualities={{ standard: encoderSettings('standard', s), hq: encoderSettings('hq', s) }} />
    </main>
  );
}
