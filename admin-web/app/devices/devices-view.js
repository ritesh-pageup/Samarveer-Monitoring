'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Camera, ChevronLeft, ChevronRight, Monitor, MoreVertical, Search, X } from 'lucide-react';
import { LiveBadge, StatusBadge } from '@/components/StatusBadge';
import { useDeviceActions } from '@/components/DeviceActions';
import SafeImg from '@/components/SafeImg';

// Devices grid (design: UI-example/src/components/DevicesView.tsx) with real data and actions.

const ON_BREAK = new Set(['Locked', 'Logged out']);
const sel = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none focus:ring-1 focus:ring-light-primary';
const menuItem = 'w-full text-left px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted';
const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));

function pageList(total, current) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set([1, total, current - 1, current, current + 1].filter((p) => p >= 1 && p <= total));
  const sorted = [...set].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i && sorted[i] - sorted[i - 1] > 1) out.push('…');
    out.push(sorted[i]);
  }
  return out;
}

export default function DevicesView({ devices, initialStatusFilter = 'All', employees }) {
  const { actions, modals } = useDeviceActions({ employees });
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState(initialStatusFilter);
  const [osFilter, setOsFilter] = useState('All');
  const [deptFilter, setDeptFilter] = useState('All');
  const [branchFilter, setBranchFilter] = useState('All');
  const [tagFilter, setTagFilter] = useState('All');
  const [sortBy, setSortBy] = useState('last_seen');
  const [showPreviews, setShowPreviews] = useState(true);
  const [openKebabId, setOpenKebabId] = useState(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(24);

  useEffect(() => { setStatusFilter(initialStatusFilter); setPage(1); }, [initialStatusFilter]);
  useEffect(() => {
    const v = window.localStorage.getItem('mon.showPreviews');
    if (v !== null) setShowPreviews(v === '1');
  }, []);
  useEffect(() => {
    // Next.js roots React at the document, so stopPropagation can't keep this listener from seeing the click that
    // opened the menu: ignore clicks inside a menu (or its button) instead.
    const close = (e) => { if (!e.target.closest?.('[data-menu]')) setOpenKebabId(null); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const options = useMemo(() => ({
    os: uniq(devices.map((d) => d.osShort).filter((v) => v !== '—')),
    departments: uniq(devices.map((d) => d.department)),
    branches: uniq(devices.map((d) => d.branch)),
    tags: uniq(devices.flatMap((d) => d.tags)),
  }), [devices]);
  const unassignedCount = devices.filter((d) => d.status === 'Unassigned').length;

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = devices.filter((d) => {
      if (q && ![d.pcName, d.employeeName, d.employeeNo, d.windowsUser, d.location].some((v) => v && v.toLowerCase().includes(q))) return false;
      if (statusFilter !== 'All') {
        if (statusFilter === 'Online') { if (d.status === 'Offline' || d.status === 'Disabled') return false; }
        else if (statusFilter === 'On break') { if (!ON_BREAK.has(d.status)) return false; }
        else if (d.status !== statusFilter) return false;
      }
      if (osFilter !== 'All' && d.osShort !== osFilter) return false;
      if (deptFilter !== 'All' && d.department !== deptFilter) return false;
      if (branchFilter !== 'All' && d.branch !== branchFilter) return false;
      if (tagFilter !== 'All' && !d.tags.includes(tagFilter)) return false;
      return true;
    });
    const sorted = [...list];
    if (sortBy === 'last_seen') sorted.sort((a, b) => b.lastSeenMs - a.lastSeenMs);
    else if (sortBy === 'name') sorted.sort((a, b) => a.pcName.localeCompare(b.pcName));
    else if (sortBy === 'status') sorted.sort((a, b) => a.status.localeCompare(b.status));
    else if (sortBy === 'employee') sorted.sort((a, b) => (a.employeeName || '￿').localeCompare(b.employeeName || '￿'));
    else if (sortBy === 'department') sorted.sort((a, b) => (a.department || '￿').localeCompare(b.department || '￿'));
    return sorted;
  }, [devices, searchQuery, statusFilter, osFilter, deptFilter, branchFilter, tagFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * perPage, currentPage * perPage);

  const chips = [];
  const chip = (key, label, clear) => chips.push({ key, label, onRemove: () => { clear(); setPage(1); } });
  if (statusFilter !== 'All') chip('status', `Status: ${statusFilter}`, () => setStatusFilter('All'));
  if (osFilter !== 'All') chip('os', `OS: ${osFilter}`, () => setOsFilter('All'));
  if (deptFilter !== 'All') chip('dept', `Department: ${deptFilter}`, () => setDeptFilter('All'));
  if (branchFilter !== 'All') chip('branch', `Branch: ${branchFilter}`, () => setBranchFilter('All'));
  if (tagFilter !== 'All') chip('tag', `Tag: ${tagFilter}`, () => setTagFilter('All'));
  if (searchQuery.trim()) chip('search', `Search: "${searchQuery.trim()}"`, () => setSearchQuery(''));

  const reset = () => {
    setSearchQuery(''); setStatusFilter('All'); setOsFilter('All'); setDeptFilter('All'); setBranchFilter('All');
    setTagFilter('All'); setSortBy('last_seen'); setPage(1);
  };
  const onFilter = (setter) => (e) => { setter(e.target.value); setPage(1); };

  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-xl py-xl flex flex-col gap-base">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-base">
        <div>
          <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-text">Devices</h1>
          <p className="font-body text-body-md text-light-text-muted">PCs appear here when the agent is installed. Assign each one to its employee.</p>
        </div>
        <div className="flex flex-wrap items-center gap-base">
          <span className="inline-flex items-center px-md py-xs rounded-full bg-light-surface-muted border border-light-border font-label text-label-sm text-light-text tabular-nums">
            {devices.length} {devices.length === 1 ? 'PC' : 'PCs'}
          </span>
          <label className="inline-flex items-center gap-sm cursor-pointer select-none">
            <input type="checkbox" checked={showPreviews} className="sr-only peer"
              onChange={(e) => { setShowPreviews(e.target.checked); window.localStorage.setItem('mon.showPreviews', e.target.checked ? '1' : '0'); }} />
            <span className="relative w-3xl h-lg rounded-full bg-light-border peer-checked:bg-light-primary transition-colors duration-150 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-base after:h-base after:rounded-full after:bg-light-surface after:transition-transform after:duration-150 peer-checked:after:translate-x-base" />
            <span className="font-label text-label-md text-light-text">Show screenshot previews</span>
          </label>
        </div>
      </div>

      {unassignedCount > 0 && statusFilter !== 'Unassigned' && (
        <div role="status" className="bg-status-idle-bg border border-light-border rounded-md px-base py-md flex flex-wrap items-center justify-between gap-sm">
          <div className="flex items-center gap-sm">
            <AlertCircle className="w-base h-base text-status-idle-text shrink-0" aria-hidden="true" />
            <p className="font-body text-body-md text-status-idle-text">
              {unassignedCount} {unassignedCount === 1 ? 'PC is' : 'PCs are'} waiting to be assigned to an employee
            </p>
          </div>
          <button type="button" onClick={() => { setStatusFilter('Unassigned'); setPage(1); }} className="font-label text-label-md text-status-idle-text underline hover:opacity-80">
            Show them
          </button>
        </div>
      )}

      <section aria-label="Device filters" className="flex flex-col gap-sm">
        <div className="bg-light-surface border border-light-border rounded-md p-md flex flex-wrap items-center gap-sm">
          <div className="relative flex-1 min-w-56">
            <Search className="w-base h-base text-light-text-muted absolute left-md top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input type="search" value={searchQuery} onChange={onFilter(setSearchQuery)} aria-label="Search devices"
              placeholder="Search PC, employee, emp. no or Windows user"
              className="w-full pl-3xl pr-md py-sm rounded-md bg-light-surface-muted border border-light-border font-body text-body-md text-light-text placeholder:text-light-text-muted focus:border-light-primary focus:outline-none focus:ring-1 focus:ring-light-primary" />
          </div>
          <select aria-label="Filter by status" value={statusFilter} onChange={onFilter(setStatusFilter)} className={sel}>
            <option value="All">Status: All</option>
            {['Online', 'Working', 'Idle', 'On break', 'Asleep', 'Shut down', 'Offline', 'Unassigned', 'Disabled'].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select aria-label="Filter by OS" value={osFilter} onChange={onFilter(setOsFilter)} className={sel}>
            <option value="All">OS: All</option>
            {options.os.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <select aria-label="Filter by department" value={deptFilter} onChange={onFilter(setDeptFilter)} className={sel}>
            <option value="All">Department: All</option>
            {options.departments.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <select aria-label="Filter by branch" value={branchFilter} onChange={onFilter(setBranchFilter)} className={sel}>
            <option value="All">Branch: All</option>
            {options.branches.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          {options.tags.length > 0 && (
            <select aria-label="Filter by tag" value={tagFilter} onChange={onFilter(setTagFilter)} className={sel}>
              <option value="All">Tag: All</option>
              {options.tags.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          )}
          <select aria-label="Sort devices" value={sortBy} onChange={(e) => setSortBy(e.target.value)} className={sel}>
            <option value="last_seen">Sort: Last seen (newest)</option>
            <option value="name">Name A–Z</option>
            <option value="status">Status</option>
            <option value="employee">Employee A–Z</option>
            <option value="department">Department</option>
          </select>
          <button type="button" onClick={reset} disabled={chips.length === 0 && sortBy === 'last_seen'}
            className="px-md py-sm rounded font-label text-label-md text-light-primary hover:bg-light-primary-soft transition-colors duration-150 disabled:opacity-40">
            Reset
          </button>
        </div>
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-sm">
            {chips.map((c) => (
              <span key={c.key} className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-light-primary-soft text-light-on-primary-soft font-label text-label-sm">
                <span>{c.label}</span>
                <button type="button" onClick={c.onRemove} aria-label={`Remove ${c.label}`} className="hover:opacity-75"><X className="w-md h-md" aria-hidden="true" /></button>
              </span>
            ))}
          </div>
        )}
      </section>

      {paginated.length === 0 ? (
        <section className="bg-light-surface border border-light-border rounded-md p-3xl flex flex-col items-center text-center gap-md">
          <Monitor className="w-2xl h-2xl text-light-text-muted" aria-hidden="true" />
          {devices.length === 0 ? (
            <div>
              <h2 className="font-title text-title-md text-light-text">No devices yet</h2>
              <p className="font-body text-body-md text-light-text-muted mt-xs">Install the agent on a PC (install-agent.cmd) to see it here.</p>
            </div>
          ) : (
            <>
              <div>
                <h2 className="font-title text-title-md text-light-text">No PCs match these filters</h2>
                <p className="font-body text-body-md text-light-text-muted mt-xs">Try clearing one or more filters.</p>
              </div>
              <button type="button" onClick={reset} className="px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">Reset filters</button>
            </>
          )}
        </section>
      ) : (
        <section aria-label="Monitored devices" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-base items-stretch">
          {paginated.map((device) => {
            const isOffline = device.status === 'Offline';
            const isUnassigned = !device.employeeId;
            const canWatch = !isUnassigned && !isOffline && !device.disabled;
            const isKebabOpen = openKebabId === device.id;
            const href = `/devices/${device.id}`;
            const noShot = !device.screenshotSrc;
            return (
              <article key={device.id}
                className="group relative bg-light-surface border border-light-border rounded-md overflow-visible flex flex-col h-full transition-shadow duration-150 hover:shadow-[0_4px_16px_rgba(16,24,40,0.08)]">
                {isUnassigned && noShot ? (
                  <div className="relative aspect-[16/10] bg-light-surface-muted flex flex-col items-center justify-center gap-sm p-base text-center rounded-t-md overflow-hidden">
                    <Monitor className="w-xl h-xl text-light-text-muted" aria-hidden="true" />
                    <p className="font-body text-body-sm text-light-text-muted">Assign an employee to enable screenshots</p>
                    <button type="button" onClick={() => actions.edit(device)} className="px-md py-xs rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:opacity-90">Assign</button>
                    <StatusBadge status={device.status} className="absolute top-sm left-sm" />
                  </div>
                ) : (
                  <Link href={href} className="relative aspect-[16/10] bg-light-surface-muted overflow-hidden block rounded-t-md w-full text-left">
                    <SafeImg src={device.screenshotSrc} alt={`Screenshot of ${device.pcName} at ${device.screenshotTime}`} loading="lazy"
                      className={`w-full h-full object-cover object-top transition-all duration-150 ${isOffline ? 'opacity-40 grayscale' : 'group-hover:scale-[1.02]'} ${!showPreviews ? 'blur-md' : ''}`}
                      fallback={(
                        <span className="absolute inset-0 flex flex-col items-center justify-center gap-sm p-base text-center">
                          <Camera className="w-xl h-xl text-light-text-muted" aria-hidden="true" />
                          <span className="font-body text-body-sm text-light-text-muted">
                            {device.disabled ? 'Screenshots are off (device disabled)' : device.screenshotCount === 0 ? 'Waiting for the first screenshot' : 'No screenshot in the last 24 h'}
                          </span>
                        </span>
                      )} />
                    {isOffline && device.screenshotSrc && (
                      <div className="absolute inset-0 flex items-center justify-center p-md pointer-events-none">
                        <span className="px-md py-xs rounded bg-dark-bg/80 text-dark-text font-label text-label-sm tabular-nums">Offline since {device.sinceTime}</span>
                      </div>
                    )}
                    <StatusBadge status={device.status} className="absolute top-sm left-sm" />
                    {device.isLive && <LiveBadge className="absolute top-sm right-sm" />}
                    {!device.isLive && device.hasAlert && <span aria-label="Open alert" className="absolute top-md right-md w-md h-md rounded-full bg-light-danger ring-2 ring-light-surface" />}
                    {!isOffline && device.screenshotSrc && device.screenshotTime && (
                      <span className="absolute bottom-sm left-sm px-sm py-xs rounded bg-dark-bg/80 text-dark-text font-body text-body-sm tabular-nums">
                        {device.screenshotTime} · {device.screenshotAgo}
                      </span>
                    )}
                  </Link>
                )}

                <div className="p-base flex-1 flex flex-col gap-md">
                  <div className="flex items-start justify-between gap-sm relative">
                    <div className="min-w-0">
                      <Link href={href} className="font-title text-title-md text-light-text hover:text-light-primary block text-left truncate max-w-full">{device.pcName}</Link>
                      <p className="font-body text-body-sm text-light-text-muted truncate">{device.location || '\u00a0'}</p>
                    </div>
                    <button type="button" data-menu aria-label={`Actions for ${device.pcName}`} aria-expanded={isKebabOpen}
                      onClick={(e) => { e.stopPropagation(); setOpenKebabId((p) => (p === device.id ? null : device.id)); }}
                      className="shrink-0 inline-flex items-center justify-center w-xl h-xl rounded text-light-text-muted hover:bg-light-surface-muted hover:text-light-text">
                      <MoreVertical className="w-base h-base" aria-hidden="true" />
                    </button>
                    {isKebabOpen && (
                      <div data-menu onClick={(e) => e.stopPropagation()} role="menu"
                        className="absolute right-0 top-2xl w-48 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-20">
                        {[
                          ['View details', () => actions.view(device), true],
                          ['Live view', () => actions.live(device), canWatch],
                          ['Request screenshot', () => actions.requestScreenshot(device), canWatch],
                          [isUnassigned ? 'Assign employee' : 'Edit', () => actions.edit(device), !device.disabled],
                        ].filter(([, , show]) => show).map(([label, fn]) => (
                          <button key={label} type="button" role="menuitem" className={menuItem} onClick={() => { setOpenKebabId(null); fn(); }}>{label}</button>
                        ))}
                        <div className="my-xs border-t border-light-border" />
                        <button type="button" role="menuitem" className={menuItem} onClick={() => { setOpenKebabId(null); actions.toggleDisable(device); }}>{device.disabled ? 'Enable' : 'Disable'}</button>
                        <button type="button" role="menuitem" className={menuItem} onClick={() => { setOpenKebabId(null); actions.uninstallCode(device); }}>Uninstall code</button>
                        <div className="my-xs border-t border-light-border" />
                        <button type="button" role="menuitem" onClick={() => { setOpenKebabId(null); actions.archive(device); }}
                          className="w-full text-left px-md py-sm font-body text-body-md text-light-danger hover:bg-light-surface-muted">Archive device</button>
                      </div>
                    )}
                  </div>

                  {device.employeeName ? (
                    <div className="flex items-center gap-sm">
                      <span className="inline-flex items-center justify-center w-xl h-xl rounded-full bg-light-primary-soft text-light-on-primary-soft font-label text-label-sm shrink-0">{device.employeeInitials}</span>
                      <div className="min-w-0">
                        <p className="font-label text-label-md text-light-text truncate">{device.employeeName}</p>
                        <p className="font-body text-body-sm text-light-text-muted truncate">{device.employeeNo}</p>
                      </div>
                    </div>
                  ) : <div><StatusBadge status="Unassigned" /></div>}

                  <dl className="grid grid-cols-2 gap-sm pt-sm border-t border-light-border">
                    <div><dt className="font-body text-body-sm text-light-text-muted">OS</dt><dd className="font-label text-label-sm text-light-text truncate" title={device.os}>{device.os}</dd></div>
                    <div>
                      <dt className="font-body text-body-sm text-light-text-muted">Last seen</dt>
                      <dd className={`font-label text-label-sm tabular-nums ${isOffline ? 'text-status-offline-text' : 'text-light-text'}`} title={device.lastSeenAt ?? ''}>{device.lastSeen}</dd>
                    </div>
                    <div><dt className="font-body text-body-sm text-light-text-muted">Department</dt><dd className="font-label text-label-sm text-light-text truncate">{device.department || '—'}</dd></div>
                    <div><dt className="font-body text-body-sm text-light-text-muted">Agent</dt><dd className="font-label text-label-sm text-light-text tabular-nums">{device.agentVersion}</dd></div>
                  </dl>

                  {device.tags.length > 0 && (
                    <div className="flex flex-wrap gap-xs mt-auto">
                      {device.tags.slice(0, 3).map((t) => <span key={t} className="px-sm py-xs rounded-full bg-light-surface-muted font-body text-body-sm text-light-text-muted">{t}</span>)}
                      {device.tags.length > 3 && <span className="px-sm py-xs font-body text-body-sm text-light-text-muted">+{device.tags.length - 3}</span>}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      <footer className="bg-light-surface border border-light-border rounded-md px-base py-md flex flex-col sm:flex-row items-center justify-between gap-base">
        <p className="font-body text-body-sm text-light-text-muted tabular-nums">
          {filtered.length === 0 ? 'Showing 0 of 0' : `Showing ${(currentPage - 1) * perPage + 1}–${Math.min(currentPage * perPage, filtered.length)} of ${filtered.length}`}
        </p>
        <nav aria-label="Pagination" className="flex items-center gap-xs tabular-nums">
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex items-center gap-xs px-md py-xs rounded border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted disabled:opacity-40">
            <ChevronLeft className="w-base h-base" aria-hidden="true" /><span>Previous</span>
          </button>
          {pageList(totalPages, currentPage).map((p, i) => (p === '…'
            ? <span key={`gap${i}`} className="px-xs text-light-text-muted">…</span>
            : (
              <button key={p} type="button" onClick={() => setPage(p)} aria-current={p === currentPage ? 'page' : undefined}
                className={`px-md py-xs rounded font-label text-label-sm ${p === currentPage ? 'bg-light-primary text-light-on-primary' : 'text-light-text-muted hover:bg-light-surface-muted'}`}>{p}</button>
            )))}
          <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex items-center gap-xs px-md py-xs rounded border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted disabled:opacity-40">
            <span>Next</span><ChevronRight className="w-base h-base" aria-hidden="true" />
          </button>
        </nav>
        <div className="flex items-center gap-sm">
          <label htmlFor="per-page" className="font-body text-body-sm text-light-text-muted">Per page</label>
          <select id="per-page" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }}
            className="rounded-md bg-light-surface border border-light-border px-sm py-xs font-label text-label-sm text-light-text tabular-nums">
            {[12, 24, 48].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </footer>
      {modals}
    </main>
  );
}
