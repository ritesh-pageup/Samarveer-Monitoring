'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { AUDIT_CATEGORIES } from '@/lib/audit-categories';

// Audit log table with action / who / date filters and paging (design: device Audit tab and GlobalAuditView).
const card = 'bg-light-surface border border-light-border rounded-md';
const th = 'px-base py-sm font-label text-label-sm text-light-text-muted';

export default function AuditTable({ rows, now, showDevice = false, emptyText = 'No audit entries match these filters.' }) {
  const [category, setCategory] = useState('All');
  const [who, setWho] = useState('All');
  const [range, setRange] = useState('30d');
  const [page, setPage] = useState(1);
  const PER = 25;
  const admins = useMemo(() => [...new Set(rows.map((r) => r.who))].sort(), [rows]);
  const filtered = useMemo(() => {
    const from = { today: now - 86400000, '7d': now - 7 * 86400000, '30d': now - 30 * 86400000, all: 0 }[range] ?? 0;
    return rows.filter((r) => (category === 'All' || r.category === category) && (who === 'All' || r.who === who) && r.whenMs >= from);
  }, [rows, now, category, who, range]);
  const pages = Math.max(1, Math.ceil(filtered.length / PER));
  const cur = Math.min(page, pages);
  const selCls = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text';
  return (
    <>
      <div className={`${card} p-md flex flex-wrap items-center gap-sm`}>
        <select aria-label="Filter by action" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className={selCls}>
          <option value="All">Action: All</option>{AUDIT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label="Filter by who" value={who} onChange={(e) => { setWho(e.target.value); setPage(1); }} className={selCls}>
          <option value="All">Who: All</option>{admins.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select aria-label="Filter by date range" value={range} onChange={(e) => { setRange(e.target.value); setPage(1); }} className={selCls}>
          <option value="30d">Last 30 days</option><option value="7d">Last 7 days</option><option value="today">Last 24 hours</option><option value="all">All</option>
        </select>
        <button type="button" onClick={() => { setCategory('All'); setWho('All'); setRange('30d'); setPage(1); }} className="px-md py-sm rounded font-label text-label-md text-light-primary hover:bg-light-primary-soft">Reset</button>
      </div>
      <article className={`${card} overflow-hidden`}>
        <div className="px-base py-md border-b border-light-border"><h2 className="font-title text-title-md text-light-text">Audit log ({filtered.length})</h2></div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-light-surface-muted border-b border-light-border">
              <tr>{['When', ...(showDevice ? ['Device'] : []), 'Who', 'Action', 'Details', 'IP'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-light-border">
              {filtered.length === 0 ? <tr><td colSpan={showDevice ? 6 : 5} className="px-base py-lg text-center font-body text-body-sm text-light-text-muted">{emptyText}</td></tr>
                : filtered.slice((cur - 1) * PER, cur * PER).map((r) => (
                  <tr key={r.id} className="hover:bg-light-surface-muted">
                    <td className="px-base py-md font-body text-body-md text-light-text tabular-nums whitespace-nowrap">{r.when}</td>
                    {showDevice && (
                      <td className="px-base py-md">
                        {r.deviceId ? <Link href={`/devices/${r.deviceId}?tab=audit`} className="font-label text-label-md text-light-primary hover:underline">{r.pcName ?? 'Device'}</Link>
                          : <span className="font-body text-body-md text-light-text-muted">—</span>}
                      </td>
                    )}
                    <td className="px-base py-md font-body text-body-md text-light-text">{r.who}</td>
                    <td className="px-base py-md">
                      {r.isDanger ? (
                        <span className="inline-flex items-center gap-xs px-sm py-0.5 rounded-full bg-status-offline-bg font-label text-label-sm text-status-offline-text whitespace-nowrap">
                          <ShieldAlert className="w-md h-md" aria-hidden="true" /><span>{r.action}</span>
                        </span>
                      ) : <span className="px-sm py-0.5 rounded-full bg-light-surface-muted font-label text-label-sm text-light-text whitespace-nowrap">{r.action}</span>}
                    </td>
                    <td className="px-base py-md font-body text-body-md text-light-text-muted tabular-nums">{r.details}</td>
                    <td className="px-base py-md font-mono text-mono-sm text-light-text-muted">{r.ip}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="px-base py-sm border-t border-light-border flex items-center justify-end gap-xs tabular-nums">
            <button type="button" disabled={cur <= 1} onClick={() => setPage(cur - 1)} aria-label="Previous page" className="px-sm py-xs rounded font-label text-label-sm text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40">‹</button>
            <span className="px-sm py-xs rounded bg-light-primary text-light-on-primary font-label text-label-sm">{cur} / {pages}</span>
            <button type="button" disabled={cur >= pages} onClick={() => setPage(cur + 1)} aria-label="Next page" className="px-sm py-xs rounded font-label text-label-sm text-light-text-muted hover:bg-light-surface-muted disabled:opacity-40">›</button>
          </div>
        )}
      </article>
    </>
  );
}

