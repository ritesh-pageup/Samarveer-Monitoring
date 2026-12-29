import Link from 'next/link';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { REPORTS, parseFilters, reportData, reportFilterOptions, resolvePeriod, todayIst } from '@monitoring/core';
import { pool } from '@/lib/server';
import { reportParams } from '@/lib/reportParams';
import { dur, fmtTime, initials } from '@/lib/format';
import { aggregate, heatColumns, productivityOf, stats, UNEXPECTED } from '@/lib/reportAgg';
import { Avatar, Card } from '../_dashboard/ui';
import PrintButton from './print-button';
import { ChartCard, Delta, Donut, Glance, PairBars, SpanChart, StackedBars, dayShort, hm } from './charts';
import { ColumnsButton, FilterBar, PeriodControl } from './controls';
import { DETAIL_COLUMNS, DetailsTable, EmployeesRank, HEAT_COLUMNS, HeatTable, SESSION_COLUMNS, SessionsTable } from './tables';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reports · Samarveer Monitoring' };

// Reports (design: Reports · Working hours / Productivity / Daily activity). Data: reportData() + lib/reportAgg.js.
// URL: report, period (day | week | month | range), date, from, to, employee, department, status, g (group by).
// Excel / PDF still come from the report engine (/api/reports/export) with the same parameters.

const TZ = 'Asia/Kolkata';
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const btn = 'inline-flex items-center gap-sm px-base py-sm rounded-md bg-light-surface border border-light-border font-label text-label-md text-light-text hover:bg-light-surface-muted';
const dayLong = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' }).replace(',', '');
const dm = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short' });
const toMin = (iso) => { const d = new Date(new Date(iso).getTime() + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const vs = { day: 'vs day before', week: 'vs last week', month: 'vs last month', range: 'vs period before' };
const v = (s) => ({ first: s.avgFirst, last: s.avgLast, active: s.avgActive, idle: s.avgIdle, break: s.avgBreak, locked: s.avgLocked, sleep: s.avgSleep, working: s.avgWorking, productivity: s.productivity });

function periodLabel(p, mode, today) {
  if (mode === 'day') return p.from === today ? `Today, ${dm(p.from)}` : dayLong(p.from);
  if (mode === 'month') { const m = new Date(`${p.from}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }); return p.from <= today && today <= p.to ? `This month, ${m}` : m; }
  const r = `${dm(p.from)} – ${dm(p.to)} ${p.to.slice(0, 4)}`;
  return mode === 'week' && p.from <= today && today <= p.to ? `This week, ${r}` : r;
}

export default async function ReportsPage({ searchParams }) {
  const sp = await searchParams;
  const one = (k) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const params = { report: 'working-hours', period: 'week', ...reportParams(one) };
  if (typeof one('g') === 'string' && ['branch', 'none'].includes(one('g'))) params.g = one('g');
  if (!REPORTS[params.report]) params.report = 'working-hours';
  const today = todayIst();
  const opts = await reportFilterOptions(pool);
  let period; let filters; let error = null;
  try {
    period = resolvePeriod(params, today);
    filters = parseFilters(params);
  } catch (err) {
    error = err.message;
    period = resolvePeriod({ period: 'week' }, today);
    filters = parseFilters({});
  }
  const data = await reportData(pool, { period, filters });
  const agg = aggregate(data, { groupBy: params.g ?? 'department' });
  const mode = params.period === 'range' ? 'range' : params.period;
  const target = data.productivityTarget;
  const exportQs = new URLSearchParams(Object.entries(params).filter(([k, x]) => x && k !== 'g')).toString();
  const tabHref = (r) => `/reports?${new URLSearchParams(Object.entries({ ...params, report: r }).filter(([, x]) => x))}`;
  const label = (d) => (d === today ? 'so far' : null);
  const footRight = period.from <= today && today <= period.to ? `${dayLong(today)} is still in progress` : '';
  const futureOrEmpty = (d) => (d.future ? 'Not yet' : 'No work');

  // ---- groups for the tables (department / branch / none)
  const empStats = (e) => {
    const pds = Object.entries(e.days).filter(([, d]) => d.working > 0).map(([day, d]) => ({ ...d, day }));
    return { pds, s: stats(pds) };
  };
  const detailGroups = agg.groups.map((g) => ({
    key: g.key, name: g.name, people: g.people, worked: g.worked, v: v(g),
    employees: g.employees.map((e) => {
      const { pds, s } = empStats(e);
      return {
        id: e.id, name: e.name, employeeNo: e.employeeNo, daysCount: pds.length, v: v(s),
        days: pds.sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ day: d.day, label: dayLong(d.day), v: { first: d.firstMin, last: d.lastMin, active: d.active, idle: d.idle, break: d.break, locked: d.locked, sleep: d.sleep, working: d.working, productivity: d.working ? Math.round((d.active * 1000) / d.working) / 10 : null } })),
      };
    }),
  }));

  const tabs = Object.entries(REPORTS);
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-2xl py-xl flex flex-col gap-lg">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-base">
        <div>
          <h1 className="font-display text-[30px] leading-[38px] font-bold tracking-[-0.5px] text-light-text">Reports</h1>
          <p className="font-body text-body-md text-light-text-muted">Working hours, productivity and daily activity · IST</p>
        </div>
        <div className="flex flex-wrap items-center gap-sm no-print">
          <a className={btn} href={`/api/reports/export?format=xlsx&${exportQs}`}><FileSpreadsheet className="w-base h-base text-status-working-text" aria-hidden="true" />Export Excel</a>
          <a className={btn} href={`/api/reports/export?format=pdf&${exportQs}`}><FileText className="w-base h-base text-light-danger" aria-hidden="true" />Export PDF</a>
          <PrintButton className={btn} />
        </div>
      </div>

      <Card className="flex flex-col">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-sm px-lg pt-sm border-b border-light-border">
          <nav aria-label="Report" className="flex gap-xl overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map(([k, l]) => (
              <Link key={k} href={tabHref(k)} aria-current={params.report === k ? 'page' : undefined}
                className={`py-md border-b-2 font-label text-label-lg whitespace-nowrap ${params.report === k ? 'border-light-primary text-light-primary' : 'border-transparent text-light-text-muted hover:text-light-text'}`}>{l}</Link>
            ))}
          </nav>
          <div className="h-[56px] shrink-0 flex items-center"><PeriodControl params={params} period={period} today={today} label={periodLabel(period, mode, today)} /></div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md">
          <FilterBar params={params} employees={opts.employees} departments={opts.departments} />
          <ColumnsButton report={params.report}
            defs={params.report === 'productivity' ? HEAT_COLUMNS : params.report === 'daily-activity' ? SESSION_COLUMNS : DETAIL_COLUMNS} />
        </div>
      </Card>

      {error && <p role="alert" className="rounded-md bg-status-offline-bg px-base py-md font-body text-body-md text-status-offline-text">{error.charAt(0).toUpperCase() + error.slice(1)} · showing this week instead.</p>}
      {data.employees.length === 0 && (
        <Card className="p-3xl text-center font-body text-body-md text-light-text-muted">Nobody matches these filters in this period (only employees with a monitored PC are in reports).</Card>
      )}

      {data.employees.length > 0 && params.report === 'working-hours' && (() => {
        const c = agg.cur; const p = agg.prev;
        const cols = agg.perDay.map((d) => ({
          key: d.day, label: dayShort(d.day), sub: label(d.day), bold: d.today,
          total: d.n ? d.avgActive + d.avgIdle + d.avgBreak : 0,
          parts: d.n ? [[d.avgActive, 'bg-fill-working'], [d.avgIdle, 'bg-fill-idle'], [d.avgBreak, 'bg-fill-break']] : [],
          ghost: d.prev.n ? d.prev.avgWorking + d.prev.avgBreak : 0,
          empty: d.n ? null : futureOrEmpty(d),
          title: d.n ? `${dayLong(d.day)} · ${d.n} worked · active ${dur(d.avgActive)}, idle ${dur(d.avgIdle)}, break ${dur(d.avgBreak)}` : dayLong(d.day),
        }));
        const total = c.active + c.idle + c.break;
        const maxDept = Math.max(8 * 3600, ...agg.departments.map((g) => (g.avgActive ?? 0) + (g.avgIdle ?? 0) + (g.avgBreak ?? 0)));
        const perDay = (x) => `${dur(x.avgWorking)} / day`;
        return (
          <>
            <Glance items={[
              { label: 'Time at work', value: c.n ? dur(c.avgWorking) : '—', delta: c.n && p.n ? <Delta value={c.avgWorking - p.avgWorking} /> : null, note: p.n ? vs[mode] : 'per person, per day' },
              { label: 'Productivity', value: pct(c.productivity), delta: c.n && p.n ? <Delta value={c.productivity - p.productivity} unit="pts" /> : null, note: p.n ? vs[mode] : '' },
              { label: 'Idle', value: c.n ? dur(c.avgIdle) : '—', delta: c.n && p.n ? <Delta value={c.avgIdle - p.avgIdle} goodWhenUp={false} /> : null, note: p.n ? vs[mode] : '' },
              { label: 'Break', value: c.n ? dur(c.avgBreak) : '—', delta: c.n && p.n ? <Delta value={c.avgBreak - p.avgBreak} goodWhenUp={false} /> : null, note: p.n ? vs[mode] : '' },
              { label: mode === 'day' ? 'Worked today' : mode === 'week' ? 'Worked this week' : mode === 'month' ? 'Worked this month' : 'Worked', value: `${agg.worked} of ${agg.total}`,
                note: agg.total - agg.worked ? `${agg.total - agg.worked} ${agg.total - agg.worked === 1 ? 'person' : 'people'} had no time at work` : 'everyone worked' },
            ]} />
            <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
              <ChartCard title="Time at work per day" subtitle="Average per person who worked that day"
                legend={[['Active', 'bg-fill-working'], ['Idle', 'bg-fill-idle'], ['Break', 'bg-fill-break'], [vs[mode].replace('vs ', '').replace(/^./, (x) => x.toUpperCase()), 'border border-dashed border-light-text-muted bg-transparent']]}>
                <StackedBars cols={cols} />
              </ChartCard>
              <ChartCard title="Where work time went" subtitle="Share of time at work, all employees">
                <div className="flex justify-center"><Donut parts={[['Active', c.active, '#1FAF7A'], ['Idle', c.idle, '#F59E0B'], ['Break', c.break, '#6366F1']]} center={pct(c.productivity)} centerLabel="active" /></div>
                <dl className="flex flex-col gap-sm font-body text-body-md">
                  {[['Active', c.avgActive, c.active, 'bg-fill-working'], ['Idle', c.avgIdle, c.idle, 'bg-fill-idle'], ['Break', c.avgBreak, c.break, 'bg-fill-break']].map(([l, a, t, cls]) => (
                    <div key={l} className="grid grid-cols-[1fr_auto_56px] gap-sm items-center">
                      <dt className="flex items-center gap-sm text-light-text"><span className={`w-[8px] h-[8px] rounded-full ${cls}`} aria-hidden="true" />{l}</dt>
                      <dd className="text-light-text-muted tabular-nums">{a !== null ? `${dur(a)} / day` : '—'}</dd>
                      <dd className="font-label text-light-text tabular-nums text-right">{total ? `${((t * 100) / total).toFixed(1)}%` : '—'}</dd>
                    </div>
                  ))}
                  <p className="pt-sm border-t border-light-border font-body text-body-sm text-light-text-muted">Not counted as work</p>
                  {[['Locked', c.avgLocked, 'bg-[#475467]'], ['Asleep', c.avgSleep, 'bg-[#C4B5FD]']].map(([l, a, cls]) => (
                    <div key={l} className="grid grid-cols-[1fr_auto] gap-sm items-center">
                      <dt className="flex items-center gap-sm text-light-text"><span className={`w-[8px] h-[8px] rounded-full ${cls}`} aria-hidden="true" />{l}</dt>
                      <dd className="text-light-text-muted tabular-nums">{a !== null ? `${dur(a)} / day` : '—'}</dd>
                    </div>
                  ))}
                </dl>
              </ChartCard>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
              <ChartCard title="By department" subtitle="Average per person, per day · best productivity first, No department last">
                <div className="grid grid-cols-[minmax(120px,1fr)_minmax(140px,1.6fr)_72px_72px] gap-md font-body text-body-sm text-light-text-muted">
                  <span>Department</span><span className="flex justify-between" aria-hidden="true"><span>0h</span><span>{Math.round(maxDept / 7200)}h</span><span>{Math.round(maxDept / 3600)}h</span></span><span className="text-right">Time / day</span><span className="text-right">Productivity</span>
                </div>
                <ul className="flex flex-col gap-base">
                  {agg.departments.map((g) => (
                    <li key={g.key} className="grid grid-cols-[minmax(120px,1fr)_minmax(140px,1.6fr)_72px_72px] gap-md items-center">
                      <span><span className={`block font-label text-label-lg ${g.key === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{g.name}</span><span className="block font-body text-body-sm text-light-text-muted">{g.people} {g.people === 1 ? 'person' : 'people'}</span></span>
                      <span className="h-[12px] rounded-full bg-fill-track flex overflow-hidden" aria-hidden="true">
                        {g.n ? [[g.avgActive, 'bg-fill-working'], [g.avgIdle, 'bg-fill-idle'], [g.avgBreak, 'bg-fill-break']].map(([x, cls], i) => <span key={i} className={cls} style={{ width: `${(x * 100) / maxDept}%` }} />) : null}
                      </span>
                      <span className="text-right font-label text-label-md text-light-text tabular-nums">{g.n ? dur(g.avgWorking) : '—'}</span>
                      <span className={`text-right font-label text-label-md tabular-nums ${g.productivity !== null && g.productivity < 50 ? 'text-light-danger' : 'text-light-text'}`}>{pct(g.productivity)}</span>
                    </li>
                  ))}
                </ul>
                <p className="font-body text-body-sm text-light-text-muted">Open a department in the table below</p>
              </ChartCard>
              <ChartCard title="Employees" subtitle="Ranked by productivity">
                <EmployeesRank total={agg.ranked.length} viewAllHref="/people?sort=prod_high"
                  best={agg.ranked.slice(0, 10).map((x, i) => ({ id: x.id, rank: i + 1, name: x.name, department: x.department, productivity: x.productivity, perDay: perDay(x) }))}
                  lowest={[...agg.ranked].reverse().slice(0, 10).map((x, i) => ({ id: x.id, rank: agg.ranked.length - i, name: x.name, department: x.department, productivity: x.productivity, perDay: perDay(x) }))} />
              </ChartCard>
            </div>
            <Card className="flex flex-col">
              <div className="px-lg pt-lg pb-md">
                <h2 className="font-title text-[17px] font-semibold text-light-text">Details</h2>
                <p className="font-body text-body-sm text-light-text-muted">Averages per day · open a group to see its people, open a person to see each day</p>
              </div>
              <DetailsTable groups={detailGroups} total={{ v: v(c), people: agg.total }}
                footer={{ left: `${agg.groups.length} group${agg.groups.length === 1 ? '' : 's'} · ${agg.total} employees · times in hours:minutes, IST`, right: footRight }} />
            </Card>
          </>
        );
      })()}

      {data.employees.length > 0 && params.report === 'productivity' && (() => {
        const c = agg.cur; const p = agg.prev;
        const depts = agg.departments.filter((g) => g.n);
        const top = depts.slice().sort((a, b) => b.productivity - a.productivity)[0];
        const columns = heatColumns(data.periodDays).map((col) => ({
          ...col, label: col.days.length === 1 ? dayShort(col.key) : `${dm(col.days[0])}–${dm(col.days.at(-1))}`, bold: col.days.includes(today), future: col.days.every((d) => d > today),
        }));
        const heatGroups = agg.groups.map((g) => ({
          key: g.key, name: g.name, people: g.people,
          cells: columns.map((col) => ({ value: col.future ? null : productivityOf(g.employees, col.days), future: col.future })),
          period: g.productivity, delta: g.productivity !== null && g.prevProductivity !== null ? g.productivity - g.prevProductivity : null,
          employees: g.employees.map((e) => {
            const me = agg.people.find((x) => x.id === e.id);
            return { id: e.id, name: e.name, employeeNo: e.employeeNo, cells: columns.map((col) => ({ value: col.future ? null : productivityOf([e], col.days), future: col.future })), period: me.productivity, delta: me.delta };
          }).sort((a, b) => (b.period ?? -1) - (a.period ?? -1)),
        }));
        const rankRow = (x, i, rank) => (
          <li key={x.id} className="grid grid-cols-[24px_1fr_minmax(60px,120px)_56px_72px] items-center gap-sm py-sm">
            <span className="font-body text-body-sm text-light-text-muted tabular-nums text-right">{rank}</span>
            <Link href={`/people/${x.id}`} className="flex items-center gap-sm min-w-0 group"><Avatar name={x.name} initials={initials(x.name)} />
              <span className="min-w-0"><span className="block font-label text-label-md text-light-text truncate group-hover:text-light-primary">{x.name}</span><span className="block font-body text-body-sm text-light-text-muted truncate">{x.department}</span></span></Link>
            <span className="h-[6px] rounded-full bg-fill-track overflow-hidden"><span className={`block h-full rounded-full ${x.productivity < 50 ? 'bg-fill-idle' : 'bg-fill-working'}`} style={{ width: `${Math.min(100, x.productivity)}%` }} /></span>
            <span className="font-label text-label-md text-light-text tabular-nums text-right">{pct(x.productivity)}</span>
            <span className="text-right">{x.delta !== null ? <Delta value={x.delta} unit="pts" /> : <span className="font-body text-body-sm text-light-text-muted">new</span>}</span>
          </li>
        );
        return (
          <>
            <Glance items={[
              { label: 'Productivity', value: pct(c.productivity), delta: c.n && p.n ? <Delta value={c.productivity - p.productivity} unit="pts" /> : null, note: p.n ? vs[mode] : '' },
              { label: 'Best day', value: agg.bestDay ? pct(agg.bestDay.productivity) : '—', note: agg.bestDay ? dayLong(agg.bestDay.day) : '' },
              { label: 'Lowest day', value: agg.worstDay && agg.worstDay.day !== agg.bestDay?.day ? pct(agg.worstDay.productivity) : '—', note: agg.worstDay && agg.worstDay.day !== agg.bestDay?.day ? dayLong(agg.worstDay.day) : '' },
              { label: 'Active time', value: c.n ? dur(c.avgActive) : '—', delta: c.n && p.n ? <Delta value={c.avgActive - p.avgActive} /> : null, note: 'per person, per day' },
              { label: 'Most productive team', value: top ? top.name : '—', cls: top ? 'text-light-text truncate' : 'text-light-text-muted', note: top ? `${pct(top.productivity)} · ${top.people} ${top.people === 1 ? 'person' : 'people'}` : '' },
            ]} />
            <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
              <ChartCard title="Productivity per day" subtitle="All employees" legend={[['This period', 'bg-[#1D4ED8]'], [vs[mode].replace('vs ', '').replace(/^./, (x) => x.toUpperCase()), 'bg-[#D0D5DD]']]}>
                <PairBars cols={agg.perDay.map((d) => ({ key: d.day, label: dayShort(d.day), sub: label(d.day), bold: d.today, value: d.productivity, prev: d.prev.productivity, empty: d.n ? null : futureOrEmpty(d) }))} />
              </ChartCard>
              <ChartCard title="By department" subtitle={`Best first · change ${vs[mode]}`}>
                <ul className="flex flex-col gap-base">
                  {depts.sort((a, b) => b.productivity - a.productivity).map((g) => (
                    <li key={g.key} className="flex flex-col gap-xs">
                      <div className="flex items-center justify-between gap-sm">
                        <span className="font-label text-label-lg text-light-text">{g.name} <span className="font-body text-body-sm text-light-text-muted">{g.people} {g.people === 1 ? 'person' : 'people'}</span></span>
                        <span className="flex items-center gap-sm">{g.prevProductivity !== null && <Delta value={g.productivity - g.prevProductivity} unit="pts" label={`${g.productivity >= g.prevProductivity ? '▲' : '▼'} ${Math.abs(g.productivity - g.prevProductivity).toFixed(1)}`} />}<span className="font-label text-label-lg text-light-text tabular-nums">{pct(g.productivity)}</span></span>
                      </div>
                      <span className="h-[8px] rounded-full bg-fill-track overflow-hidden"><span className="block h-full rounded-full bg-[#1D4ED8]" style={{ width: `${g.productivity}%` }} /></span>
                    </li>
                  ))}
                  {depts.length === 0 && <li className="font-body text-body-md text-light-text-muted">No time at work in this period.</li>}
                </ul>
              </ChartCard>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
              <ChartCard title="Highest productivity" subtitle={`Top ${Math.min(5, agg.ranked.length)} of ${agg.ranked.length}`}>
                <ul className="divide-y divide-light-border/60">{agg.ranked.slice(0, 5).map((x, i) => rankRow(x, i, i + 1))}</ul>
              </ChartCard>
              <ChartCard title="Lowest productivity" subtitle={`Bottom ${Math.min(5, agg.ranked.length)} of ${agg.ranked.length}`}>
                <ul className="divide-y divide-light-border/60">{[...agg.ranked].reverse().slice(0, 5).map((x, i) => rankRow(x, i, agg.ranked.length - i))}</ul>
              </ChartCard>
            </div>
            <Card className="flex flex-col">
              <div className="flex flex-wrap items-start justify-between gap-sm px-lg pt-lg pb-md">
                <div>
                  <h2 className="font-title text-[17px] font-semibold text-light-text">Productivity by {columns[0]?.days.length > 1 ? 'week' : 'day'}</h2>
                  <p className="font-body text-body-sm text-light-text-muted">Grey = below 50%, blue = 50% and above · darker = further from 50%</p>
                </div>
                <span className="flex flex-wrap items-center gap-md font-body text-body-sm text-light-text-muted">
                  <span className="flex items-center gap-xs"><span className="w-[40px] h-[8px] rounded-full bg-gradient-to-r from-[rgba(100,110,130,0.2)] to-[rgba(100,110,130,0.6)]" />Below 50%</span>
                  <span className="flex items-center gap-xs"><span className="w-[40px] h-[8px] rounded-full bg-gradient-to-r from-[rgba(29,78,216,0.25)] to-[rgba(29,78,216,0.95)]" />50% and above</span>
                </span>
              </div>
              <HeatTable columns={columns} groups={heatGroups}
                total={{ cells: columns.map((col) => ({ value: col.future ? null : productivityOf(data.employees, col.days), future: col.future })), period: c.productivity, delta: c.n && p.n ? c.productivity - p.productivity : null }}
                footer={{ left: `${agg.groups.length} group${agg.groups.length === 1 ? '' : 's'} · ${agg.total} employees`, right: footRight }} />
            </Card>
          </>
        );
      })()}

      {data.employees.length > 0 && params.report === 'daily-activity' && (() => {
        const c = agg.cur; const p = agg.prev;
        const unexpected = agg.unexpected;
        const agentStopped = unexpected.filter((s) => s.endReason === 'service_stop').length;
        const firstDiff = c.avgFirst !== null && p.avgFirst !== null ? c.avgFirst - p.avgFirst : null;
        const lastDiff = c.avgLast !== null && p.avgLast !== null ? c.avgLast - p.avgLast : null;
        const shift = (m) => (m === null ? null : <Delta value={m} unit="min" goodWhenUp={false} label={`${Math.round(Math.abs(m))}m ${m < 0 ? 'earlier' : 'later'}`} />);
        const endedParts = [['Shut down', agg.ended.shutdown, '#1D4ED8'], ['Running now', agg.ended.running, '#1FAF7A'], ['Continues next day', agg.ended.continues, '#93B4F5'], ['Agent stopped', agg.ended.agent_stopped, '#EF4444'], ['Power loss / crash', agg.ended.power_loss, '#F9A8A8']];
        // sessions table: group -> employee -> day -> session
        const sv = (x) => ({ active: x.active, idle: x.idle, break: x.break, locked: x.locked, sleep: x.sleep, working: x.working });
        const avgV = (s) => ({ login: hm(s.avgFirst), logout: hm(s.avgLast), active: s.avgActive, idle: s.avgIdle, break: s.avgBreak, locked: s.avgLocked, sleep: s.avgSleep, working: s.avgWorking });
        const sessGroups = agg.groups.map((g) => ({
          key: g.key, name: g.name, people: g.people, sessions: g.sessions, pcs: g.pcs, unexpected: g.unexpected, v: avgV(g),
          employees: g.employees.map((e) => {
            const { s } = empStats(e);
            const byDay = new Map();
            for (const x of e.sessions) { if (!byDay.has(x.day)) byDay.set(x.day, []); byDay.get(x.day).push(x); }
            const days = [...new Set([...Object.keys(e.days).filter((d) => e.days[d].working > 0), ...byDay.keys()])].sort();
            return {
              id: e.id, name: e.name, employeeNo: e.employeeNo, sessions: e.sessions.length, pcs: [...new Set(e.sessions.map((x) => x.pcName))],
              unexpected: e.sessions.filter((x) => UNEXPECTED.has(x.endReason)).length, v: avgV(s),
              days: days.map((day) => {
                const d = e.days[day]; const ss = byDay.get(day) ?? [];
                return {
                  day, label: dayLong(day), pcs: [...new Set(ss.map((x) => x.pcName))], unexpected: ss.filter((x) => UNEXPECTED.has(x.endReason)).length,
                  v: d ? { login: hm(d.firstMin), logout: day === today && ss.some((x) => x.running) ? 'still in' : hm(d.lastMin), active: d.active, idle: d.idle, break: d.break, locked: d.locked, sleep: d.sleep, working: d.working } : { login: null, logout: null },
                  sessions: ss.map((x, i) => ({
                    id: x.id, label: `Session #${i + 1}`, pc: x.pcName,
                    ended: x.running ? 'running' : x.endReason === 'service_stop' ? 'agent_stopped' : x.endReason === 'unclean' ? 'power_loss' : x.continues ? 'continues' : 'shutdown',
                    v: { login: new Date(x.start) < new Date(`${day}T00:00:00+05:30`) ? `${dm(new Date(new Date(x.start).getTime() + 19800000).toISOString().slice(0, 10))} ${fmtTime(x.start)}` : fmtTime(x.start), logout: x.end ? fmtTime(x.end) : 'now', ...sv(x) },
                  })),
                };
              }),
            };
          }),
        }));
        const deptMax = Math.max(1, ...agg.departments.map((g) => (g.avgLast ?? 0) - (g.avgFirst ?? 0)));
        return (
          <>
            <Glance items={[
              { label: 'Avg first login', value: hm(c.avgFirst), cls: c.avgFirst === null ? 'text-light-text-muted' : undefined, delta: shift(firstDiff), note: firstDiff !== null ? vs[mode] : 'average' },
              { label: 'Avg last logout', value: hm(c.avgLast), cls: c.avgLast === null ? 'text-light-text-muted' : undefined, delta: lastDiff === null ? null : <span className="px-sm py-[1px] rounded bg-light-surface-muted text-light-text-muted font-label text-label-sm">{Math.round(Math.abs(lastDiff))}m {lastDiff < 0 ? 'earlier' : 'later'}</span>, note: lastDiff !== null ? vs[mode] : 'average' },
              { label: 'Sessions', value: String(agg.sessions.length), note: c.n ? `${(agg.sessions.length / c.n).toFixed(1)} per person, per day` : '' },
              { label: 'Breaks', value: c.n ? c.avgBreaks.toFixed(1) : '—', note: c.n ? `per person, per day · ${dur(c.avgBreak)} a day` : '' },
              { label: 'Ended unexpectedly', value: String(unexpected.length), cls: unexpected.length ? 'text-light-danger' : undefined, note: `Agent stopped ${agentStopped} · Power loss ${unexpected.length - agentStopped}` },
            ]} />
            <div className="grid grid-cols-1 xl:grid-cols-[1.75fr_1fr] gap-lg items-start">
              <ChartCard title="Workday span" subtitle="Average first login to last logout, all employees" legend={[['This period', 'bg-[#1D4ED8]'], [vs[mode].replace('vs ', '').replace(/^./, (x) => x.toUpperCase()), 'bg-[#D0D5DD]']]}>
                <SpanChart rows={agg.perDay.map((d) => ({ key: d.day, label: dayShort(d.day), bold: d.today, first: d.avgFirst, last: d.avgLast, ongoing: d.today, prevFirst: d.prev.avgFirst, prevLast: d.prev.avgLast, empty: d.future ? 'Not yet' : 'No work' }))} />
              </ChartCard>
              <ChartCard title="How sessions ended" subtitle={`${agg.sessions.length} session${agg.sessions.length === 1 ? '' : 's'} in this period`}>
                <div className="flex justify-center"><Donut parts={endedParts} center={String(unexpected.length)} centerLabel="unexpected" centerCls={unexpected.length ? 'fill-light-danger' : 'fill-light-text'} /></div>
                <dl className="flex flex-col gap-sm font-body text-body-md">
                  {endedParts.map(([l, n, col]) => (
                    <div key={l} className="flex items-center justify-between gap-sm"><dt className="flex items-center gap-sm text-light-text"><span className="w-[8px] h-[8px] rounded-full" style={{ background: col }} aria-hidden="true" />{l}</dt><dd className="font-label text-light-text tabular-nums">{n}</dd></div>
                  ))}
                </dl>
              </ChartCard>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
              <ChartCard title="By department" subtitle="Average per person, per day">
                <table className="w-full border-collapse">
                  <thead><tr className="font-body text-body-sm text-light-text-muted">{['Department', 'Starts', 'Ends', 'Day length', 'Agent errors'].map((h, i) => <th key={h} scope="col" className={`py-xs font-normal ${i === 0 || i === 3 ? 'text-left' : 'text-right'} ${i ? 'px-sm' : ''}`}>{h}</th>)}</tr></thead>
                  <tbody>
                    {agg.departments.map((g) => {
                      const len = g.avgFirst !== null && g.avgLast !== null ? g.avgLast - g.avgFirst : null;
                      return (
                        <tr key={g.key}>
                          <td className="py-sm"><span className={`block font-label text-label-lg ${g.key === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{g.name}</span><span className="block font-body text-body-sm text-light-text-muted">{g.sessions} session{g.sessions === 1 ? '' : 's'}</span></td>
                          <td className="px-sm py-sm text-right font-label text-label-md text-light-text tabular-nums">{hm(g.avgFirst)}</td>
                          <td className="px-sm py-sm text-right font-label text-label-md text-light-text tabular-nums">{hm(g.avgLast)}</td>
                          <td className="px-sm py-sm"><span className="flex items-center gap-sm"><span className="w-[80px] h-[8px] rounded-full bg-fill-track overflow-hidden"><span className="block h-full rounded-full bg-[#1D4ED8]" style={{ width: `${len ? (len * 100) / deptMax : 0}%` }} /></span><span className="font-label text-label-md text-light-text tabular-nums">{len !== null ? dur(len * 60) : '—'}</span></span></td>
                          <td className={`px-sm py-sm text-right font-label text-label-md tabular-nums ${g.unexpected ? 'text-light-danger' : 'text-light-text-muted font-normal'}`}>{g.unexpected || 'None'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ChartCard>
              <ChartCard title="Unexpected endings" subtitle={`Newest first · ${unexpected.length} in this period`}>
                {unexpected.length === 0 ? <p className="py-lg font-body text-body-md text-light-text-muted">None: every session ended normally.</p> : (
                  <ul className="divide-y divide-light-border/60">
                    {unexpected.slice(0, 6).map((s) => (
                      <li key={s.id} className="grid grid-cols-[88px_1fr_auto] items-center gap-md py-sm">
                        <span className="font-body text-body-sm text-light-text"><span className="block">{dayLong(new Date(new Date(s.end ?? s.start).getTime() + 19800000).toISOString().slice(0, 10))}</span><span className="block text-light-text-muted">{fmtTime(s.end ?? s.start)}</span></span>
                        <Link href={`/people/${s.employeeId}`} className="flex items-center gap-sm min-w-0 group"><Avatar name={s.name} initials={initials(s.name)} />
                          <span className="min-w-0"><span className="block font-label text-label-md text-light-text truncate group-hover:text-light-primary">{s.name}</span><span className="block font-body text-body-sm text-light-text-muted truncate">{s.department} · {s.pcName}</span></span></Link>
                        <span className="px-sm py-[1px] rounded bg-status-offline-bg text-status-offline-text font-label text-label-sm whitespace-nowrap">{s.endReason === 'service_stop' ? 'Agent stopped' : 'Power loss / crash'}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {unexpected.length > 6 && <p className="font-body text-body-sm text-light-text-muted">{unexpected.length - 6} more in this period (in the table below)</p>}
              </ChartCard>
            </div>
            <Card className="flex flex-col">
              <div className="px-lg pt-lg pb-md">
                <h2 className="font-title text-[17px] font-semibold text-light-text">Sessions</h2>
                <p className="font-body text-body-sm text-light-text-muted">Averages per day · group → employee → day → session</p>
              </div>
              <SessionsTable groups={sessGroups}
                total={{ sessions: agg.sessions.length, pcs: new Set(agg.sessions.map((s) => s.pcName)).size, unexpected: unexpected.length, v: avgV(c) }}
                footer={{ left: `${agg.groups.length} group${agg.groups.length === 1 ? '' : 's'} · ${agg.total} employees · times in hours:minutes, IST`, right: footRight }} />
            </Card>
          </>
        );
      })()}
      <p className="font-body text-body-sm text-light-text-muted">
        Time at work = active + idle; productivity = active ÷ time at work; break = locked or signed out between the first and last moment at work. {TZ === 'Asia/Kolkata' ? 'All times IST.' : ''}
      </p>
    </main>
  );
}
