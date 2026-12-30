'use client';
import { openPicker } from '@/lib/datePicker';
import { usePathname } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Columns3 } from 'lucide-react';
import SearchSelect from '@/components/SearchSelect';

// Reports: period (Day / Week / Month / Custom + ‹ ›), filters (employee, department, status), Columns chooser.
// Same URL parameters as before (report, period, date, from, to, employee, department, status, g), so exports and
// links from the dashboard keep working.

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const segBox = 'inline-flex items-center h-[38px] rounded-lg bg-light-surface-muted border border-light-border p-[3px]';
const segBtn = (on) => `px-md py-xs rounded-md font-label text-label-md ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`;
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (d, n) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };

function usePush(params) {
  const router = useRouter();
  const pathname = usePathname();
  return (patch) => {
    const qs = new URLSearchParams(Object.entries({ ...params, ...patch }).filter(([, v]) => v));
    router.push(qs.size ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
}

export function PeriodControl({ params, period, today, label }) {
  const push = usePush(params);
  const mode = params.period ?? 'week';
  const anchor = params.date ?? today;
  const [range, setRange] = useState({ from: period.from, to: period.to });
  useEffect(() => { setRange({ from: period.from, to: period.to }); }, [period.from, period.to]);
  const full = (v) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v);
  const step = (n) => {
    if (mode === 'range') {
      const len = Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) + 1;
      let t = addDays(period.to, n * len); if (t > today) t = today;
      push({ from: addDays(period.from, n * len), to: t });
    } else if (mode === 'month') push({ date: addMonths(anchor, n) });
    else { const d = addDays(anchor, mode === 'week' ? 7 * n : n); push({ date: d > today ? today : d }); }
  };
  const btn = 'inline-flex items-center justify-center w-[36px] h-[36px] text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40 disabled:pointer-events-none';
  return (
    <div className="flex flex-wrap items-center gap-sm no-print">
      <div role="tablist" aria-label="Period" className={segBox}>
        {[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['range', 'Custom']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k} className={segBtn(mode === k)}
            onClick={() => push(k === 'range' ? { period: k, from: period.from, to: period.to > today ? today : period.to, date: '' } : { period: k, from: '', to: '', date: anchor === today ? '' : anchor })}>{l}</button>
        ))}
      </div>
      {mode === 'range' ? (
        <span className="inline-flex items-center gap-sm">
          <input type="date" onClick={openPicker} aria-label="From" className={`${box} h-[38px] py-0`} value={range.from} max={period.to < today ? period.to : today}
            onChange={(e) => { const f = e.target.value; setRange((r) => ({ ...r, from: f })); if (full(f)) push({ from: f, to: f > period.to ? f : period.to }); }} />
          <span className="font-body text-body-sm text-light-text-muted">to</span>
          <input type="date" onClick={openPicker} aria-label="To" className={`${box} h-[38px] py-0`} value={range.to} min={period.from} max={today}
            onChange={(e) => { const t = e.target.value; setRange((r) => ({ ...r, to: t })); if (full(t)) push({ from: t < period.from ? t : period.from, to: t }); }} />
        </span>
      ) : (
        <div className="inline-flex items-stretch rounded-md border border-light-border bg-light-surface overflow-hidden">
          <button type="button" aria-label="Previous" onClick={() => step(-1)} className={btn}><ChevronLeft className="w-base h-base" aria-hidden="true" /></button>
          <label className="relative flex items-center gap-sm px-md border-x border-light-border font-label text-label-md text-light-text cursor-pointer whitespace-nowrap">
            <CalendarDays className="w-base h-base text-light-text-muted" aria-hidden="true" />{label}<ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" />
            <input type="date" onClick={openPicker} aria-label="Pick a day in the period" value={anchor} max={today} onChange={(e) => full(e.target.value) && push({ date: e.target.value })}
              className="absolute inset-0 opacity-0 cursor-pointer" />
          </label>
          <button type="button" aria-label="Next" disabled={period.to >= today} onClick={() => step(1)} className={btn}><ChevronRight className="w-base h-base" aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options }) {
  const current = options.find(([v]) => v === value)?.[1] ?? 'All';
  return (
    <label className="relative inline-flex items-center">
      <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}><span className="text-light-text-muted">{label}</span> <span className="font-semibold">{current}</span></span>
      <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 w-full opacity-0 cursor-pointer">
        {options.map(([v, l]) => <option key={v || 'all'} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function FilterBar({ params, employees, departments }) {
  const push = usePush(params);
  const filtered = params.employee || params.department || (params.status && params.status !== 'active');
  return (
    <div className="flex flex-wrap items-center gap-sm no-print">
      <SearchSelect ariaLabel="Employee" allLabel="Employee: All" prefix="Employee: " placeholder="Search name or employee no." emptyText="No employee matches"
        value={params.employee ?? ''} onChange={(v) => push({ employee: v })} className="w-[240px] max-w-full"
        options={employees.map((e) => ({ value: e.id, label: `${e.name}${e.is_active ? '' : ' · inactive'}`, hint: e.employee_no || undefined }))} />
      <Select label="Department" value={params.department ?? ''} onChange={(v) => push({ department: v })}
        options={[['', 'All'], ...departments.map((d) => [d.id, d.name]), ['none', 'No department']]} />
      <Select label="Status" value={params.status ?? 'active'} onChange={(v) => push({ status: v === 'active' ? '' : v })}
        options={[['active', 'Active'], ['inactive', 'Inactive'], ['all', 'All']]} />
      {filtered && <button type="button" onClick={() => push({ employee: '', department: '', status: '' })} className="px-sm font-label text-label-md text-light-primary hover:underline">Reset</button>}
    </div>
  );
}

// ---- Columns chooser (shared with the report's table through localStorage + a window event)
const EVT = 'reports:columns';
const read = (report, defs) => {
  try { const v = JSON.parse(localStorage.getItem(`reports.cols.${report}`) ?? 'null'); if (Array.isArray(v)) return defs.map((d) => d.key).filter((k) => !v.includes(k)); } catch { /* default */ }
  return defs.map((d) => d.key);
};
export function useColumns(report, defs) {
  const [cols, setCols] = useState(defs.map((d) => d.key));
  useEffect(() => {
    setCols(read(report, defs));
    const on = (e) => { if (e.detail === report) setCols(read(report, defs)); };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, [report]); // eslint-disable-line react-hooks/exhaustive-deps
  return cols;
}

export function ColumnsButton({ report, defs }) {
  const cols = useColumns(report, defs);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  const toggle = (k) => {
    const hidden = defs.map((d) => d.key).filter((x) => (x === k ? cols.includes(x) : !cols.includes(x)));
    try { localStorage.setItem(`reports.cols.${report}`, JSON.stringify(hidden)); } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent(EVT, { detail: report }));
  };
  return (
    <div ref={ref} className="relative no-print">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu"
        title={`${cols.length} of ${defs.length} optional columns shown; the Employee column is always shown`}
        className="inline-flex items-center gap-sm px-md py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">
        <Columns3 className="w-base h-base text-light-text-muted" aria-hidden="true" />Columns<span className="font-body text-body-sm text-light-text-muted tabular-nums">{cols.length} of {defs.length} optional</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-xs w-56 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
          {defs.map((d) => (
            <button key={d.key} type="button" role="menuitemcheckbox" aria-checked={cols.includes(d.key)} onClick={() => toggle(d.key)}
              className="w-full flex items-center gap-sm px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted text-left">
              <span className={`inline-flex items-center justify-center w-[16px] h-[16px] rounded border ${cols.includes(d.key) ? 'bg-light-primary border-light-primary text-white' : 'border-light-border'}`}>
                {cols.includes(d.key) && <Check className="w-[12px] h-[12px]" aria-hidden="true" />}
              </span>{d.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
