import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { istDayBounds, peopleList } from '@monitoring/core';
import { pool } from '@/lib/server';
import { dashboardParams } from '@/lib/dashboardParams';
import { dur, fmtTime, initials } from '@/lib/format';
import { timelineBars } from '@/lib/timelineBars';
import AutoRefresh from '../auto-refresh';
import { Avatar, Dot, FILL, StatusPill } from '../_dashboard/ui';
import { PeopleFilters, PeriodTabs, SortSelect } from './_parts/filters';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'People · Samarveer Monitoring' };

// People (design: People list). Everyone who has or had a monitored PC; filters, status tabs, sort and paging all
// live in the URL, so a refresh (every 30 s) keeps the view.

const TZ = 'Asia/Kolkata';
const PER_PAGE = 12;
const KEYS = ['period', 'from', 'to', 'q', 'dept', 'branch', 'prod', 'pc', 'status', 'sort', 'page'];
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const prodClass = (v) => (v === null ? 'text-light-text-muted' : v < 50 ? 'text-light-danger' : v < 60 ? 'text-status-idle-text' : 'text-light-text');
const istDayOf = (d) => new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10);
const dayMonth = (d) => new Date(d).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' });
const long = (sec) => (sec >= 86400 ? `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h` : dur(sec));
const ago = (d, now) => long(Math.max(0, (now - new Date(d).getTime()) / 1000));
const SORTS = { '': 'needs attention first', name: 'name A–Z', prod_low: 'lowest productivity first', prod_high: 'highest productivity first', work: 'most time at work first' };

function pcNote(pc, today) {
  if (!pc) return { text: 'Not assigned', cls: 'text-light-text-muted' };
  if (pc.kind === 'not_reporting') return { text: 'Not reporting', cls: 'text-light-danger' };
  if (pc.kind === 'stopped') return { text: 'Agent stopped', cls: 'text-light-danger' };
  if (pc.kind === 'update') return { text: 'Agent update needed', cls: 'text-status-idle-text' };
  if (pc.kind === 'offline') return { text: pc.lastSeen ? `Last seen ${istDayOf(pc.lastSeen) === today ? fmtTime(pc.lastSeen) : dayMonth(pc.lastSeen)}` : 'Offline', cls: 'text-light-text-muted' };
  return { text: 'Running', cls: 'text-light-text-muted' };
}

export default async function PeoplePage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]) || '';
  const params = Object.fromEntries(KEYS.map((k) => [k, one(k)]).filter(([, v]) => v));
  const { tab, period, today } = dashboardParams(one);
  const data = await peopleList(pool, { period });
  const now = new Date(data.now).getTime();
  const isToday = tab === 'today';

  // ---- filters (everything but the status tab), then the status tab
  const q = (params.q ?? '').toLowerCase();
  const prodOk = (p) => ({
    low: p.productivity !== null && p.productivity < 50,
    mid: p.productivity !== null && p.productivity >= 50 && p.productivity < 70,
    high: p.productivity !== null && p.productivity >= 70,
    none: p.productivity === null,
  }[params.prod] ?? true);
  const pcOk = (p) => (!params.pc ? true : params.pc === 'none' ? !p.pc : params.pc === 'offline' ? p.pc?.kind === 'offline' : p.pc?.kind === params.pc
    || (params.pc === 'not_reporting' && p.pc?.kind === 'stopped'));
  const base = data.people.filter((p) => (!q || `${p.name} ${p.employeeNo ?? ''}`.toLowerCase().includes(q))
    && (!params.dept || (params.dept === 'none' ? !p.designationId : p.designationId === params.dept))
    && (!params.branch || (params.branch === 'none' ? !p.branchId : p.branchId === params.branch))
    && prodOk(p) && pcOk(p));
  const counts = { all: base.length, working: 0, idle: 0, break: 0, offline: 0 };
  for (const p of base) counts[p.group] += 1;
  const status = ['working', 'idle', 'break', 'offline'].includes(params.status) ? params.status : '';
  const list = status ? base.filter((p) => p.group === status) : base;

  // ---- sort
  const rank = (p) => (p.group === 'offline' ? (p.notReporting ? 0 : 4) : { idle: 1, break: 2, working: 3 }[p.group]);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const sorters = {
    '': (a, b) => rank(a) - rank(b) || (a.group === 'idle' ? new Date(a.since) - new Date(b.since) : 0) || (a.productivity ?? 101) - (b.productivity ?? 101) || byName(a, b),
    name: byName,
    prod_low: (a, b) => (a.productivity ?? 101) - (b.productivity ?? 101) || byName(a, b),
    prod_high: (a, b) => (b.productivity ?? -1) - (a.productivity ?? -1) || byName(a, b),
    work: (a, b) => b.working - a.working || byName(a, b),
  };
  const sort = params.sort in sorters ? params.sort : '';
  list.sort(sorters[sort]);

  // ---- page
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.page, 10) || 1));
  const shown = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const [dayStart] = istDayBounds(today);
  const bars = timelineBars(data.people, { dayStartMs: dayStart.getTime(), nowMs: now });
  const pageHref = (n) => {
    const next = { ...params, page: n > 1 ? String(n) : '' };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    return qs.size ? `/people?${qs}` : '/people';
  };
  const statusHref = (s) => {
    const next = { ...params, status: s, page: '' };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    return qs.size ? `/people?${qs}` : '/people';
  };

  const th = 'px-md py-md font-body text-body-sm text-light-text-muted font-normal text-left whitespace-nowrap';
  const tabs = [['', 'All', counts.all], ['working', 'Working', counts.working], ['idle', 'Idle', counts.idle], ['break', 'On break', counts.break], ['offline', 'Offline', counts.offline]];

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <AutoRefresh seconds={30} />
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">People</h1>
          <div className="mt-xs flex flex-wrap items-center gap-md">
            <span className="font-body text-body-md text-light-text-muted">
              {`${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long' })}, ${new Date(now).toLocaleDateString('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' })}`}
            </span>
            <span className="inline-flex items-center gap-xs px-sm py-[2px] rounded-full bg-status-working-bg text-status-working-text font-label text-label-sm">
              <span className="w-[6px] h-[6px] rounded-full bg-fill-working animate-pulse" aria-hidden="true" />Live · updated {fmtTime(now)}
            </span>
            {!isToday && <span className="font-body text-body-sm text-light-text-muted">{period.label}</span>}
          </div>
        </div>
        <PeriodTabs params={params} tab={tab} from={period.from} to={period.to} today={today} />
      </div>

      <section className="bg-light-surface border border-light-border rounded-lg flex flex-col min-w-0" aria-label="People">
        <div className="px-lg pt-lg pb-md flex flex-col gap-base">
          <PeopleFilters params={params} departments={data.departments} hasNoDepartment={data.hasNoDepartment}
            branches={data.branches} hasNoBranch={data.hasNoBranch} />
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <nav aria-label="Status" className="inline-flex flex-wrap rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
              {tabs.map(([k, l, n]) => (
                <Link key={k || 'all'} href={statusHref(k)} aria-current={status === k ? 'page' : undefined}
                  className={`inline-flex items-center gap-xs px-md py-xs rounded-md font-label text-label-md ${status === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
                  {k && <Dot group={k} />}{l}<span className="text-light-text-muted font-normal tabular-nums">{n}</span>
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-md">
              <span className="font-body text-body-md text-light-text-muted tabular-nums" title="Everyone who has had a monitored PC, including people whose PC was moved to someone else">{`${list.length} ${list.length === 1 ? 'person' : 'people'} · ever monitored`}</span>
              <SortSelect params={params} />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse min-w-[1000px]">
            <thead className="bg-light-surface-muted/70 border-y border-light-border">
              <tr>
                <th scope="col" className={`${th} pl-lg`}>Employee</th>
                <th scope="col" className={th}>Status</th>
                {isToday ? (
                  <th scope="col" className={`${th} w-[20%]`}>
                    <span className="relative block h-base" aria-label="Today's timeline">
                      {bars.ticks.map((t) => <span key={t.label} className="absolute -translate-x-1/2 font-body text-[11px] text-light-text-muted tabular-nums" style={{ left: `${t.pct}%` }}>{t.label}</span>)}
                    </span>
                  </th>
                ) : <th scope="col" className={`${th} text-right`}>Days at work</th>}
                <th scope="col" className={`${th} text-right`}>At work</th>
                <th scope="col" className={`${th} text-right`}>Idle</th>
                <th scope="col" className={`${th} text-right`}>Productivity</th>
                <th scope="col" className={`${th} pl-lg`}>Device</th>
                <th scope="col" className="w-[40px]"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-border">
              {shown.length === 0 && (
                <tr><td colSpan={8} className="px-lg py-2xl text-center font-body text-body-md text-light-text-muted">
                  {data.people.length === 0 ? 'Nobody has a monitored PC yet: assign PCs in Devices.' : 'Nobody matches these filters.'}
                </td></tr>
              )}
              {shown.map((p) => {
                let note; let noteCls = 'text-light-text-muted';
                if (p.group === 'offline') {
                  const seen = p.lastSeen ?? p.since;
                  if (p.notReporting && seen && istDayOf(seen) === today) { note = `${ago(seen, now)} · not reporting`; noteCls = 'text-light-danger'; }
                  else if (p.inToday && seen) note = `since ${fmtTime(seen)}`;
                  else if (seen && istDayOf(seen) !== today) note = `since ${dayMonth(seen)}, ${fmtTime(seen)}`;
                  else note = 'not in today';
                } else note = p.since ? `for ${ago(p.since, now)}` : '';
                const pcN = pcNote(p.pc, today);
                const segs = bars.segments(p.id);
                const link = `/people/${p.id}`;
                const cell = 'py-md';
                return (
                  <tr key={p.id} className="relative hover:bg-light-surface-muted/60">
                    <td className={`${cell} pl-lg pr-md`}>
                      <Link href={link} className="flex items-center gap-md min-w-0 group after:absolute after:inset-0">
                        <Avatar name={p.name} initials={initials(p.name)} />
                        <span className="min-w-0 flex flex-col">
                          <span className="font-label text-label-lg text-light-text truncate group-hover:text-light-primary">{p.name}</span>
                          <span className="font-body text-body-sm truncate">
                            <span className="text-light-text-muted">{p.employeeNo ?? '—'}</span>
                            <span className="text-light-text-muted"> · </span>
                            <span className={p.department ? 'text-light-text-muted' : 'text-status-idle-text'}>{p.department ?? 'No department'}</span>
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className={`${cell} px-md whitespace-nowrap`}>
                      <StatusPill group={p.group} />
                      <div className={`mt-[2px] font-body text-body-sm ${noteCls}`}>{note}</div>
                    </td>
                    {isToday ? (
                      <td className={`${cell} px-md`}>
                        {p.inToday ? (
                          <div className="relative h-[14px] rounded-sm bg-fill-track overflow-hidden" role="img" aria-label={`Today: at work ${dur(p.working)}`}>
                            {segs.map((s, i) => <span key={i} title={s.title} className={`absolute inset-y-0 ${FILL[s.group]}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} />)}
                            {bars.nowPct !== null && <span className="absolute inset-y-0 w-[2px] bg-light-text/70" style={{ left: `${bars.nowPct}%` }} aria-hidden="true" />}
                          </div>
                        ) : <span className="font-body text-body-sm text-light-text-muted">Not in today</span>}
                      </td>
                    ) : <td className={`${cell} px-md text-right font-body text-body-md text-light-text tabular-nums`}>{p.days || '—'}</td>}
                    <td className={`${cell} px-md text-right font-label text-label-lg text-light-text tabular-nums whitespace-nowrap`}>{p.working ? dur(p.working) : <span className="text-light-text-muted font-normal">—</span>}</td>
                    <td className={`${cell} px-md text-right font-body text-body-md text-light-text tabular-nums whitespace-nowrap`}>{p.working ? dur(p.idle) : <span className="text-light-text-muted">—</span>}</td>
                    <td className={`${cell} px-md text-right font-label text-label-lg tabular-nums ${prodClass(p.productivity)}`}>{pct(p.productivity)}</td>
                    <td className={`${cell} pl-lg pr-md`}>
                      {p.pc ? (
                        <span className="flex flex-col">
                          <span className="font-label text-label-md text-light-text whitespace-nowrap">{p.pc.name}</span>
                          <span className={`font-body text-body-sm ${pcN.cls}`}>{pcN.text}</span>
                        </span>
                      ) : <span className="font-body text-body-md text-light-text-muted">Not assigned</span>}
                    </td>
                    <td className={`${cell} pr-lg`}><ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border">
          <span className="font-body text-body-sm text-light-text-muted">
            {list.length ? `Showing ${(page - 1) * PER_PAGE + 1}–${Math.min(page * PER_PAGE, list.length)} of ${list.length} · ${SORTS[sort]}` : 'Showing 0'}
          </span>
          {pages > 1 && (
            <nav aria-label="Pages" className="flex items-center gap-xs">
              <Link href={pageHref(page - 1)} aria-disabled={page === 1} aria-label="Previous page"
                className={`inline-flex items-center justify-center w-2xl h-2xl rounded-md border border-light-border ${page === 1 ? 'pointer-events-none opacity-40' : 'hover:bg-light-surface-muted'}`}>
                <ChevronLeft className="w-base h-base" aria-hidden="true" />
              </Link>
              {Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 2).map((n, i, arr) => (
                <span key={n} className="flex items-center gap-xs">
                  {i > 0 && n - arr[i - 1] > 1 && <span className="px-xs text-light-text-muted">…</span>}
                  <Link href={pageHref(n)} aria-current={n === page ? 'page' : undefined}
                    className={`inline-flex items-center justify-center min-w-2xl h-2xl px-sm rounded-md font-label text-label-md tabular-nums ${n === page ? 'bg-light-text text-light-surface' : 'border border-light-border text-light-text hover:bg-light-surface-muted'}`}>{n}</Link>
                </span>
              ))}
              <Link href={pageHref(page + 1)} aria-disabled={page === pages} aria-label="Next page"
                className={`inline-flex items-center justify-center w-2xl h-2xl rounded-md border border-light-border ${page === pages ? 'pointer-events-none opacity-40' : 'hover:bg-light-surface-muted'}`}>
                <ChevronRight className="w-base h-base" aria-hidden="true" />
              </Link>
            </nav>
          )}
        </div>
      </section>
    </main>
  );
}
