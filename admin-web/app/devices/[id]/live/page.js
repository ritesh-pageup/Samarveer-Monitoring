import { notFound } from 'next/navigation';
import { encoderSettings, listDevices, liveSettings } from '@monitoring/core';
import { pool } from '@/lib/server';
import LiveView from './live-view';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Full-screen live view (the sidebar is hidden on this route, see components/Sidebar.js). Starts at once with the
// quality chosen on the Live History tab (?quality=hq); ?relay=1 forces the TURN relay (testing); ?start=1 (a Devices
// card's picture) starts the view at once instead of waiting for "Start live view".
export default async function LivePage({ params, searchParams }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const d = (await listDevices(pool, { deviceId: id }))[0];
  if (!d) notFound();
  const s = liveSettings();
  return (
    <LiveView
      device={{ id: d.id, pcName: d.machine_name, employeeName: d.employee_name ?? null, department: d.designation ?? null }}
      qualities={{ standard: encoderSettings('standard', s), hq: encoderSettings('hq', s) }}
      initialQuality={sp.quality === 'hq' ? 'hq' : 'standard'}
      relayOnly={sp.relay === '1'}
      autoStart={sp.start === '1'}
    />
  );
}
