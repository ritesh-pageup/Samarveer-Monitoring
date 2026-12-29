import Link from 'next/link';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { devicesList, listAssignableEmployees, presignScreenshotView, previewSettings, removedDevices } from '@monitoring/core';
import { pool, s3 } from '@/lib/server';
import { dur, fmtTime, initials } from '@/lib/format';
import SafeImg from '@/components/SafeImg';
import AutoRefresh from '../auto-refresh';
import { Avatar, Dot, StatusPill } from '../_dashboard/ui';
import { ActionsHost, AssignLink, CardMenu, DeviceFilters, RestoreButton, SortSelect, ViewSwitch } from './_parts';
import { LiveCard, LiveCardsProvider } from './live-cards';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Devices · Samarveer Monitoring' };

// Devices (design: Devices · Cards / Table). Every active PC; archived and disabled PCs are under their own tab (Restore). Filters, status tab, sort, view and page live
// in the URL, so the 30 s refresh keeps the view.

const TZ = 'Asia/Kolkata';
const PER_PAGE = 9; // also the most live cards streaming at once (see live-cards.js)
const KEYS = ['view', 'q', 'dept', 'branch', 'os', 'agent', 'status', 'sort', 'page'];
const SORTS = { '': 'needs attention first', name: 'PC name A–Z', employee: 'employee A–Z', seen: 'last seen, oldest first' };
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
const dayMonth = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short' });
const long = (sec) => (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : dur(sec));
const ago = (d, now) => long(Math.max(0, (now - new Date(d).getTime()) / 1000));
const osName = (v) => (v ? String(v).replace(/\s*\(.*$/, '') : '—');
const ver = (v) => (v ? String(v).replace(/\+.*$/, '') : '—');

export default async function DevicesPage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const params = Object.fromEntries(KEYS.map((k) => [k, one(k)]).filter(([, v]) => v));
  const view = params.view === 'table' ? 'table' : 'cards';
  const [data, employees, designations, branches, removedRows] = await Promise.all([
    devicesList(pool), listAssignableEmployees(pool),
    pool.query('SELECT id, name FROM public.designations ORDER BY name').then((r) => r.rows),
    pool.query('SELECT id, name FROM public.branches ORDER BY name').then((r) => r.rows),
    removedDevices(pool),
  ]);
  const now = new Date(data.now).getTime();
  const today = istDayOf(now);
  const all = data.list.filter((d) => !d.disabled); // disabled PCs are listed under Archived & disabled

  // ---- filters, then the status tab
  const q = (params.q ?? '').toLowerCase();
  const base = all.filter((d) => (!q || `${d.pcName} ${d.employeeName ?? ''} ${d.employeeNo ?? ''}`.toLowerCase().includes(q))
    && (!params.dept || (params.dept === 'none' ? d.employeeId && !d.designationId : d.designationId === params.dept))
    && (!params.branch || (params.branch === 'none' ? d.employeeId && !d.branchId : d.branchId === params.branch))
    && (!params.os || d.os.family === params.os)
    && (!params.agent || (params.agent === 'update' ? d.outdated : ver(d.agentVersion) === params.agent)));
  const removed = removedRows.filter((d) => !q || `${d.machine_name} ${d.employee_name ?? ''} ${d.employee_no ?? ''}`.toLowerCase().includes(q));
  const counts = { all: base.length, online: base.filter((d) => d.online).length, offline: base.filter((d) => !d.online).length, setup: base.filter((d) => d.needsSetup).length, removed: removed.length };
  const status = ['online', 'offline', 'setup', 'removed'].includes(params.status) ? params.status : '';
  const showRemoved = status === 'removed';
  const list = base.filter((d) => !status || (status === 'online' ? d.online : status === 'offline' ? !d.online : d.needsSetup));

  // ---- sort: problems first (not reporting, needs setup, idle, on break, offline, working), then name
  const rank = (d) => (d.notReporting || d.stopped ? 0 : d.disabled ? 7 : d.needsSetup ? 1 : { idle: 2, break: 3, offline: 4, working: 5, online: 5 }[d.group] ?? 6);
  const byName = (a, b) => a.pcName.localeCompare(b.pcName);
  const sorters = {
    '': (a, b) => rank(a) - rank(b) || byName(a, b),
    name: byName,
    employee: (a, b) => (a.employeeName ?? '￿').localeCompare(b.employeeName ?? '￿') || byName(a, b),
    seen: (a, b) => new Date(a.lastSeen ?? 0) - new Date(b.lastSeen ?? 0) || byName(a, b),
  };
  const sort = params.sort in sorters ? params.sort : '';
  list.sort(sorters[sort]);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.page, 10) || 1));
  const shown = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const bucket = process.env.S3_BUCKET;
  const thumbs = view === 'cards' ? await Promise.all(shown.map((d) => (bucket && d.shotKey && d.online && !d.disabled
    ? presignScreenshotView(s3, bucket, d.shotKey).catch(() => null) : null))) : [];

  // ---- text per PC
  const seen = (d) => {
    if (d.online && !d.disabled) return { text: 'Now', cls: 'text-light-text' };
    if (!d.lastSeen) return { text: 'Never', cls: 'text-light-text-muted' };
    const t = istDayOf(d.lastSeen) === today ? fmtTime(d.lastSeen) : `${dayMonth(d.lastSeen)}, ${fmtTime(d.lastSeen)}`;
    if (d.notReporting) return { text: istDayOf(d.lastSeen) === today ? `${t} · ${ago(d.lastSeen, now)} ago` : `${t} · not reporting`, cls: 'text-light-danger' };
    return { text: t, cls: 'text-light-text' };
  };
  const note = (d) => {
    if (d.disabled) return { text: 'monitoring paused', cls: 'text-light-text-muted' };
    if (!d.online) {
      if (d.notReporting) return istDayOf(d.lastSeen) === today ? { text: `${ago(d.lastSeen, now)} · not reporting`, cls: 'text-light-danger' } : { text: `since ${dayMonth(d.lastSeen)}`, cls: 'text-light-danger' };
      if (d.uninstalled) return { text: 'agent uninstalled', cls: 'text-light-text-muted' };
      return { text: d.lastSeen ? `since ${istDayOf(d.lastSeen) === today ? fmtTime(d.lastSeen) : `${dayMonth(d.lastSeen)}, ${fmtTime(d.lastSeen)}`}` : 'never seen', cls: 'text-light-text-muted' };
    }
    if (!d.employeeId) return { text: 'no one assigned', cls: 'text-light-text-muted' };
    return { text: d.since ? `for ${ago(d.since, now)}` : '', cls: 'text-light-text-muted' };
  };
  const act = (d) => ({ id: d.id, pcName: d.pcName, employeeId: d.employeeId, location: d.location ?? '', tags: d.tags, disabled: d.disabled });
  const pageHref = (n) => {
    const qs = new URLSearchParams(Object.entries({ ...params, page: n > 1 ? String(n) : '' }).filter(([, v]) => v));
    return qs.size ? `/devices?${qs}` : '/devices';
  };
  const statusHref = (s) => {
    const qs = new URLSearchParams(Object.entries({ ...params, status: s, page: '' }).filter(([, v]) => v));
    return qs.size ? `/devices?${qs}` : '/devices';
  };
  const has = (k) => new Set(all.map((d) => d[k]).filter(Boolean));
  const deptIds = has('designationId'); const branchIds = has('branchId');
  const assignee = (d, compact) => (d.employeeId ? (
    <span className="flex items-center gap-md min-w-0">
      <Avatar name={d.employeeName} initials={initials(d.employeeName)} />
      <span className="min-w-0 flex flex-col">
        <span className="font-label text-label-lg text-light-text truncate">{d.employeeName}</span>
        <span className="font-body text-body-sm text-light-text-muted truncate">{d.employeeNo ?? '—'}{compact ? '' : ' · '}{compact ? '' : (d.department ?? <span className="text-status-idle-text">No department</span>)}{compact && d.department ? ` · ${d.department}` : ''}</span>
      </span>
    </span>
  ) : (
    <span className="flex items-center gap-md">
      <span className="inline-flex items-center justify-center w-[36px] h-[36px] rounded-full border border-dashed border-light-text-muted/50 text-light-text-muted font-label text-label-sm shrink-0" aria-hidden="true">?</span>
      <span className="flex flex-col items-start">
        <span className="font-label text-label-lg text-status-idle-text">Not assigned</span>
        {!d.disabled && <AssignLink device={act(d)} />}
      </span>
    </span>
  ));
  const tabs = [['', 'All', counts.all, null], ['online', 'Online', counts.online, 'working'], ['offline', 'Offline', counts.offline, 'offline'], ['setup', 'Needs attention', counts.setup, 'idle'], ['removed', 'Archived & disabled', counts.removed, 'disabled']];
  const yearOf = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, year: 'numeric' });
  const when = (d) => (d ? `${dayMonth(d)}${yearOf(d) === yearOf(now) ? '' : ` ${yearOf(d)}`}, ${fmtTime(d)}` : '—');
  const th = 'px-md py-md font-body text-body-sm text-light-text-muted font-normal text-left whitespace-nowrap';

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <AutoRefresh seconds={30} />
      <ActionsHost employees={employees.map((e) => ({ id: e.id, name: e.name, employeeNo: e.employee_no, designation: e.designation ?? null }))} />
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Devices</h1>
          <div className="mt-xs flex flex-wrap items-center gap-md">
            <span className="font-body text-body-md text-light-text-muted">
              {`${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long' })}, ${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' })}`}
            </span>
            <span className="inline-flex items-center gap-xs px-sm py-[2px] rounded-full bg-status-working-bg text-status-working-text font-label text-label-sm">
              <span className="w-[6px] h-[6px] rounded-full bg-fill-working animate-pulse" aria-hidden="true" />Live · updated {fmtTime(now)}
            </span>
          </div>
        </div>
        <ViewSwitch params={params} view={view} />
      </div>

      <section className="bg-light-surface border border-light-border rounded-lg flex flex-col min-w-0" aria-label="PCs">
        <div className="px-lg pt-lg pb-md flex flex-col gap-base">
          <DeviceFilters params={params} departments={designations.filter((d) => deptIds.has(d.id))} hasNoDepartment={all.some((d) => d.employeeId && !d.designationId)}
            branches={branches.filter((b) => branchIds.has(b.id))} hasNoBranch={all.some((d) => d.employeeId && !d.branchId)}
            osList={[...new Set(all.map((d) => d.os.family))].sort()} agents={[...new Set(all.map((d) => ver(d.agentVersion)).filter((v) => v !== '—'))].sort().reverse()} />
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <nav aria-label="Status" className="inline-flex flex-wrap rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
              {tabs.map(([k, l, n, dot]) => (
                <Link key={k || 'all'} href={statusHref(k)} aria-current={status === k ? 'page' : undefined}
                  className={`inline-flex items-center gap-xs px-md py-xs rounded-md font-label text-label-md ${status === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
                  {dot && <Dot group={dot} />}{l}<span className="text-light-text-muted font-normal tabular-nums">{n}</span>
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-md">
              <span className="font-body text-body-md text-light-text-muted tabular-nums">{showRemoved ? removed.length : list.length} PC{(showRemoved ? removed.length : list.length) === 1 ? '' : 's'}</span>
              {!showRemoved && <SortSelect params={params} />}
            </div>
          </div>
        </div>

        {showRemoved && (removed.length === 0 ? (
          <p className="px-lg py-2xl text-center font-body text-body-md text-light-text-muted border-t border-light-border">
            {removedRows.length ? 'No archived or disabled PC matches this search.' : 'No archived or disabled PCs.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <p className="px-lg pb-md font-body text-body-sm text-light-text-muted">
              Disabled PCs keep their agent but nothing they send is accepted. Archived PCs were removed from the panel and their agent can&apos;t register again. Restore brings either back; an archived PC then needs the agent installed again.
            </p>
            <table className="w-full border-collapse min-w-[920px]">
              <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
                <th scope="col" className={`${th} pl-lg`}>PC</th><th scope="col" className={th}>State</th><th scope="col" className={th}>Assigned to</th>
                <th scope="col" className={th}>Agent</th><th scope="col" className={th}>Last seen</th><th scope="col" className={`${th} pr-lg text-right`}><span className="sr-only">Restore</span></th>
              </tr></thead>
              <tbody className="divide-y divide-light-border">
                {removed.map((d) => (
                  <tr key={d.id} className="hover:bg-light-surface-muted/60">
                    <td className="pl-lg pr-md py-md">
                      <span className="flex flex-col">
                        {d.archived ? <span className="font-label text-label-lg text-light-text">{d.machine_name}</span>
                          : <Link href={`/devices/${d.id}`} className="font-label text-label-lg text-light-text hover:underline">{d.machine_name}</Link>}
                        <span className="font-body text-body-sm text-light-text-muted">{osName(d.os_version)}</span>
                      </span>
                    </td>
                    <td className="px-md py-md whitespace-nowrap">
                      <span className={`inline-flex items-center px-sm py-[2px] rounded-full font-label text-label-sm ${d.archived ? 'bg-light-surface-muted text-light-text border border-light-border' : 'bg-status-idle-bg text-status-idle-text'}`}>{d.archived ? 'Archived' : 'Disabled'}</span>
                      <div className="mt-[2px] font-body text-body-sm text-light-text-muted">{when(d.archived_at ?? d.removed_at ?? d.updated_at)}{d.removed_by ? ` · by ${d.removed_by}` : ''}</div>
                    </td>
                    <td className="px-md py-md">{d.employee_name
                      ? <span className="flex flex-col"><span className="font-label text-label-lg text-light-text">{d.employee_name}</span><span className="font-body text-body-sm text-light-text-muted">{d.employee_no ?? '—'}</span></span>
                      : <span className="font-body text-body-md text-light-text-muted">Not assigned</span>}</td>
                    <td className="px-md py-md font-body text-body-md text-light-text whitespace-nowrap">{ver(d.agent_version)}{d.uninstalled_at ? <span className="text-light-text-muted"> · uninstalled</span> : ''}</td>
                    <td className="px-md py-md font-body text-body-md text-light-text whitespace-nowrap">{when(d.last_seen)}</td>
                    <td className="pr-lg py-md text-right"><RestoreButton device={{ id: d.id, pcName: d.machine_name, archived: d.archived, employeeName: d.employee_name }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {!showRemoved && shown.length === 0 && (
          <p className="px-lg py-2xl text-center font-body text-body-md text-light-text-muted border-t border-light-border">
            {all.length === 0 ? 'No PCs yet: install the agent on a PC (install-agent.cmd) and it appears here.' : 'No PC matches these filters.'}
          </p>
        )}

        {!showRemoved && view === 'table' && shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse min-w-[920px]">
              <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
                <th scope="col" className={`${th} pl-lg`}>PC</th><th scope="col" className={th}>Status</th><th scope="col" className={th}>Assigned to</th>
                <th scope="col" className={th}>Agent</th><th scope="col" className={th}>Last seen</th><th scope="col" className="w-[40px]"><span className="sr-only">Open</span></th>
              </tr></thead>
              <tbody className="divide-y divide-light-border">
                {shown.map((d) => {
                  const n = note(d); const s = seen(d);
                  return (
                    <tr key={d.id} className="relative hover:bg-light-surface-muted/60">
                      <td className="pl-lg pr-md py-md">
                        <Link href={`/devices/${d.id}`} className="flex flex-col after:absolute after:inset-0">
                          <span className="font-label text-label-lg text-light-text">{d.pcName}</span>
                          <span className="font-body text-body-sm text-light-text-muted">{d.os.name}</span>
                        </Link>
                      </td>
                      <td className="px-md py-md whitespace-nowrap"><StatusPill group={d.group} /><div className={`mt-[2px] font-body text-body-sm ${n.cls}`}>{n.text}</div></td>
                      <td className="px-md py-md">{assignee(d)}</td>
                      <td className={`px-md py-md font-body text-body-md whitespace-nowrap ${d.outdated ? 'text-status-idle-text font-semibold' : 'text-light-text'}`}>{ver(d.agentVersion)}{d.outdated ? ' · Update needed' : ''}</td>
                      <td className={`px-md py-md font-body text-body-md whitespace-nowrap ${s.cls}`}>{s.text}</td>
                      <td className="pr-lg py-md"><ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!showRemoved && view === 'cards' && shown.length > 0 && (
          // Live cards: each card streams its PC (240p) while this page is shown; the page switch / leaving stops them.
          // Only PCs that can stream: online, monitored, assigned and not on break (locked / away). The others keep their
          // screenshot or placeholder instead of a "Connecting live…" that never connects.
          <LiveCardsProvider deviceIds={shown.filter((d) => d.online && !d.disabled && d.employeeId && d.group !== 'break').map((d) => d.id)} enabled={previewSettings().enabled}>
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-base px-lg pb-lg">
            {shown.map((d, i) => {
              const s = seen(d);
              const src = thumbs[i];
              const empty = d.disabled ? 'Monitoring paused'
                : !d.online ? (d.notReporting && istDayOf(d.lastSeen) === today ? `Not reporting for ${ago(d.lastSeen, now)}`
                  : d.lastSeen ? `Offline since ${istDayOf(d.lastSeen) === today ? fmtTime(d.lastSeen) : dayMonth(d.lastSeen)}${!d.notReporting && istDayOf(d.lastSeen) !== today ? `, ${fmtTime(d.lastSeen)}` : ''}` : 'Never seen')
                  : !d.employeeId ? '' : 'No screenshot yet';
              return (
                <li key={d.id} className="relative rounded-lg border border-light-border bg-light-surface flex flex-col hover:shadow-[0_4px_16px_rgba(16,24,40,0.08)]">
                  <Link href={`/devices/${d.id}`} aria-label={`Open ${d.pcName}`} className="absolute inset-0 z-0" />
                  {/* Only the picture is clipped (rounded top corners): the card's "…" menu must be able to extend past the card. */}
                  {/* The picture opens the full live view and starts it at once (when the PC can be watched), else the device. */}
                  <Link href={d.online && !d.disabled && d.employeeId ? `/devices/${d.id}/live?start=1` : `/devices/${d.id}`}
                    aria-label={d.online && !d.disabled && d.employeeId ? `Watch ${d.pcName} live` : `Open ${d.pcName}`}
                    className={`relative block aspect-[16/9] rounded-t-lg overflow-hidden ${d.online && !d.disabled ? 'bg-[#E4E7EC]' : 'bg-light-surface-muted'}`}>
                    {src ? <SafeImg src={src} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover object-top" fallback={null} />
                      : <span className="absolute inset-0 flex items-center justify-center px-base text-center font-body text-body-md text-light-text-muted">{empty}</span>}
                    <LiveCard deviceId={d.id} />
                    <span className="absolute top-sm left-sm"><StatusPill group={d.group} /></span>
                    {d.online && !d.disabled && d.shotAt && <span className="absolute top-sm right-sm px-sm py-[1px] rounded bg-black/60 text-white font-label text-[11px] tabular-nums">{fmtTime(d.shotAt)}</span>}
                  </Link>
                  <div className="p-base flex flex-col gap-base flex-1">
                    <div className="flex items-start justify-between gap-sm">
                      <div className="min-w-0">
                        <p className="flex items-center gap-sm font-label text-label-lg text-light-text">
                          <span className="truncate">{d.pcName}</span>
                          {(d.notReporting || d.stopped) && <AlertTriangle className="w-[14px] h-[14px] text-status-offline-text shrink-0" aria-label="Needs attention" />}
                        </p>
                        <p className="font-body text-body-sm text-light-text-muted">{d.os.name}</p>
                      </div>
                      <CardMenu device={act(d)} canRequest={Boolean(d.employeeId && d.online && !d.disabled)} />
                    </div>
                    <div className="relative z-[1] pointer-events-none [&_button]:pointer-events-auto">{assignee(d, true)}</div>
                    <div className="mt-auto pt-md border-t border-light-border flex items-center justify-between gap-sm font-body text-body-sm">
                      <span className={s.cls === 'text-light-danger' ? s.cls : 'text-light-text-muted'}>{s.text === 'Now' ? 'Last seen now' : s.cls === 'text-light-danger' ? s.text : `Last seen ${s.text}`}</span>
                      {d.outdated
                        ? <Link href={`/devices/${d.id}?tab=info`} className="relative z-[1] font-label text-label-md text-status-idle-text hover:underline">Update agent</Link>
                        : <span className="text-light-text-muted">Agent {ver(d.agentVersion)}</span>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          </LiveCardsProvider>
        )}

        {!showRemoved && <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border">
          <span className="font-body text-body-sm text-light-text-muted">
            {list.length ? `Showing ${(page - 1) * PER_PAGE + 1}–${Math.min(page * PER_PAGE, list.length)} of ${list.length} · ${SORTS[sort]}` : 'Showing 0'}
          </span>
          {pages > 1 && (
            <nav aria-label="Pages" className="flex items-center gap-xs">
              <Link href={pageHref(page - 1)} aria-disabled={page === 1} aria-label="Previous page"
                className={`inline-flex items-center justify-center w-2xl h-2xl rounded-md border border-light-border ${page === 1 ? 'pointer-events-none opacity-40' : 'hover:bg-light-surface-muted'}`}><ChevronLeft className="w-base h-base" aria-hidden="true" /></Link>
              {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 2).map((n, i, arr) => (
                <span key={n} className="flex items-center gap-xs">
                  {i > 0 && n - arr[i - 1] > 1 && <span className="px-xs text-light-text-muted">…</span>}
                  <Link href={pageHref(n)} aria-current={n === page ? 'page' : undefined}
                    className={`inline-flex items-center justify-center min-w-2xl h-2xl px-sm rounded-md font-label text-label-md tabular-nums ${n === page ? 'bg-light-text text-light-surface' : 'border border-light-border text-light-text hover:bg-light-surface-muted'}`}>{n}</Link>
                </span>
              ))}
              <Link href={pageHref(page + 1)} aria-disabled={page === pages} aria-label="Next page"
                className={`inline-flex items-center justify-center w-2xl h-2xl rounded-md border border-light-border ${page === pages ? 'pointer-events-none opacity-40' : 'hover:bg-light-surface-muted'}`}><ChevronRight className="w-base h-base" aria-hidden="true" /></Link>
            </nav>
          )}
        </div>}
      </section>
    </main>
  );
}
