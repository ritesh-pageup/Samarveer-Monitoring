'use client';
import { openPicker } from '@/lib/datePicker';
import { usePathname } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, RotateCcw, Search } from 'lucide-react';

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';

/** Push a new URL from the current parameters plus a patch ('' removes a key; any change but `page` resets paging). */
function usePush(params) {
  const router = useRouter();
  const pathname = usePathname();
  return (patch) => {
    const next = { ...params, ...patch };
    if (!('page' in patch)) delete next.page;
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    router.push(qs.size ? `${pathname}?${qs}` : pathname);
  };
}

/** Today / Week / Month / Custom (+ dates), top right of a page. */
export function PeriodTabs({ params, tab, from, to, today }) {
  const push = usePush(params);
  const [range, setRange] = useState({ from, to });
  useEffect(() => { setRange({ from, to }); }, [from, to]);
  const fullDate = (v) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v);
  return (
    <div className="flex flex-wrap items-center gap-sm no-print">
      {tab === 'custom' && (
        <span className="inline-flex items-center gap-sm">
          <input type="date" onClick={openPicker} aria-label="From" className={box} value={range.from} max={to < today ? to : today}
            onChange={(e) => { const f = e.target.value; setRange((r) => ({ ...r, from: f })); if (fullDate(f)) push({ period: 'custom', from: f, to: f > to ? f : to }); }} />
          <span className="font-body text-body-sm text-light-text-muted">to</span>
          <input type="date" onClick={openPicker} aria-label="To" className={box} value={range.to} min={from} max={today}
            onChange={(e) => { const t = e.target.value; setRange((r) => ({ ...r, to: t })); if (fullDate(t)) push({ period: 'custom', from: t < from ? t : from, to: t }); }} />
        </span>
      )}
      <div role="tablist" aria-label="Period" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
        {[['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            onClick={() => push(k === 'custom' ? { period: 'custom', from, to } : { period: k === 'today' ? '' : k, from: '', to: '' })}
            className={`px-base py-xs rounded-md font-label text-label-md ${tab === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  const current = options.find(([v]) => v === value)?.[1] ?? 'All';
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      {/* The visible text mirrors the design ("Department  All"); the real <select> sits on top, transparent. */}
      <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}>
        <span className="text-light-text-muted">{label}</span> <span className="font-semibold">{current}</span>
      </span>
      <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className="absolute inset-0 w-full opacity-0 cursor-pointer">
        {options.map(([v, l]) => <option key={v || 'all'} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** Search, Department, Branch, Productivity, PC, Reset. */
export function PeopleFilters({ params, departments, hasNoDepartment, branches, hasNoBranch }) {
  const push = usePush(params);
  const [q, setQ] = useState(params.q ?? '');
  const timer = useRef(null);
  useEffect(() => { setQ(params.q ?? ''); }, [params.q]);
  const onSearch = (v) => {
    setQ(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => push({ q: v.trim() }), 300);
  };
  const filtered = ['q', 'dept', 'branch', 'prod', 'pc'].some((k) => params[k]);
  return (
    <div className="flex flex-wrap items-center gap-sm">
      <label className="relative flex items-center w-full sm:w-[260px]">
        <Search className="absolute left-md w-base h-base text-light-text-muted pointer-events-none" aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Search name or employee ID"
          aria-label="Search name or employee ID" className={`${box} w-full pl-2xl`} />
      </label>
      <Select label="Department" value={params.dept ?? ''} onChange={(v) => push({ dept: v })}
        options={[['', 'All'], ...departments.map((d) => [d.id, d.name]), ...(hasNoDepartment ? [['none', 'No department']] : [])]} />
      <Select label="Branch" value={params.branch ?? ''} onChange={(v) => push({ branch: v })}
        options={[['', 'All'], ...branches.map((b) => [b.id, b.name]), ...(hasNoBranch ? [['none', 'No branch']] : [])]} />
      <Select label="Productivity" value={params.prod ?? ''} onChange={(v) => push({ prod: v })}
        options={[['', 'All'], ['low', 'Below 50%'], ['mid', '50–70%'], ['high', '70% and above'], ['none', 'No data']]} />
      <Select label="PC" value={params.pc ?? ''} onChange={(v) => push({ pc: v })}
        options={[['', 'All'], ['running', 'Running'], ['not_reporting', 'Not reporting'], ['update', 'Agent update needed'], ['offline', 'Offline'], ['none', 'Not assigned']]} />
      {filtered && (
        <button type="button" onClick={() => { setQ(''); push({ q: '', dept: '', branch: '', prod: '', pc: '' }); }}
          className="inline-flex items-center gap-xs px-md py-sm rounded-md font-label text-label-md text-light-text-muted hover:text-light-text hover:bg-light-surface-muted">
          <RotateCcw className="w-base h-base" aria-hidden="true" />Reset
        </button>
      )}
    </div>
  );
}

export function SortSelect({ params }) {
  const push = usePush(params);
  return (
    <Select label="Sort" value={params.sort ?? ''} onChange={(v) => push({ sort: v })}
      options={[['', 'Needs attention first'], ['name', 'Name A–Z'], ['prod_low', 'Productivity: lowest first'], ['prod_high', 'Productivity: highest first'], ['work', 'Time at work: most first']]} />
  );
}
