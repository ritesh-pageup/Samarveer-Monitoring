'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ChevronDown, Search, ShieldAlert } from 'lucide-react';
import { AUDIT_CATEGORIES } from '@/lib/audit-categories';

// Audit log page table: action type, who, search, paging (rows come formatted from the server).

const box = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
const PER = 30;

function Select({ label, value, onChange, options }) {
  return (
    <label className="relative inline-flex items-center">
      <span aria-hidden="true" className={`${box} pr-2xl whitespace-nowrap`}><span className="text-light-text-muted">{label}</span> <span className="font-semibold">{value || 'All'}</span></span>
      <ChevronDown className="pointer-events-none absolute right-sm w-base h-base text-light-text-muted" aria-hidden="true" />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 w-full opacity-0 cursor-pointer">
        <option value="">All</option>{options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

export default function AuditBoard({ rows }) {
  const [cat, setCat] = useState('');
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const admins = useMemo(() => [...new Set(rows.map((r) => r.who))].sort(), [rows]);
  const list = useMemo(() => rows.filter((r) => (!cat || r.category === cat) && (!who || r.who === who)
    && (!q || `${r.action} ${r.details} ${r.pcName ?? ''} ${r.ip}`.toLowerCase().includes(q.toLowerCase()))), [rows, cat, who, q]);
  const pages = Math.max(1, Math.ceil(list.length / PER));
  const cur = Math.min(page, pages);
  const reset = () => { setCat(''); setWho(''); setQ(''); setPage(1); };
  const th = 'px-md py-sm text-left font-body text-body-sm text-light-text-muted font-normal whitespace-nowrap';
  return (
    <section className="bg-light-surface border border-light-border rounded-lg flex flex-col">
      <div className="flex flex-wrap items-center gap-sm px-lg pt-lg pb-md">
        <label className="relative flex items-center w-full sm:w-[280px]">
          <Search className="absolute left-md w-base h-base text-light-text-muted pointer-events-none" aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search action, details, PC or IP" aria-label="Search" className={`${box} w-full pl-2xl`} />
        </label>
        <Select label="Action" value={cat} onChange={(v) => { setCat(v); setPage(1); }} options={AUDIT_CATEGORIES} />
        <Select label="Who" value={who} onChange={(v) => { setWho(v); setPage(1); }} options={admins} />
        {(cat || who || q) && <button type="button" onClick={reset} className="px-sm font-label text-label-md text-light-primary hover:underline">Reset</button>}
        <span className="ml-auto font-body text-body-md text-light-text-muted tabular-nums">{list.length} entr{list.length === 1 ? 'y' : 'ies'}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse min-w-[880px]">
          <thead className="bg-light-surface-muted/70 border-y border-light-border"><tr>
            {['When', 'Who', 'Action', 'PC', 'Details', 'IP'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-light-border">
            {list.length === 0 && <tr><td colSpan={6} className="px-md py-xl text-center font-body text-body-md text-light-text-muted">No entries match.</td></tr>}
            {list.slice((cur - 1) * PER, cur * PER).map((r) => (
              <tr key={r.id} className="hover:bg-light-surface-muted/40">
                <td className="px-md py-md font-label text-label-md text-light-text tabular-nums whitespace-nowrap">{r.whenText}</td>
                <td className="px-md py-md font-body text-body-md text-light-text whitespace-nowrap">{r.who}</td>
                <td className="px-md py-md">
                  <span className={`inline-flex items-center gap-xs px-sm py-[1px] rounded font-label text-label-sm whitespace-nowrap ${r.isDanger ? 'bg-status-offline-bg text-status-offline-text' : 'bg-light-surface-muted border border-light-border text-light-text'}`}>
                    {r.isDanger && <ShieldAlert className="w-[13px] h-[13px]" aria-hidden="true" />}{r.action}
                  </span>
                </td>
                <td className="px-md py-md font-body text-body-md whitespace-nowrap">{r.deviceId ? <Link href={`/devices/${r.deviceId}?tab=alerts`} className="text-light-text hover:text-light-primary">{r.pcName ?? 'PC'}</Link> : <span className="text-light-text-muted">—</span>}</td>
                <td className="px-md py-md font-body text-body-md text-light-text-muted">{r.details}</td>
                <td className="px-md py-md font-mono text-[12px] text-light-text-muted whitespace-nowrap">{r.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
    </section>
  );
}
