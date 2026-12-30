'use client';
import { openPicker } from '@/lib/datePicker';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

const TABS = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']];
const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';

/** Period tabs (Today / Week / Month / Custom + dates) and the department filter. Every change updates the URL. */
export default function DashboardFilters({ tab, from, to, dept, today, departments, hasNoDepartment }) {
  const router = useRouter();
  const [range, setRange] = useState({ from, to });
  useEffect(() => { setRange({ from, to }); }, [from, to]);

  const go = (patch) => {
    const next = { period: tab, from: tab === 'custom' ? from : '', to: tab === 'custom' ? to : '', dept: dept ?? '', ...patch };
    if (next.period === 'today') delete next.period;
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    router.push(qs.size ? `/?${qs}` : '/');
  };
  const fullDate = (v) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v);
  const setFrom = (f) => { setRange((r) => ({ ...r, from: f })); if (fullDate(f)) go({ from: f, to: f > to ? f : to }); };
  const setTo = (t) => { setRange((r) => ({ ...r, to: t })); if (fullDate(t)) go({ from: t < from ? t : from, to: t }); };

  return (
    <div className="flex flex-wrap items-center gap-sm no-print">
      <div role="tablist" aria-label="Period" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            onClick={() => (k === 'custom' ? go({ period: 'custom', from, to }) : go({ period: k, from: '', to: '' }))}
            className={`px-base py-xs rounded-md font-label text-label-md ${tab === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
            {l}
          </button>
        ))}
      </div>
      {tab === 'custom' && (
        <span className="inline-flex items-center gap-sm">
          <input type="date" onClick={openPicker} aria-label="From" className={box} value={range.from} max={to < today ? to : today} onChange={(e) => setFrom(e.target.value)} />
          <span className="font-body text-body-sm text-light-text-muted">to</span>
          <input type="date" onClick={openPicker} aria-label="To" className={box} value={range.to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </span>
      )}
      <label className="relative inline-flex items-center">
        <span className="sr-only">Department</span>
        <select value={dept ?? ''} onChange={(e) => go({ dept: e.target.value })}
          className={`${box} appearance-none pr-2xl font-label text-label-md`}>
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          {hasNoDepartment && <option value="none">No department</option>}
        </select>
        <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      </label>
    </div>
  );
}
