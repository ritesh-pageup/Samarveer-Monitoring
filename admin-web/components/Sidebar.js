'use client';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useNavRouter as useRouter } from '@/lib/useNavRouter';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, ChevronsUpDown, CircleHelp, History, LayoutGrid, LogOut, Menu, Monitor, PlaySquare, Search, Settings, User, X, BarChart3,
} from 'lucide-react';
import { logoutAction } from '@/app/actions';

// Left sidebar (design: Sidebar.jpg): brand, search (Ctrl K), Main menu / Monitoring / Others, signed-in admin.
// On small screens: a top bar with a menu button that opens the same sidebar as a drawer.

const NAV = [
  {
    title: 'Main menu',
    items: [
      { href: '/', label: 'Dashboard', icon: LayoutGrid, match: (p) => p === '/' },
      { href: '/people', label: 'People', icon: User, badge: 'new' },
      { href: '/devices', label: 'Devices', icon: Monitor, badge: 'devices' },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    title: 'Monitoring',
    items: [
      { href: '/alerts', label: 'Alerts', icon: Bell, badge: 'alerts' },
      { href: '/live', label: 'Live view', icon: PlaySquare, badge: 'live', match: (p) => p === '/live' || p.startsWith('/live/') || /^\/devices\/[^/]+\/live$/.test(p) },
      { href: '/audit', label: 'Audit log', icon: History },
    ],
  },
  {
    title: 'Others',
    items: [
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/help', label: 'Help centre', icon: CircleHelp },
    ],
  },
];

function Badge({ kind, devices, alerts, liveDeviceId }) {
  if (kind === 'new') return <span className="ml-auto px-sm rounded-full bg-light-primary-soft text-light-on-primary-soft font-label text-[11px] leading-[18px]">New</span>;
  if (kind === 'devices' && devices > 0) return <span className="ml-auto px-sm rounded-full bg-light-surface-muted border border-light-border text-light-text-muted font-label text-[11px] leading-[16px] tabular-nums">{devices}</span>;
  if (kind === 'alerts' && alerts > 0) return <span className="ml-auto px-sm rounded-full bg-light-danger text-light-on-danger font-label text-[11px] leading-[18px] tabular-nums">{alerts}</span>;
  if (kind === 'live' && liveDeviceId) {
    return (
      <span className="ml-auto inline-flex items-center gap-xs px-sm rounded-full bg-status-live-bg text-status-live-text font-label text-[11px] leading-[18px]">
        <span className="w-[6px] h-[6px] rounded-full bg-status-live-text animate-pulse" aria-hidden="true" />LIVE
      </span>
    );
  }
  return null;
}

/** Ctrl K palette: PCs and employees; Enter opens the PC's page. */
function SearchPalette({ open, onClose, index }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  useEffect(() => { if (open) { setQ(''); setActive(0); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const all = index.map((r) => ({
      id: r.id, title: r.employeeName ?? r.pcName, sub: r.employeeName ? `${r.pcName}${r.employeeNo ? ` · ${r.employeeNo}` : ''}${r.department ? ` · ${r.department}` : ''}` : 'Not assigned',
      hay: `${r.pcName} ${r.employeeName ?? ''} ${r.employeeNo ?? ''} ${r.department ?? ''}`.toLowerCase(),
    }));
    return (s ? all.filter((r) => r.hay.includes(s)) : all).slice(0, 20);
  }, [q, index]);
  useEffect(() => { listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);
  if (!open) return null;
  const go = (r) => { onClose(); router.push(`/devices/${r.id}`); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (results[active]) go(results[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center pt-[12vh] px-base bg-black/30" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] bg-light-surface rounded-lg border border-light-border shadow-[0_24px_48px_rgba(16,24,40,0.2)] overflow-hidden">
        <div className="flex items-center gap-sm px-base py-md border-b border-light-border">
          <Search className="w-base h-base text-light-text-muted shrink-0" aria-hidden="true" />
          <input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey}
            placeholder="Search employees and PCs…" aria-label="Search employees and PCs" role="combobox" aria-expanded="true"
            aria-controls="search-results" aria-activedescendant={results[active] ? `search-r-${active}` : undefined}
            className="flex-1 min-w-0 bg-transparent font-body text-body-md text-light-text placeholder:text-light-text-muted focus:outline-none" />
          <kbd className="px-xs rounded border border-light-border font-body text-[11px] text-light-text-muted">Esc</kbd>
        </div>
        <ul ref={listRef} id="search-results" role="listbox" className="max-h-[50vh] overflow-auto py-xs">
          {results.length === 0 && <li className="px-base py-md font-body text-body-md text-light-text-muted">Nothing matches “{q}”.</li>}
          {results.map((r, i) => (
            <li key={r.id} id={`search-r-${i}`} data-i={i} role="option" aria-selected={i === active}
              onMouseMove={() => setActive(i)} onClick={() => go(r)}
              className={`flex items-center gap-md px-base py-sm cursor-pointer ${i === active ? 'bg-light-surface-muted' : ''}`}>
              <Monitor className="w-base h-base text-light-text-muted shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex flex-col">
                <span className="font-label text-label-md text-light-text truncate">{r.title}</span>
                <span className="font-body text-body-sm text-light-text-muted truncate">{r.sub}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Live view minutes used today (all admins together) against the daily limit. */
function LiveToday({ usedMin, capMin, enabled }) {
  const SEG = 30;
  const filled = capMin ? Math.min(SEG, Math.max(usedMin > 0 ? 1 : 0, Math.round((usedMin * SEG) / capMin))) : SEG;
  const left = Math.max(0, capMin - usedMin);
  return (
    <Link href="/live" className="block mt-base rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] p-md hover:border-light-primary">
      <span className="flex items-center gap-sm font-label text-label-lg text-light-text"><PlaySquare className="w-[18px] h-[18px] text-light-primary" aria-hidden="true" />Live view today</span>
      {enabled ? (
        <>
          <span className="mt-sm flex items-baseline gap-xs">
            <span className="font-display text-[24px] leading-[28px] font-bold text-light-text tabular-nums">{usedMin}</span>
            <span className="font-body text-body-sm text-light-text-muted">of {capMin} min used</span>
          </span>
          <span className="mt-sm flex gap-[2px]" role="img" aria-label={`${usedMin} of ${capMin} minutes used, ${left} left`}>
            {Array.from({ length: SEG }, (_, i) => <span key={i} className={`flex-1 h-[14px] rounded-[2px] ${i < filled ? (usedMin >= capMin ? 'bg-light-danger' : 'bg-light-primary') : 'bg-[#C7D2FE]'}`} />)}
          </span>
        </>
      ) : <span className="mt-sm block font-body text-body-sm text-light-text-muted">Turned off in Settings.</span>}
      <span className="mt-sm block font-body text-[11px] leading-[15px] text-light-text-muted">Employees see a red banner while you watch. Every session is logged.</span>
    </Link>
  );
}

function SidebarBody({ admin, devicesCount, alertsCount, liveDeviceId, liveToday, onSearch, pathname }) {
  const [userOpen, setUserOpen] = useState(false);
  const userRef = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (userRef.current && !userRef.current.contains(e.target)) setUserOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  return (
    <div className="h-full flex flex-col px-base pt-lg pb-base">
      <Link href="/" className="flex items-center gap-md px-xs rounded-md">
        <Image src="/logo.png" alt="" width={40} height={40} priority className="w-[40px] h-[40px] object-contain shrink-0" />
        <span className="flex flex-col leading-tight">
          <span className="font-title text-[15px] font-semibold text-light-text">Samarveer</span>
          <span className="font-body text-body-sm text-light-text-muted">Monitoring</span>
        </span>
      </Link>

      <button type="button" onClick={onSearch}
        className="mt-lg w-full flex items-center gap-sm px-md py-sm rounded-md bg-light-surface border border-light-border text-light-text-muted hover:border-light-text-muted/40">
        <Search className="w-base h-base shrink-0" aria-hidden="true" />
        <span className="flex-1 text-left font-body text-body-md">Search…</span>
        <kbd className="px-xs rounded border border-light-border font-body text-[11px] leading-[16px]">Ctrl K</kbd>
      </button>

      <nav aria-label="Main navigation" className="mt-lg flex-1 overflow-y-auto flex flex-col gap-lg">
        {NAV.map((g) => (
          <div key={g.title} className="flex flex-col gap-[2px]">
            <span className="px-md pb-xs font-body text-body-sm text-light-text-muted">{g.title}</span>
            {g.items.map((it) => {
              const on = it.match ? it.match(pathname) : pathname === it.href || pathname.startsWith(`${it.href}/`);
              const Icon = it.icon;
              return (
                <Link key={it.href} href={it.href} aria-current={on ? 'page' : undefined}
                  className={`flex items-center gap-md px-md py-sm rounded-md font-label text-label-lg transition-colors duration-150 ${
                    on ? 'bg-light-surface border border-light-border shadow-[0_1px_2px_rgba(16,24,40,0.06)] text-light-text font-semibold'
                      : 'border border-transparent text-light-text-muted hover:bg-light-surface-muted hover:text-light-text'}`}>
                  <Icon className={`w-[18px] h-[18px] shrink-0 ${on ? 'text-light-text' : ''}`} aria-hidden="true" />
                  <span>{it.label}</span>
                  <Badge kind={it.badge} devices={devicesCount} alerts={alertsCount} liveDeviceId={liveDeviceId} />
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {liveToday && <LiveToday {...liveToday} />}

      <div ref={userRef} className="relative mt-base pt-base border-t border-light-border">
        <button type="button" onClick={() => setUserOpen((v) => !v)} aria-expanded={userOpen} aria-haspopup="menu"
          className="w-full flex items-center gap-md px-xs py-xs rounded-md hover:bg-light-surface-muted text-left">
          <span className="inline-flex items-center justify-center w-[36px] h-[36px] rounded-full bg-light-primary text-light-on-primary font-label text-label-md shrink-0">{admin.initials}</span>
          <span className="flex-1 min-w-0 flex flex-col leading-tight">
            <span className="font-label text-label-lg text-light-text truncate">{admin.name}</span>
            <span className="font-body text-body-sm text-light-text-muted truncate">{admin.role}</span>
          </span>
          <ChevronsUpDown className="w-base h-base text-light-text-muted shrink-0" aria-hidden="true" />
        </button>
        {userOpen && (
          <div role="menu" className="absolute left-0 right-0 bottom-full mb-xs bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
            <form action={logoutAction}>
              <button type="submit" role="menuitem" className="w-full flex items-center gap-sm px-md py-sm font-body text-body-md text-light-danger hover:bg-light-surface-muted text-left">
                <LogOut className="w-base h-base" aria-hidden="true" /><span>Sign out</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Sidebar({ admin, devicesCount, alertsCount, liveDeviceId, liveToday, searchIndex }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  useEffect(() => { setDrawer(false); }, [pathname]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (/^\/devices\/[^/]+\/live$/.test(pathname)) return null; // the live viewer is full screen with its own bar

  const body = (
    <SidebarBody admin={admin} devicesCount={devicesCount} alertsCount={alertsCount} liveDeviceId={liveDeviceId} liveToday={liveToday}
      pathname={pathname} onSearch={() => { setDrawer(false); setSearch(true); }} />
  );
  return (
    <>
      {/* Desktop */}
      <aside aria-label="Sidebar" className="hidden md:block sticky top-0 h-screen w-[248px] shrink-0 bg-[#F9FAFB] border-r border-light-border no-print">
        {body}
      </aside>
      {/* Mobile top bar + drawer */}
      <header className="md:hidden sticky top-0 z-30 h-14 flex items-center gap-sm px-base bg-light-surface border-b border-light-border no-print">
        <button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation menu"
          className="inline-flex items-center justify-center w-2xl h-2xl rounded text-light-text-muted hover:bg-light-surface-muted">
          <Menu className="w-lg h-lg" aria-hidden="true" />
        </button>
        <Image src="/logo.png" alt="" width={24} height={24} className="w-xl h-xl object-contain" />
        <span className="font-title text-title-md text-light-text">Samarveer Monitoring</span>
        <button type="button" onClick={() => setSearch(true)} aria-label="Search" className="ml-auto inline-flex items-center justify-center w-2xl h-2xl rounded text-light-text-muted hover:bg-light-surface-muted">
          <Search className="w-base h-base" aria-hidden="true" />
        </button>
      </header>
      {drawer && (
        <div className="md:hidden fixed inset-0 z-50 bg-black/30" onMouseDown={() => setDrawer(false)}>
          <aside aria-label="Sidebar" onMouseDown={(e) => e.stopPropagation()} className="absolute inset-y-0 left-0 w-[264px] max-w-[85vw] bg-[#F9FAFB] border-r border-light-border">
            <button type="button" onClick={() => setDrawer(false)} aria-label="Close navigation menu"
              className="absolute top-md right-md inline-flex items-center justify-center w-2xl h-2xl rounded text-light-text-muted hover:bg-light-surface-muted">
              <X className="w-lg h-lg" aria-hidden="true" />
            </button>
            {body}
          </aside>
        </div>
      )}
      <SearchPalette open={search} onClose={() => setSearch(false)} index={searchIndex} />
    </>
  );
}
