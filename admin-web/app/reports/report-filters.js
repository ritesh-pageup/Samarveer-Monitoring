'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Calendar } from 'lucide-react';
import SearchSelect from '@/components/SearchSelect';

// Report type cards + filter bar (design: UI-example ReportsView.tsx). Every change updates the URL; the server
// builds the report from it (same parameters as the Excel/PDF export).
const sel = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const TYPES = {
  'working-hours': 'Time at work per employee per day',
  productivity: 'Active share of working time',
  'daily-activity': 'First / last activity and breaks',
};

export default function ReportFilters({ params, reports, employees, departments, today, defaults }) {
  const router = useRouter();
  const from = params.from ?? defaults.from;
  const to = params.to ?? defaults.to;
  // Custom range boxes: what is typed, kept in sync with the URL after each navigation.
  const [range, setRange] = useState({ from, to });
  useEffect(() => { setRange({ from, to }); }, [from, to]);
  // While a year is being typed the box reports 0002-, 0020-, ...: only a complete, plausible date navigates.
  const fullDate = (v) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v);
  const setFrom = (f) => {
    setRange((r) => ({ ...r, from: f }));
    if (fullDate(f)) go({ from: f, to: f > to ? f : to });
  };
  const setTo = (t) => {
    setRange((r) => ({ ...r, to: t }));
    if (fullDate(t)) go({ from: t < from ? t : from, to: t });
  };
  const go = (patch) => {
    const next = { ...params, ...patch };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    router.push(`/reports?${qs}`);
  };
  return (
    <>
      <section aria-label="Report type" className="grid grid-cols-1 md:grid-cols-3 gap-base items-stretch no-print">
        {Object.entries(reports).map(([key, title]) => {
          const on = params.report === key;
          return (
            <button key={key} type="button" onClick={() => go({ report: key })} aria-pressed={on}
              className={`text-left p-base rounded-md flex flex-col gap-xs h-full transition-colors duration-150 ${on ? 'border-2 border-light-primary bg-light-primary-soft' : 'border border-light-border bg-light-surface hover:bg-light-surface-muted'}`}>
              <span className={`font-title text-title-md ${on ? 'text-light-on-primary-soft' : 'text-light-text'}`}>{title}</span>
              <span className={`font-body text-body-sm ${on ? 'text-light-on-primary-soft' : 'text-light-text-muted'}`}>{TYPES[key] ?? ''}</span>
            </button>
          );
        })}
      </section>

      <section aria-label="Report filters" className="bg-light-surface border border-light-border rounded-md p-md flex flex-wrap items-center gap-sm no-print">
        <div className="inline-flex rounded-md bg-light-surface-muted border border-light-border p-0.5">
          {[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['range', 'Custom']].map(([k, l]) => (
            // Custom starts from the period on screen (e.g. this week), so the URL always has both dates.
            <button key={k} type="button" onClick={() => go(k === 'range' ? { period: k, from: defaults.from > today ? today : defaults.from, to: defaults.to > today ? today : defaults.to } : { period: k, from: '', to: '' })}
              className={`px-md py-xs rounded font-label text-label-sm ${params.period === k ? 'bg-light-surface text-light-primary shadow-sm' : 'text-light-text-muted hover:text-light-text'}`}>{l}</button>
          ))}
        </div>
        {params.period === 'range' ? (
          <span className="inline-flex items-center gap-sm">
            <Calendar className="w-base h-base text-light-text-muted" aria-hidden="true" />
            {/* Both dates always go into the URL together (a From after To moves To along, and vice versa). */}
            <input type="date" aria-label="From" className={sel} value={range.from} max={to < today ? to : today} onChange={(e) => setFrom(e.target.value)} />
            <span className="font-body text-body-sm text-light-text-muted">to</span>
            <input type="date" aria-label="To" className={sel} value={range.to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
          </span>
        ) : (
          <span className="inline-flex items-center gap-sm">
            <Calendar className="w-base h-base text-light-text-muted" aria-hidden="true" />
            <input type="date" aria-label="Date" className={sel} defaultValue={params.date ?? today} max={today} onChange={(e) => e.target.value && go({ date: e.target.value })} />
          </span>
        )}
        <SearchSelect ariaLabel="Filter by employee" allLabel="Employee: All" placeholder="Search name or employee no." emptyText="No employee matches"
          value={params.employee ?? ''} onChange={(v) => go({ employee: v })} className="w-[300px] max-w-full"
          options={employees.map((e) => ({ value: e.id, label: `${e.name}${e.is_active ? '' : ' · inactive'}`, hint: e.employee_no || undefined }))} />
        <select aria-label="Filter by department" value={params.department ?? ''} onChange={(e) => go({ department: e.target.value })} className={sel}>
          <option value="">Department: All</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          <option value="none">No designation</option>
        </select>
        <select aria-label="Filter by employee status" value={params.status} onChange={(e) => go({ status: e.target.value })} className={sel}>
          <option value="active">Status: Active</option><option value="inactive">Status: Inactive</option><option value="all">Status: All</option>
        </select>
        <button type="button" onClick={() => router.push(`/reports?report=${params.report}`)} className="px-md py-sm rounded font-label text-label-md text-light-primary hover:bg-light-primary-soft">Reset</button>
      </section>
    </>
  );
}
