'use client';
import { openPicker } from '@/lib/datePicker';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useRef, useState, useTransition } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { acknowledgeAlertAction, requestScreenshotAction } from '@/app/actions';
import { toast } from '@/components/Toaster';

const addDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** ‹ Today, Mon 14 Dec 2026 ▾ › : moves ?day= (never past today). */
export function DayPicker({ day, today, label }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const go = (d) => {
    const next = new URLSearchParams(sp.toString());
    if (d === today) next.delete('day'); else next.set('day', d);
    router.push(next.size ? `${pathname}?${next}` : pathname);
  };
  const btn = 'inline-flex items-center justify-center w-[40px] h-[40px] text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40 disabled:pointer-events-none';
  return (
    <div className="inline-flex items-stretch rounded-md border border-light-border bg-light-surface overflow-hidden no-print">
      <button type="button" aria-label="Previous day" onClick={() => go(addDay(day, -1))} className={btn}><ChevronLeft className="w-base h-base" aria-hidden="true" /></button>
      <label className="relative flex items-center gap-sm px-md border-x border-light-border font-label text-label-lg text-light-text cursor-pointer whitespace-nowrap">
        <CalendarDays className="w-base h-base text-light-text-muted" aria-hidden="true" />{label}
        <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" />
        <input type="date" onClick={openPicker} aria-label="Day" value={day} max={today} onChange={(e) => /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && go(e.target.value)}
          className="absolute inset-0 opacity-0 cursor-pointer" />
      </label>
      <button type="button" aria-label="Next day" disabled={day >= today} onClick={() => go(addDay(day, 1))} className={btn}><ChevronRight className="w-base h-base" aria-hidden="true" /></button>
    </div>
  );
}

const COLOR = { active: 'bg-fill-working', idle: 'bg-fill-idle', locked: 'bg-[#475467]', logged_out: 'bg-[#D0D5DD]', sleep: 'bg-[#C4B5FD]' };

/**
 * The day's timeline: one block per period, hover (or focus) shows its exact time. Toggle between work hours
 * (08-20, widened to cover time at work) and the full day.
 * blocks: [{ state, startMin, endMin, label }] in minutes after IST midnight; nowMin: minutes or null (another day).
 */
export function DayTimeline({ blocks, nowMin, nowLabel, workRange }) {
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState(null);
  const [lo, hi] = full ? [0, 24 * 60] : workRange;
  const span = hi - lo;
  const pos = (m) => Math.min(100, Math.max(0, ((m - lo) * 100) / span));
  const visible = blocks.filter((b) => b.endMin > lo && b.startMin < hi);
  const ticks = [];
  const step = span / 60 > 12 ? 4 : 2;
  for (let h = Math.ceil(lo / 60); h * 60 <= hi; h += step) ticks.push(h);
  const active = hover !== null ? visible[hover] : null;
  return (
    <div className="flex flex-col gap-md">
      <div className="flex justify-end -mt-2xl sm:-mt-[52px]">
        <div role="tablist" aria-label="Timeline range" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
          {[[false, `Work hours ${String(workRange[0] / 60).padStart(2, '0')}–${String(workRange[1] / 60).padStart(2, '0')}`], [true, 'Full day 00–24']].map(([v, l]) => (
            <button key={l} type="button" role="tab" aria-selected={full === v} onClick={() => { setFull(v); setHover(null); }}
              className={`px-md py-xs rounded-md font-label text-label-sm ${full === v ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="relative pt-[30px]">
        {active && (
          <div className="absolute top-0 -translate-x-1/2 px-sm py-[3px] rounded-md bg-light-text text-light-surface font-label text-label-sm whitespace-nowrap z-10"
            style={{ left: `${Math.min(92, Math.max(8, (pos(active.startMin) + pos(active.endMin)) / 2))}%` }}>
            {active.label}
          </div>
        )}
        {nowMin !== null && nowMin >= lo && nowMin <= hi && !active && (
          <div className="absolute top-[6px] -translate-x-1/2 font-label text-label-sm text-light-text whitespace-nowrap" style={{ left: `${Math.min(95, pos(nowMin))}%` }}>{nowLabel}</div>
        )}
        <div className="relative h-[36px] rounded-md bg-fill-track overflow-visible">
          {visible.map((b, i) => (
            <button key={i} type="button" aria-label={b.label}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              className={`absolute inset-y-0 ${COLOR[b.state] ?? 'bg-fill-track'} ${hover === i ? 'ring-2 ring-light-text z-[1]' : ''} first:rounded-l-md`}
              style={{ left: `${pos(b.startMin)}%`, width: `${Math.max(0.3, pos(b.endMin) - pos(b.startMin))}%` }} />
          ))}
          {nowMin !== null && nowMin >= lo && nowMin <= hi && <span className="absolute -inset-y-[4px] w-[2px] bg-light-text" style={{ left: `${pos(nowMin)}%` }} aria-hidden="true" />}
        </div>
        <div className="relative h-[20px] mt-xs">
          {ticks.map((h) => (
            <span key={h} className={`absolute font-body text-[11px] text-light-text-muted tabular-nums ${pos(h * 60) === 0 ? '' : pos(h * 60) === 100 ? '-translate-x-full' : '-translate-x-1/2'}`}
              style={{ left: `${pos(h * 60)}%` }}>{String(h).padStart(2, '0')}:00</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn) => start(async () => { const r = await fn(); toast(r.message, r.ok ? 'info' : 'error'); router.refresh(); });
  return [pending, run];
}

export function RequestScreenshotButton({ deviceId, className = '', children = 'Request screenshot', disabled = false }) {
  const [pending, run] = useAction();
  return (
    <button type="button" disabled={pending || disabled || !deviceId} onClick={() => run(() => requestScreenshotAction(deviceId))}
      title={!deviceId ? 'No PC assigned' : disabled ? 'The PC is offline' : undefined}
      className={`disabled:opacity-50 disabled:cursor-not-allowed ${className}`}>
      {pending ? 'Requesting…' : children}
    </button>
  );
}

/** Acknowledge every open alert of the employee's PCs. */
export function AckAllButton({ ids }) {
  const [pending, run] = useAction();
  return (
    <button type="button" disabled={pending} onClick={() => run(async () => {
      let last = { ok: true, message: 'Acknowledged' };
      for (const id of ids) { last = await acknowledgeAlertAction(id); if (!last.ok) break; }
      return last;
    })} className="px-base py-sm rounded-md bg-light-surface text-status-idle-text font-label text-label-md hover:opacity-90 disabled:opacity-50 shrink-0">
      {pending ? 'Acknowledging…' : 'Acknowledge'}
    </button>
  );
}

/** "…" menu: links that don't fit as buttons. */
export function MoreMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center justify-center w-[40px] h-[40px] rounded-md border border-light-border bg-light-surface text-light-text-muted hover:bg-light-surface-muted">
        <MoreHorizontal className="w-base h-base" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-xs w-56 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
          {items.map((it) => (
            <Link key={it.href} href={it.href} role="menuitem" onClick={() => setOpen(false)} prefetch={false}
              className="block px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted">{it.label}</Link>
          ))}
        </div>
      )}
    </div>
  );
}

const addMonths = (day, n) => {
  const [y, m] = day.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};

/**
 * Performance period: Day / Week / Month / Custom, ‹ › to step back and forward, and a calendar (or two dates for
 * Custom). URL: ?tab=performance&pm=day|week|month|custom&day=<anchor>&from=&to=
 */
export function PerfPicker({ mode, anchor, from, to, today, label, canNext }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [range, setRange] = useState({ from, to });
  useEffect(() => { setRange({ from, to }); }, [from, to]);
  const go = (patch) => {
    const next = new URLSearchParams(sp.toString());
    next.set('tab', 'performance');
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (next.get('pm') === 'day') next.delete('pm');
    if (next.get('day') === today) next.delete('day');
    router.push(`${pathname}?${next}`);
  };
  const step = (n) => {
    if (mode === 'custom') {
      const len = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
      const f = addDay(from, n * len); let t = addDay(to, n * len);
      if (t > today) t = today;
      go({ from: f, to: t });
    } else if (mode === 'month') go({ day: addMonths(anchor, n) });
    else go({ day: addDay(anchor, mode === 'week' ? 7 * n : n) > today ? today : addDay(anchor, mode === 'week' ? 7 * n : n) });
  };
  const fullDate = (v) => /^(19|20)\d{2}-\d{2}-\d{2}$/.test(v);
  const btn = 'inline-flex items-center justify-center w-[40px] h-[40px] text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40 disabled:pointer-events-none';
  const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
  return (
    <div className="flex flex-wrap xl:flex-nowrap items-center gap-sm no-print">
      <div role="tablist" aria-label="Period" className="inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
        {[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={mode === k}
            onClick={() => (k === 'custom' ? go({ pm: 'custom', from, to, day: '' }) : go({ pm: k, from: '', to: '', day: anchor }))}
            className={`px-md py-xs rounded-md font-label text-label-md ${mode === k ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>{l}</button>
        ))}
      </div>
      {mode === 'custom' ? (
        <span className="inline-flex items-center gap-sm">
          <input type="date" onClick={openPicker} aria-label="From" className={box} value={range.from} max={to < today ? to : today}
            onChange={(e) => { const f = e.target.value; setRange((r) => ({ ...r, from: f })); if (fullDate(f)) go({ from: f, to: f > to ? f : to }); }} />
          <span className="font-body text-body-sm text-light-text-muted">to</span>
          <input type="date" onClick={openPicker} aria-label="To" className={box} value={range.to} min={from} max={today}
            onChange={(e) => { const t = e.target.value; setRange((r) => ({ ...r, to: t })); if (fullDate(t)) go({ from: t < from ? t : from, to: t }); }} />
        </span>
      ) : (
        <div className="inline-flex items-stretch rounded-md border border-light-border bg-light-surface overflow-hidden">
          <button type="button" aria-label="Previous" onClick={() => step(-1)} className={btn}><ChevronLeft className="w-base h-base" aria-hidden="true" /></button>
          <label className="relative flex items-center gap-sm px-md border-x border-light-border font-label text-label-lg text-light-text cursor-pointer whitespace-nowrap">
            <CalendarDays className="w-base h-base text-light-text-muted" aria-hidden="true" />{label}
            <ChevronDown className="w-base h-base text-light-text-muted" aria-hidden="true" />
            <input type="date" onClick={openPicker} aria-label="Pick a day in the period" value={anchor} max={today}
              onChange={(e) => /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && go({ day: e.target.value })}
              className="absolute inset-0 opacity-0 cursor-pointer" />
          </label>
          <button type="button" aria-label="Next" disabled={!canNext} onClick={() => step(1)} className={btn}><ChevronRight className="w-base h-base" aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}
