import { listDevices, listScreenshotEmployees, listScreenshots, presignScreenshotView, RETENTION_HOURS } from '@monitoring/core';
import { pool, s3, screenshotBucket } from '@/lib/server';
import Gallery from './gallery';

export const dynamic = 'force-dynamic';

const PAGE = 60;
const UUID = /^[0-9a-f-]{36}$/i;
const one = (v) => (Array.isArray(v) ? v[0] : v) || '';

/** <input type="datetime-local"> values are IST wall-clock times. */
function istToDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export default async function ScreenshotsPage({ searchParams }) {
  const sp = await searchParams;
  const employee = UUID.test(one(sp.employee)) ? one(sp.employee) : '';
  const device = UUID.test(one(sp.device)) ? one(sp.device) : '';
  const fromStr = one(sp.from);
  const toStr = one(sp.to);
  const before = one(sp.before) && !Number.isNaN(Date.parse(one(sp.before))) ? one(sp.before) : '';

  const bucket = screenshotBucket();
  const [shots, employees, devices] = await Promise.all([
    listScreenshots(pool, {
      employeeId: employee || null, deviceId: device || null,
      from: istToDate(fromStr), to: istToDate(toStr), before: before || null, limit: PAGE,
    }),
    listScreenshotEmployees(pool),
    listDevices(pool),
  ]);
  const items = await Promise.all(shots.map(async (s) => ({
    id: s.id,
    url: await presignScreenshotView(s3, bucket, s.s3_key),
    capturedAt: s.captured_at.toISOString(),
    employee: s.employee_name ? `${s.employee_name}${s.employee_no ? ` (${s.employee_no})` : ''}` : 'Unassigned',
    machine: s.machine_name,
    width: s.width,
    height: s.height,
  })));

  const keep = new URLSearchParams(Object.entries({ employee, device, from: fromStr, to: toStr }).filter(([, v]) => v));
  const older = shots.length === PAGE
    ? `?${new URLSearchParams([...keep, ['before', shots.at(-1).captured_at.toISOString()]])}`
    : null;

  return (
    <main>
      <header>
        <h1>Screenshots</h1>
        <p className="muted">Last {RETENTION_HOURS} hours only; older screenshots are deleted. Times in IST.</p>
      </header>

      <form className="filters" method="get">
        <label>Employee
          <select name="employee" defaultValue={employee}>
            <option value="">All employees</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.employee_no ? ` (${e.employee_no})` : ''} · {e.count}</option>)}
          </select>
        </label>
        <label>Device
          <select name="device" defaultValue={device}>
            <option value="">All devices</option>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.machine_name}{d.employee_name ? ` · ${d.employee_name}` : ''}</option>)}
          </select>
        </label>
        <label>From <input type="datetime-local" name="from" defaultValue={fromStr} /></label>
        <label>To <input type="datetime-local" name="to" defaultValue={toStr} /></label>
        <button type="submit">Apply</button>
        {keep.size > 0 && <a href="/screenshots">Clear</a>}
      </form>

      {items.length === 0
        ? <p className="muted">No screenshots match.</p>
        : <Gallery items={items} />}

      <div className="pager">
        {before && <a href={`?${keep}`}>« Newest</a>}
        {older && <a href={older}>Older »</a>}
      </div>
    </main>
  );
}
