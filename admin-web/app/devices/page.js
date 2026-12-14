import { activeLiveSession, listAlerts, listAssignableEmployees, listDevices, liveStatus } from '@monitoring/core';
import { pool } from '@/lib/server';
import { deviceView } from '@/lib/view';
import AutoRefresh from '../auto-refresh';
import DevicesView from './devices-view';

export const dynamic = 'force-dynamic';

const STATUSES = ['Online', 'Working', 'Idle', 'On break', 'Asleep', 'Shut down', 'Offline', 'Unassigned', 'Disabled'];

// Devices (design: UI-example DevicesView.tsx). The fleet is small (tens to a few hundred PCs), so the page loads
// every PC once and filters / sorts / pages in the browser; it refreshes every 30 s.
export default async function DevicesPage({ searchParams }) {
  const sp = await searchParams;
  const [rows, live, alerts, active, employees] = await Promise.all([
    listDevices(pool), liveStatus(pool), listAlerts(pool, { needsAttention: true, limit: 500 }), activeLiveSession(pool),
    listAssignableEmployees(pool),
  ]);
  const liveById = new Map(live.map((r) => [r.device_id, r]));
  const ctx = {
    bucket: process.env.S3_BUCKET,
    liveDeviceId: active?.device_id ?? null,
    alertDeviceIds: new Set(alerts.map((a) => a.device_id)),
    now: live[0]?.db_now ? new Date(live[0].db_now).getTime() : Date.now(),
  };
  const devices = await Promise.all(rows.map((d) => deviceView(d, liveById.get(d.id), ctx)));
  const status = typeof sp.status === 'string' && STATUSES.includes(sp.status) ? sp.status : 'All';
  return (
    <>
      <AutoRefresh seconds={30} />
      <DevicesView
        devices={devices}
        initialStatusFilter={status}
        employees={employees.map((e) => ({ id: e.id, name: e.name, employeeNo: e.employee_no, designation: e.designation ?? null }))}
      />
    </>
  );
}
