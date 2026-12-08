'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Bell, ChevronDown, History, LogOut, Menu, Monitor, X } from 'lucide-react';
import { acknowledgeAlertAction, logoutAction } from '@/app/actions';
import { toast } from './Toaster';

// Global top bar (design: UI-example/src/components/TopNav.tsx): Dashboard · Devices · Reports, LIVE indicator,
// alerts bell, user menu (Audit log (all), Sign out), mobile drawer.
export default function TopNav({ admin, alerts, liveDeviceId }) {
  const pathname = usePathname();
  const router = useRouter();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [alertsMenuOpen, setAlertsMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [, startTransition] = useTransition();
  const userRef = useRef(null);
  const alertsRef = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (userRef.current && !userRef.current.contains(e.target)) setUserMenuOpen(false);
      if (alertsRef.current && !alertsRef.current.contains(e.target)) setAlertsMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  useEffect(() => { setMobileMenuOpen(false); }, [pathname]);

  const links = [
    { href: '/', label: 'Dashboard', active: pathname === '/' },
    { href: '/devices', label: 'Devices', active: pathname.startsWith('/devices') },
    { href: '/reports', label: 'Reports', active: pathname.startsWith('/reports') },
  ];

  if (/^\/devices\/[^/]+\/live$/.test(pathname)) return null; // the live viewer is full screen with its own bar

  const acknowledge = (id) => startTransition(async () => {
    const r = await acknowledgeAlertAction(id);
    toast(r.message, r.ok ? 'info' : 'error');
    router.refresh();
  });

  return (
    <header className="sticky top-0 z-30 bg-light-surface border-b border-light-border no-print">
      <div className="max-w-[1600px] mx-auto px-base md:px-xl h-14 flex items-center justify-between gap-base">
        <div className="flex items-center gap-2xl h-full">
          <div className="flex items-center gap-sm">
            <button type="button" onClick={() => setMobileMenuOpen((p) => !p)} aria-label="Open navigation menu"
              className="md:hidden inline-flex items-center justify-center w-2xl h-2xl rounded text-light-text-muted hover:bg-light-surface-muted hover:text-light-text">
              {mobileMenuOpen ? <X className="w-lg h-lg" aria-hidden="true" /> : <Menu className="w-lg h-lg" aria-hidden="true" />}
            </button>
            <Link href="/" className="flex items-center gap-sm rounded whitespace-nowrap shrink-0">
              <span className="w-xl h-xl rounded-sm bg-light-primary text-light-on-primary inline-flex items-center justify-center">
                <Monitor className="w-base h-base" aria-hidden="true" />
              </span>
              <span className="font-title text-title-md text-light-text">Monitoring</span>
            </Link>
          </div>
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-xs h-full">
            {links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={l.active ? 'page' : undefined}
                className={`inline-flex items-center px-md h-full border-b-2 font-label text-label-lg whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  l.active ? 'border-light-primary text-light-primary hover:bg-light-primary-soft'
                    : 'border-transparent text-light-text-muted hover:text-light-text hover:bg-light-surface-muted'}`}>
                {l.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-md shrink-0">
          {liveDeviceId && (
            <Link href={`/devices/${liveDeviceId}/live`} title="A live view is running"
              className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-status-live-bg text-status-live-text hover:opacity-90 whitespace-nowrap shrink-0">
              <span className="w-sm h-sm rounded-full bg-status-live-text animate-pulse" aria-hidden="true" />
              <span className="font-label text-label-sm">LIVE</span>
            </Link>
          )}

          <div className="relative" ref={alertsRef}>
            <button type="button" onClick={() => setAlertsMenuOpen((p) => !p)}
              aria-label={`${alerts.length} open alerts`} aria-expanded={alertsMenuOpen}
              className="relative inline-flex items-center justify-center w-2xl h-2xl rounded text-light-text-muted hover:bg-light-surface-muted hover:text-light-text transition-colors duration-150">
              <Bell className="w-base h-base" aria-hidden="true" />
              {alerts.length > 0 && (
                <span aria-hidden="true" className="absolute -top-xs -right-xs inline-flex items-center justify-center min-w-base h-base px-xs rounded-full bg-light-danger text-light-on-danger tabular-nums">
                  <span className="font-label text-label-sm">{alerts.length}</span>
                </span>
              )}
            </button>
            {alertsMenuOpen && (
              <div className="absolute right-0 mt-xs w-80 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] z-40 overflow-hidden">
                <div className="px-base py-sm border-b border-light-border">
                  <span className="font-title text-title-md text-light-text">Alerts ({alerts.length})</span>
                </div>
                {alerts.length === 0 ? (
                  <div className="p-base text-center font-body text-body-sm text-light-text-muted">No open alerts.</div>
                ) : (
                  <ul className="divide-y divide-light-border max-h-72 overflow-y-auto">
                    {alerts.map((a) => (
                      <li key={a.id} className="p-md flex flex-col gap-xs">
                        <div className="flex items-center justify-between gap-sm">
                          <Link href={`/devices/${a.deviceId}`} onClick={() => setAlertsMenuOpen(false)}
                            className="flex items-center gap-xs font-label text-label-md text-light-text hover:text-light-primary">
                            <span className="w-sm h-sm rounded-full bg-light-danger shrink-0" aria-hidden="true" />
                            <span>{a.pcName}</span>
                          </Link>
                          <span className="font-body text-body-sm text-light-text-muted tabular-nums">{a.time}</span>
                        </div>
                        <p className="font-body text-body-sm text-light-text-muted">{a.message}</p>
                        <div className="flex justify-end pt-xs">
                          <button type="button" onClick={() => acknowledge(a.id)}
                            className="px-sm py-xs rounded bg-light-surface border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted">
                            Acknowledge
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="relative" ref={userRef}>
            <button type="button" onClick={() => setUserMenuOpen((p) => !p)} aria-expanded={userMenuOpen} aria-haspopup="true"
              className="flex items-center gap-sm px-sm py-xs rounded hover:bg-light-surface-muted transition-colors duration-150">
              <span className="inline-flex items-center justify-center w-xl h-xl rounded-full bg-light-primary-soft text-light-on-primary-soft font-label text-label-sm shrink-0">
                {admin.initials}
              </span>
              <span className="hidden sm:flex flex-col items-start text-left">
                <span className="font-label text-label-md text-light-text leading-none whitespace-nowrap">{admin.name}</span>
                <span className="font-body text-body-sm text-light-text-muted whitespace-nowrap">{admin.role}</span>
              </span>
              <ChevronDown className="w-base h-base text-light-text-muted shrink-0" aria-hidden="true" />
            </button>
            {userMenuOpen && (
              <div className="absolute right-0 mt-xs w-48 bg-light-surface border border-light-border rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] py-xs z-40">
                <Link href="/audit" onClick={() => setUserMenuOpen(false)}
                  className="w-full flex items-center gap-sm px-md py-sm font-body text-body-md text-light-text hover:bg-light-surface-muted text-left">
                  <History className="w-base h-base text-light-text-muted" aria-hidden="true" />
                  <span>Audit log (all)</span>
                </Link>
                <div className="my-xs border-t border-light-border" />
                <form action={logoutAction}>
                  <button type="submit"
                    className="w-full flex items-center gap-sm px-md py-sm font-body text-body-md text-light-danger hover:bg-light-surface-muted text-left">
                    <LogOut className="w-base h-base" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav aria-label="Mobile navigation" className="md:hidden border-t border-light-border bg-light-surface px-base py-sm flex flex-col gap-xs">
          {links.map((l) => (
            <Link key={l.href} href={l.href}
              className={`px-md py-sm rounded text-left font-label text-label-lg ${l.active ? 'bg-light-primary-soft text-light-primary' : 'text-light-text-muted hover:bg-light-surface-muted'}`}>
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
