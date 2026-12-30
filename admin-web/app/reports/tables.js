'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { Avatar } from '../_dashboard/ui';
import { useColumns } from './controls';

// Reports tables (client: search, group by, sort, expand). Rows come pre-computed from the server; values in
// seconds / minutes after midnight (IST) / percent.

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const segBox = 'inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]';
const segBtn = (on) => `px-md py-xs rounded-md font-label text-label-md ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`;
export const clock = (min) => (min === null || min === undefined ? '—' : `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60) % 60).padStart(2, '0')}`);
export const hmm = (sec) => { if (sec === null || sec === undefined) return '—'; const m = Math.round(sec / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const pct = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const initials = (n) => (n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
const groupInitials = (n) => (n || '?').replace(/[^A-Za-z ]/g, '').slice(0, 2).toUpperCase() || '—';

export const DETAIL_COLUMNS = [
  { key: 'people', label: 'People' }, { key: 'first', label: 'First login' }, { key: 'last', label: 'Last logout' },
  { key: 'active', label: 'Active' }, { key: 'idle', label: 'Idle' }, { key: 'break', label: 'Break' },
  { key: 'locked', label: 'Locked' }, { key: 'sleep', label: 'Sleep' }, { key: 'working', label: 'Working' }, { key: 'productivity', label: 'Productivity' },
];
export const HEAT_COLUMNS = [{ key: 'period', label: 'Period total' }, { key: 'change', label: 'Change' }];
export const SESSION_COLUMNS = [
  { key: 'pc', label: 'PC' }, { key: 'login', label: 'Login' }, { key: 'logout', label: 'Logout' }, { key: 'ended', label: 'Ended by' },
  { key: 'active', label: 'Active' }, { key: 'idle', label: 'Idle' }, { key: 'break', label: 'Break' }, { key: 'locked', label: 'Locked' },
  { key: 'sleep', label: 'Sleep' }, { key: 'working', label: 'Working' },
];

function useGroupBy() {
  const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams();
  return [sp.get('g') || 'department', (g) => {
    const next = new URLSearchParams(sp.toString());
    if (g === 'department') next.delete('g'); else next.set('g', g);
    router.push(`${pathname}?${next}`, { scroll: false });
  }];
}

function Select({ label, value, onChange, options }) {
  const current = options.find(([v]) => v === value)?.[1] ?? '';
  return (
    <label className="relative inline-flex items-center">
      <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}><span className="text-light-text-muted">{label}</span> <span className="font-semibold">{current}</span></span>
      <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 w-full opacity-0 cursor-pointer">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function Toolbar({ q, setQ, placeholder, groupBy, setGroupBy, children }) {
  return (
    <div className="flex flex-wrap items-center gap-sm px-lg pb-md no-print">
      <label className="relative flex items-center w-full sm:w-[280px]">
        <Search className="absolute left-md w-base h-base text-light-text-muted pointer-events-none" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={`${box} w-full pl-2xl`} />
      </label>
      <Select label="Group by" value={groupBy} onChange={setGroupBy} options={[['department', 'Department'], ['branch', 'Branch'], ['none', 'None']]} />
      {children}
    </div>
  );
}

const matches = (q, e) => !q || `${e.name} ${e.employeeNo ?? ''} ${(e.pcs ?? []).join(' ')}`.toLowerCase().includes(q.toLowerCase());

/** Employees ranked by productivity: Best first / Lowest first, top 10. */
export function EmployeesRank({ best, lowest, total, viewAllHref }) {
  const [mode, setMode] = useState('best');
  const list = mode === 'best' ? best : lowest;
  return (
    <div className="flex flex-col gap-sm">
      <div role="tablist" aria-label="Order" className={`${segBox} self-end -mt-2xl`}>
        {[['best', 'Best first'], ['lowest', 'Lowest first']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={segBtn(mode === k)}>{l}</button>)}
      </div>
      {list.length === 0 ? <p className="py-lg font-body text-body-md text-light-text-muted">Nobody worked in this period.</p> : (
        <ul className="divide-y divide-light-border/60">
          {list.map((p) => (
            <li key={p.id} className="grid grid-cols-[24px_1fr_minmax(60px,110px)_56px_80px] items-center gap-sm py-sm">
              <span className="font-body text-body-sm text-light-text-muted tabular-nums text-right">{p.rank}</span>
              <Link href={`/people/${p.id}`} className="flex items-center gap-sm min-w-0 group">
                <Avatar name={p.name} initials={initials(p.name)} />
                <span className="min-w-0"><span className="block font-label text-label-md text-light-text truncate group-hover:text-light-primary">{p.name}</span><span className="block font-body text-body-sm text-light-text-muted truncate">{p.department}</span></span>
              </Link>
              <span className="h-[6px] rounded-full bg-fill-track overflow-hidden"><span className={`block h-full rounded-full ${p.productivity < 50 ? 'bg-fill-idle' : 'bg-fill-working'}`} style={{ width: `${Math.min(100, p.productivity)}%` }} /></span>
              <span className="font-label text-label-md text-light-text tabular-nums text-right">{pct(p.productivity)}</span>
              <span className="font-body text-body-sm text-light-text-muted tabular-nums text-right whitespace-nowrap">{p.perDay}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-sm pt-sm border-t border-light-border">
        <span className="font-body text-body-sm text-light-text-muted">Top {list.length} of {total} who worked</span>
        <Link href={viewAllHref} className="font-label text-label-md text-light-primary hover:underline">View all →</Link>
      </div>
    </div>
  );
}

const SORTS = {
  prod_best: ['Productivity, best first', (a, b) => (b.v.productivity ?? -1) - (a.v.productivity ?? -1)],
  prod_low: ['Productivity, lowest first', (a, b) => (a.v.productivity ?? 101) - (b.v.productivity ?? 101)],
  working: ['Time at work, most first', (a, b) => (b.v.working ?? 0) - (a.v.working ?? 0)],
  name: ['Name A–Z', (a, b) => a.name.localeCompare(b.name)],
};

/**
 * Working hours details: group -> employee -> day. groups: [{ key, name, people, worked, v, employees: [{ id, name, employeeNo,
 * daysCount, v, days: [{ day, label, v }] }] }]; total: v. v = { first, last, active, idle, break, locked, sleep, working, productivity }.
 */
export function DetailsTable({ groups, total, footer }) {
  const cols = useColumns('working-hours', DETAIL_COLUMNS);
  const [groupBy, setGroupBy] = useGroupBy();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('prod_best');
  const [open, setOpen] = useState(() => new Set(groups.slice(0, 1).map((g) => `g:${g.key}`)));
  const toggle = (k) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const shown = useMemo(() => groups.map((g) => ({ ...g, employees: g.employees.filter((e) => matches(q, e)).sort(SORTS[sort][1]) }))
    .filter((g) => !q || g.employees.length).sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : SORTS[sort][1](a, b))), [groups, q, sort]);
  const allOpen = shown.every((g) => open.has(`g:${g.key}`));
  const show = (k) => cols.includes(k);
  const num = 'px-sm py-md text-right font-body text-body-md tabular-nums whitespace-nowrap';
  const cells = (v, people, strong) => (
    <>
      {show('people') && <td className={num}>{people ?? ''}</td>}
      {show('first') && <td className={num}>{clock(v.first)}</td>}
      {show('last') && <td className={num}>{clock(v.last)}</td>}
      {show('active') && <td className={num}>{hmm(v.active)}</td>}
      {show('idle') && <td className={num}>{hmm(v.idle)}</td>}
      {show('break') && <td className={num}>{hmm(v.break)}</td>}
      {show('locked') && <td className={num}>{hmm(v.locked)}</td>}
      {show('sleep') && <td className={num}>{hmm(v.sleep)}</td>}
      {show('working') && <td className={`${num} ${strong ? 'font-semibold text-light-text' : ''}`}>{hmm(v.working)}</td>}
      {show('productivity') && <td className={`${num} pr-lg font-semibold ${v.productivity !== null && v.productivity < 50 ? 'text-light-danger' : 'text-light-text'}`}>{pct(v.productivity)}</td>}
    </>
  );
  const th = 'px-sm py-sm text-right font-body text-body-sm text-light-text-muted font-normal whitespace-nowrap';
  return (
    <>
      <div className="flex justify-end px-lg -mt-[44px] pb-md no-print">
        <button type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(shown.flatMap((g) => [`g:${g.key}`, ...g.employees.map((e) => `e:${e.id}`)])))}
          className="font-label text-label-md text-light-primary hover:underline">{allOpen ? 'Collapse all' : 'Expand all'}</button>
      </div>
      <Toolbar q={q} setQ={setQ} placeholder="Search employee or emp. no" groupBy={groupBy} setGroupBy={setGroupBy}>
        <Select label="Sort" value={sort} onChange={setSort} options={Object.entries(SORTS).map(([k, [l]]) => [k, l])} />
      </Toolbar>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[980px]">
          <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
            <th scope="col" className="pl-lg pr-sm py-sm text-left font-body text-body-sm text-light-text-muted font-normal">{groupBy === 'none' ? 'Employee' : `${groupBy === 'branch' ? 'Branch' : 'Department'} / employee`}</th>
            {DETAIL_COLUMNS.filter((c) => show(c.key)).map((c) => <th key={c.key} scope="col" className={`${th} ${c.key === 'productivity' ? 'pr-lg' : ''}`}>{c.label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-light-border">
            {shown.length === 0 && <tr><td colSpan={11} className="px-lg py-xl text-center font-body text-body-md text-light-text-muted">Nobody matches.</td></tr>}
            {shown.map((g) => {
              const gOpen = open.has(`g:${g.key}`) || groupBy === 'none';
              return (
                <Fragment key={g.key}>
                  {groupBy !== 'none' && (
                    <tr className={`cursor-pointer ${gOpen ? 'bg-light-surface-muted/60' : 'hover:bg-light-surface-muted/40'}`} onClick={() => toggle(`g:${g.key}`)}>
                      <td className="pl-md pr-sm py-md">
                        <span className="flex items-center gap-sm">
                          {gOpen ? <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" /> : <ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" />}
                          <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-light-surface-muted border border-light-border font-label text-[11px] text-light-text-muted">{groupInitials(g.name)}</span>
                          <span><span className={`block font-label text-label-lg ${g.key === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{g.name}</span><span className="block font-body text-body-sm text-light-text-muted">{g.worked} of {g.people} worked</span></span>
                        </span>
                      </td>
                      {cells(g.v, g.people, true)}
                    </tr>
                  )}
                  {gOpen && g.employees.map((e) => {
                    const eOpen = open.has(`e:${e.id}`);
                    return (
                      <Fragment key={e.id}>
                        <tr className="cursor-pointer hover:bg-light-surface-muted/40" onClick={() => e.daysCount && toggle(`e:${e.id}`)}>
                          <td className={`${groupBy === 'none' ? 'pl-md' : 'pl-2xl'} pr-sm py-sm`}>
                            <span className="flex items-center gap-sm">
                              {e.daysCount ? (eOpen ? <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" /> : <ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" />) : <span className="w-base" />}
                              <Avatar name={e.name} initials={initials(e.name)} />
                              <span><Link href={`/people/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="block font-label text-label-md text-light-text hover:text-light-primary">{e.name}</Link>
                                <span className="block font-body text-body-sm text-light-text-muted">{e.daysCount ? `${e.daysCount} day${e.daysCount === 1 ? '' : 's'}` : 'No time at work'}</span></span>
                            </span>
                          </td>
                          {e.daysCount ? cells(e.v, null, false) : <td colSpan={cols.length} className="px-sm py-md text-right font-body text-body-sm text-light-text-muted">—</td>}
                        </tr>
                        {eOpen && e.days.map((d) => (
                          <tr key={d.day} className="bg-light-surface-muted/30">
                            <td className="pl-[88px] pr-sm py-sm font-body text-body-md text-light-text-muted">{d.label}</td>
                            {cells(d.v, null, false)}
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
            <tr className="bg-light-surface-muted/70 font-semibold">
              <td className="pl-lg pr-sm py-md font-label text-label-lg text-light-text">All employees</td>
              {cells(total.v, total.people, true)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border font-body text-body-sm text-light-text-muted">
        <span>{footer.left}</span><span>{footer.right}</span>
      </div>
    </>
  );
}

/** Productivity heatmap: group -> employee, one column per day (or week). cells: [{ key, value }]; period, delta. */
export function HeatTable({ columns, groups, total, footer }) {
  const cols = useColumns('productivity', HEAT_COLUMNS);
  const [groupBy, setGroupBy] = useGroupBy();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(() => new Set(groups.slice(0, 1).map((g) => g.key)));
  const toggle = (k) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const shown = groups.map((g) => ({ ...g, employees: g.employees.filter((e) => matches(q, e)) })).filter((g) => !q || g.employees.length);
  const cell = (v, future) => {
    if (future) return <span className="block h-[30px] rounded-sm bg-light-surface-muted/50" />;
    if (v === null || v === undefined) return <span className="block h-[30px] leading-[30px] text-center text-light-text-muted">—</span>;
    // grey below 50, blue from 50; darker = further from 50
    const strength = Math.min(1, Math.abs(v - 50) / 35);
    const bg = v < 50 ? `rgba(100,110,130,${0.18 + strength * 0.45})` : `rgba(29,78,216,${0.22 + strength * 0.73})`;
    return <span className={`block h-[30px] leading-[30px] rounded-sm text-center font-label text-label-sm tabular-nums ${v >= 50 && strength > 0.45 ? 'text-white' : 'text-light-text'}`} style={{ background: bg }}>{v.toFixed(1)}%</span>;
  };
  const delta = (d) => (d === null || d === undefined ? null : (
    <span className={`inline-flex items-center gap-[2px] font-label text-label-sm ${d >= 0 ? 'text-status-working-text' : 'text-status-offline-text'}`}>{d >= 0 ? '▲' : '▼'} {Math.abs(d).toFixed(1)} pts</span>
  ));
  const row = (cells, period, d, empty) => (
    <>
      {cells.map((c, i) => <td key={i} className="px-[3px] py-[4px] min-w-[64px]">{cell(c.value, c.future)}</td>)}
      {cols.includes('period') && <td className="px-md py-sm text-right font-label text-label-md text-light-text tabular-nums">{pct(period)}</td>}
      {cols.includes('change') && <td className="pl-sm pr-lg py-sm text-right whitespace-nowrap">{empty ? <span className="font-body text-body-sm text-light-text-muted">No time at work</span> : delta(d)}</td>}
    </>
  );
  return (
    <>
      <Toolbar q={q} setQ={setQ} placeholder="Search employee or emp. no" groupBy={groupBy} setGroupBy={setGroupBy} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[760px]">
          <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
            <th scope="col" className="pl-lg pr-sm py-sm text-left font-body text-body-sm text-light-text-muted font-normal">{groupBy === 'none' ? 'Employee' : `${groupBy === 'branch' ? 'Branch' : 'Department'} / employee`}</th>
            {columns.map((c) => <th key={c.key} scope="col" className={`px-[3px] py-sm text-center font-body text-body-sm font-normal whitespace-nowrap ${c.bold ? 'text-light-text font-semibold' : 'text-light-text-muted'}`}>{c.label}</th>)}
            {cols.includes('period') && <th scope="col" className="px-md py-sm text-right font-body text-body-sm text-light-text-muted font-normal">Period</th>}
            {cols.includes('change') && <th scope="col" className="pl-sm pr-lg py-sm text-right font-body text-body-sm text-light-text-muted font-normal whitespace-nowrap">vs before</th>}
          </tr></thead>
          <tbody className="divide-y divide-light-border">
            {shown.map((g) => {
              const gOpen = open.has(g.key) || groupBy === 'none';
              return (
                <Fragment key={g.key}>
                  {groupBy !== 'none' && (
                    <tr className={`cursor-pointer ${gOpen ? 'bg-light-surface-muted/60' : 'hover:bg-light-surface-muted/40'}`} onClick={() => toggle(g.key)}>
                      <td className="pl-md pr-sm py-sm">
                        <span className="flex items-center gap-sm">
                          {gOpen ? <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" /> : <ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" />}
                          <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-light-surface-muted border border-light-border font-label text-[11px] text-light-text-muted">{groupInitials(g.name)}</span>
                          <span><span className={`block font-label text-label-lg ${g.key === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{g.name}</span><span className="block font-body text-body-sm text-light-text-muted">{g.people} {g.people === 1 ? 'person' : 'people'}</span></span>
                        </span>
                      </td>
                      {row(g.cells, g.period, g.delta, false)}
                    </tr>
                  )}
                  {gOpen && g.employees.map((e) => (
                    <tr key={e.id}>
                      <td className={`${groupBy === 'none' ? 'pl-md' : 'pl-2xl'} pr-sm py-sm`}>
                        <Link href={`/people/${e.id}`} className="flex items-center gap-sm group">
                          <Avatar name={e.name} initials={initials(e.name)} /><span className="font-label text-label-md text-light-text group-hover:text-light-primary">{e.name}</span>
                        </Link>
                      </td>
                      {row(e.cells, e.period, e.delta, e.period === null)}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            <tr className="bg-light-surface-muted/70">
              <td className="pl-lg pr-sm py-md font-label text-label-lg text-light-text">All employees</td>
              {total.cells.map((c, i) => <td key={i} className="px-[3px] py-sm text-center font-label text-label-md text-light-text tabular-nums">{c.future ? '—' : pct(c.value)}</td>)}
              {cols.includes('period') && <td className="px-md py-sm text-right font-label text-label-md text-light-text tabular-nums">{pct(total.period)}</td>}
              {cols.includes('change') && <td className="pl-sm pr-lg py-sm text-right">{delta(total.delta)}</td>}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border font-body text-body-sm text-light-text-muted">
        <span>{footer.left}</span><span>{footer.right}</span>
      </div>
    </>
  );
}

const ENDED = {
  shutdown: ['Shut down', 'bg-light-surface-muted text-light-text'], running: ['Running', 'bg-status-working-bg text-status-working-text'],
  continues: ['Next day', 'bg-light-primary-soft text-light-on-primary-soft'], agent_stopped: ['Agent stopped', 'bg-status-offline-bg text-status-offline-text'],
  power_loss: ['Power loss / crash', 'bg-status-offline-bg text-status-offline-text'],
};
const endedSummary = (n) => (n ? <span className="text-light-danger font-semibold">{n} unexpected</span> : <span className="text-light-text-muted">All normal</span>);

/**
 * Daily activity sessions: group -> employee -> day -> session. Each level: { v: { pcs, login, logout, active, idle, break, locked,
 * sleep, working }, unexpected }; sessions: { id, label, pc, login, logout, ended, v }.
 */
export function SessionsTable({ groups, total, footer }) {
  const cols = useColumns('daily-activity', SESSION_COLUMNS);
  const [groupBy, setGroupBy] = useGroupBy();
  const [q, setQ] = useState('');
  const [endedBy, setEndedBy] = useState('all');
  const [open, setOpen] = useState(() => new Set(groups.slice(0, 1).map((g) => `g:${g.key}`)));
  const toggle = (k) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const keep = (e) => endedBy === 'all' || (endedBy === 'unexpected' ? e.unexpected > 0 : e.unexpected === 0);
  const shown = groups.map((g) => ({ ...g, employees: g.employees.filter((e) => matches(q, e) && keep(e)) })).filter((g) => (!q && endedBy === 'all') || g.employees.length);
  const allOpen = shown.every((g) => open.has(`g:${g.key}`));
  const show = (k) => cols.includes(k);
  const num = 'px-sm py-sm text-right font-body text-body-md tabular-nums whitespace-nowrap';
  const cells = (v, pcText, ended, strong) => (
    <>
      {show('pc') && <td className="px-sm py-sm font-body text-body-md text-light-text-muted whitespace-nowrap">{pcText}</td>}
      {show('login') && <td className={num}>{v.login ?? '—'}</td>}
      {show('logout') && <td className={num}>{v.logout ?? '—'}</td>}
      {show('ended') && <td className="px-sm py-sm font-body text-body-md whitespace-nowrap">{ended}</td>}
      {show('active') && <td className={num}>{hmm(v.active)}</td>}
      {show('idle') && <td className={num}>{hmm(v.idle)}</td>}
      {show('break') && <td className={num}>{hmm(v.break)}</td>}
      {show('locked') && <td className={num}>{hmm(v.locked)}</td>}
      {show('sleep') && <td className={num}>{hmm(v.sleep)}</td>}
      {show('working') && <td className={`${num} pr-lg ${strong ? 'font-semibold text-light-text' : ''}`}>{hmm(v.working)}</td>}
    </>
  );
  const chev = (o) => (o ? <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" /> : <ChevronRight className="w-base h-base text-light-text-muted" aria-hidden="true" />);
  const th = 'px-sm py-sm text-right font-body text-body-sm text-light-text-muted font-normal whitespace-nowrap';
  return (
    <>
      <div className="flex justify-end px-lg -mt-[44px] pb-md no-print">
        <button type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(shown.flatMap((g) => [`g:${g.key}`, ...g.employees.map((e) => `e:${e.id}`)])))}
          className="font-label text-label-md text-light-primary hover:underline">{allOpen ? 'Collapse all' : 'Expand all'}</button>
      </div>
      <Toolbar q={q} setQ={setQ} placeholder="Search employee, emp. no or PC" groupBy={groupBy} setGroupBy={setGroupBy}>
        <Select label="Ended by" value={endedBy} onChange={setEndedBy} options={[['all', 'All'], ['unexpected', 'Unexpected'], ['normal', 'Normal']]} />
      </Toolbar>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[1040px]">
          <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
            <th scope="col" className="pl-lg pr-sm py-sm text-left font-body text-body-sm text-light-text-muted font-normal">{groupBy === 'none' ? 'Employee' : `${groupBy === 'branch' ? 'Branch' : 'Department'} / employee`}</th>
            {SESSION_COLUMNS.filter((c) => show(c.key)).map((c) => <th key={c.key} scope="col" className={`${th} ${c.key === 'pc' || c.key === 'ended' ? 'text-left' : ''} ${c.key === 'working' ? 'pr-lg' : ''}`}>{c.label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-light-border">
            {shown.length === 0 && <tr><td colSpan={11} className="px-lg py-xl text-center font-body text-body-md text-light-text-muted">Nobody matches.</td></tr>}
            {shown.map((g) => {
              const gOpen = open.has(`g:${g.key}`) || groupBy === 'none';
              return (
                <Fragment key={g.key}>
                  {groupBy !== 'none' && (
                    <tr className={`cursor-pointer ${gOpen ? 'bg-light-surface-muted/60' : 'hover:bg-light-surface-muted/40'}`} onClick={() => toggle(`g:${g.key}`)}>
                      <td className="pl-md pr-sm py-md"><span className="flex items-center gap-sm">{chev(gOpen)}
                        <span className="inline-flex items-center justify-center w-[32px] h-[32px] rounded-md bg-light-surface-muted border border-light-border font-label text-[11px] text-light-text-muted">{groupInitials(g.name)}</span>
                        <span><span className={`block font-label text-label-lg ${g.key === 'none' ? 'text-status-idle-text' : 'text-light-text'}`}>{g.name}</span><span className="block font-body text-body-sm text-light-text-muted">{g.people} {g.people === 1 ? 'person' : 'people'} · {g.sessions} session{g.sessions === 1 ? '' : 's'}</span></span></span>
                      </td>
                      {cells(g.v, `${g.pcs} PC${g.pcs === 1 ? '' : 's'}`, endedSummary(g.unexpected), true)}
                    </tr>
                  )}
                  {gOpen && g.employees.map((e) => {
                    const eOpen = open.has(`e:${e.id}`);
                    return (
                      <Fragment key={e.id}>
                        <tr className="cursor-pointer hover:bg-light-surface-muted/40" onClick={() => e.days.length && toggle(`e:${e.id}`)}>
                          <td className={`${groupBy === 'none' ? 'pl-md' : 'pl-2xl'} pr-sm py-sm`}><span className="flex items-center gap-sm">{e.days.length ? chev(eOpen) : <span className="w-base" />}
                            <Avatar name={e.name} initials={initials(e.name)} />
                            <span><Link href={`/people/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="block font-label text-label-md text-light-text hover:text-light-primary">{e.name}</Link>
                              <span className="block font-body text-body-sm text-light-text-muted">{e.sessions ? `${e.sessions} session${e.sessions === 1 ? '' : 's'}` : 'No time at work'}</span></span></span>
                          </td>
                          {cells(e.v, e.pcs.join(', ') || '—', e.sessions ? endedSummary(e.unexpected) : '', false)}
                        </tr>
                        {eOpen && e.days.map((d) => {
                          const dOpen = open.has(`d:${e.id}:${d.day}`);
                          return (
                            <Fragment key={d.day}>
                              <tr className="cursor-pointer bg-light-surface-muted/30" onClick={() => toggle(`d:${e.id}:${d.day}`)}>
                                <td className="pl-[72px] pr-sm py-sm"><span className="flex items-center gap-sm font-body text-body-md text-light-text">{chev(dOpen)}{d.label}</span></td>
                                {cells(d.v, d.pcs.join(', '), d.unexpected ? <span className="text-light-danger">{d.unexpected} unexpected</span> : <span className="text-light-text-muted">All normal</span>, false)}
                              </tr>
                              {dOpen && d.sessions.map((s) => (
                                <tr key={s.id} className="bg-light-surface-muted/20">
                                  <td className="pl-[112px] pr-sm py-sm font-body text-body-md text-light-text-muted">{s.label}</td>
                                  {cells(s.v, s.pc, <span className={`inline-block px-sm py-[1px] rounded font-label text-label-sm ${ENDED[s.ended][1]}`}>{ENDED[s.ended][0]}</span>, false)}
                                </tr>
                              ))}
                            </Fragment>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
            <tr className="bg-light-surface-muted/70 font-semibold">
              <td className="pl-lg pr-sm py-md font-label text-label-lg text-light-text">All employees · {total.sessions} session{total.sessions === 1 ? '' : 's'}</td>
              {cells(total.v, `${total.pcs} PCs`, endedSummary(total.unexpected), true)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border font-body text-body-sm text-light-text-muted">
        <span>{footer.left}</span><span>{footer.right}</span>
      </div>
    </>
  );
}
