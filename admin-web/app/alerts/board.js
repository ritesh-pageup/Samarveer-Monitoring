'use client';
import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { acknowledgeAlertAction, acknowledgePersonAlertAction } from '@/app/actions';
import { toast } from '@/components/Toaster';

// Alerts page list: Open / All, type, search, acknowledge (with a note for person alerts), paging.

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const segBox = 'inline-flex rounded-lg bg-light-surface-muted border border-light-border p-[3px]';
const segBtn = (on) => `px-md py-xs rounded-md font-label text-label-md whitespace-nowrap ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`;
const PER = 25;

export default function AlertsBoard({ rows, types }) {
  const router = useRouter();
  // Each alert has its own state: acknowledging one never locks the others. The page refresh after it runs in a
  // background transition (it can take a few seconds from the VPS) and isn't waited for.
  const [, startRefresh] = useTransition();
  const [busy, setBusy] = useState(() => new Set());   // rowKeys being acknowledged right now
  const [done, setDone] = useState(() => new Set());   // rowKeys acknowledged here, until the refreshed list arrives
  const [tab, setTab] = useState(rows.some((r) => r.open) ? 'open' : 'all');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [acking, setAcking] = useState(null);
  const [note, setNote] = useState('');
  const list = useMemo(() => rows.filter((r) => (tab === 'all' || r.open) && (!type || r.kind === type)
    && (!q || `${r.who ?? ''} ${r.pcName ?? ''} ${r.title}`.toLowerCase().includes(q.toLowerCase()))), [rows, tab, type, q]);
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const cur = Math.min(page, pages);
  const mark = (setter, key, on) => setter((cur) => { const n = new Set(cur); if (on) n.add(key); else n.delete(key); return n; });
  const run = async (key, fn, after) => {
    if (busy.has(key)) return;
    mark(setBusy, key, true);
    try {
      const r = await fn();
      toast(r.message, r.ok ? 'info' : 'error');
      if (r.ok) { mark(setDone, key, true); after?.(); startRefresh(() => router.refresh()); }
    } catch {
      toast('Could not acknowledge the alert. Try again.', 'error');
    } finally {
      mark(setBusy, key, false);
    }
  };
  const ack = (r) => (r.alertId ? run(r.rowKey, () => acknowledgeAlertAction(r.alertId)) : (setNote(''), setAcking(r)));
  return (
    <section className="bg-light-surface border border-light-border rounded-lg flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg pt-lg pb-md">
        <div role="tablist" aria-label="Alerts filter" className={segBox}>
          {[['open', `Open ${rows.filter((r) => r.open && !done.has(r.rowKey)).length}`], ['all', `All ${rows.length}`]].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setPage(1); }} className={segBtn(tab === k)}>{l}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-sm">
          <label className="relative flex items-center w-full sm:w-[240px]">
            <Search className="absolute left-md w-base h-base text-light-text-muted pointer-events-none" aria-hidden="true" />
            <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search person or PC" aria-label="Search person or PC" className={`${box} w-full pl-2xl`} />
          </label>
          <label className="relative inline-flex items-center">
            <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}><span className="text-light-text-muted">Type</span> <span className="font-semibold">{types.find(([k]) => k === type)?.[1] ?? 'All'}</span></span>
            <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
            <select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label="Type" className="absolute inset-0 w-full opacity-0 cursor-pointer">
              <option value="">All</option>{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
      </div>
      {list.length === 0 ? (
        <div className="px-lg py-2xl flex flex-col items-center gap-sm text-center font-body text-body-md text-light-text-muted border-t border-light-border">
          {/* "Nothing open" only when nothing is open at all: a search or type filter that finds nothing says so. */}
          {q || type ? (
            <>
              <p>No {tab === 'open' ? 'open ' : ''}alerts match {q ? <>&ldquo;{q}&rdquo;</> : 'this type'}.</p>
              <button type="button" onClick={() => { setQ(''); setType(''); setPage(1); }} className="font-label text-label-md text-light-primary hover:underline">Clear search and filters</button>
            </>
          ) : <p>{tab === 'open' ? 'Nothing open: every alert in this period is handled.' : 'No alerts in this period.'}</p>}
        </div>
      ) : (
        <ul className="border-t border-light-border divide-y divide-light-border">
          {list.slice((cur - 1) * PER, cur * PER).map((r) => (
            <li key={r.rowKey} className={`grid grid-cols-1 md:grid-cols-[120px_minmax(160px,220px)_1fr_auto] items-center gap-x-md gap-y-xs px-lg py-md ${r.open ? 'bg-light-surface-muted/50' : ''}`}>
              <span className="font-label text-label-md text-light-text tabular-nums">{r.when}</span>
              <span className="min-w-0">
                {r.employeeId ? <Link href={`/people/${r.employeeId}?tab=alerts`} className="block font-label text-label-md text-light-text truncate hover:text-light-primary">{r.who}</Link>
                  : <span className="block font-label text-label-md text-light-text-muted">Not assigned</span>}
                <span className="block font-body text-body-sm text-light-text-muted truncate">{r.deviceId ? <Link href={`/devices/${r.deviceId}?tab=alerts`} className="hover:text-light-primary">{r.pcName}</Link> : (r.pcName ?? r.department ?? '')}</span>
              </span>
              <span className="flex items-start gap-sm min-w-0">
                <span className={`mt-[6px] w-[8px] h-[8px] rounded-full shrink-0 ${r.tone === 'danger' ? 'bg-fill-offline' : 'bg-fill-idle'}`} aria-hidden="true" />
                <span className="min-w-0"><span className="block font-label text-label-lg text-light-text">{r.title}</span><span className="block font-body text-body-sm text-light-text-muted">{r.sub}</span></span>
              </span>
              <span className="md:justify-self-end">
                {r.open && done.has(r.rowKey) ? <span className="inline-flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Check className="w-[14px] h-[14px] text-status-working-text" aria-hidden="true" />Acknowledged just now</span>
                  : r.open ? <button type="button" disabled={busy.has(r.rowKey)} onClick={() => ack(r)} aria-label={`Acknowledge: ${r.title}${r.who ? ` (${r.who})` : r.pcName ? ` (${r.pcName})` : ''}`} className="px-base py-xs rounded-md bg-light-text text-light-surface font-label text-label-md hover:opacity-90 disabled:opacity-50">{busy.has(r.rowKey) ? 'Acknowledging…' : 'Acknowledge'}</button>
                  : r.ackText ? <span className="inline-flex items-center gap-xs font-body text-body-sm text-light-text-muted"><Check className="w-[14px] h-[14px] text-status-working-text" aria-hidden="true" />{r.ackText}</span>
                    : <span className="font-body text-body-sm text-light-text-muted">{r.closedText}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-sm px-lg py-md border-t border-light-border">
        <span className="font-body text-body-sm text-light-text-muted">{list.length ? `Showing ${(cur - 1) * PER + 1}–${Math.min(cur * PER, list.length)} of ${list.length} · newest first` : ''}</span>
        {pages > 1 && (
          <span className="flex items-center gap-xs">
            <button type="button" disabled={cur <= 1} onClick={() => setPage(cur - 1)} className="px-md py-xs rounded-md border border-light-border font-label text-label-md disabled:opacity-40">‹</button>
            <span className="px-md font-label text-label-md tabular-nums">{cur} / {pages}</span>
            <button type="button" disabled={cur >= pages} onClick={() => setPage(cur + 1)} className="px-md py-xs rounded-md border border-light-border font-label text-label-md disabled:opacity-40">›</button>
          </span>
        )}
      </div>
      {acking && (
        <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-base" onMouseDown={() => setAcking(null)}>
          <div role="dialog" aria-modal="true" aria-label="Acknowledge alert" onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-[460px] bg-light-surface rounded-lg border border-light-border shadow-[0_24px_48px_rgba(16,24,40,0.2)] p-lg flex flex-col gap-base">
            <div className="flex items-center justify-between"><h2 className="font-title text-[17px] font-semibold text-light-text">Acknowledge alert</h2>
              <button type="button" onClick={() => setAcking(null)} aria-label="Close" className="p-xs rounded-md text-light-text-muted hover:bg-light-surface-muted"><X className="w-base h-base" aria-hidden="true" /></button></div>
            <p className="font-body text-body-md text-light-text"><span className="font-label">{acking.title}</span> · {acking.who} · {acking.when}</p>
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-text">Note <span className="font-body text-light-text-muted">(optional)</span></span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder="e.g. On leave, informed the manager" autoFocus
                className="rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none" />
            </label>
            <div className="flex justify-end gap-sm">
              <button type="button" onClick={() => setAcking(null)} className="px-base py-sm rounded-md border border-light-border font-label text-label-md">Cancel</button>
              <button type="button" disabled={busy.has(acking.rowKey)} onClick={() => run(acking.rowKey, () => acknowledgePersonAlertAction(acking.employeeId, acking.key, note), () => setAcking(null))}
                className="px-base py-sm rounded-md bg-light-text text-light-surface font-label text-label-md disabled:opacity-50">{busy.has(acking.rowKey) ? 'Acknowledging…' : 'Acknowledge'}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
