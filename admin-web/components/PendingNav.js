'use client';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useOptimistic, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { startNavigationProgress } from './NavigationProgress';

// Instant feedback for in-page navigation (status tabs, filters, sort, paging) that only changes the query string:
// Next.js keeps the old page until the server's answer arrives and shows no loading.js for it. Wrapped in a React
// transition, the clicked tab turns active at once (useOptimistic) and the list dims with a spinner until the new
// list is on screen. The URL still changes, so links, Back and reload work as before.

const Ctx = createContext(null);

export function PendingNavProvider({ children }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = useCallback((href) => {
    startNavigationProgress(href);
    startTransition(() => router.push(href, { scroll: false }));
  }, [router]);
  // Hovering a tab starts loading it, so the click often finds the answer ready.
  const prefetch = useCallback((href) => { try { router.prefetch(href); } catch { /* best effort */ } }, [router]);
  return <Ctx.Provider value={{ pending, navigate, startTransition, prefetch }}>{children}</Ctx.Provider>;
}

/** { pending, navigate(href) } of the nearest PendingNavProvider, or null outside one. */
export function usePendingNav() {
  return useContext(Ctx);
}

/** Dims its content (and blocks double clicks) while a navigation started with navigate() is loading. */
export function PendingRegion({ children, className = '' }) {
  const nav = useContext(Ctx);
  const pending = !!nav?.pending;
  return (
    <div className={`relative ${className}`} aria-busy={pending || undefined}>
      <div className={`transition-opacity duration-150 ${pending ? 'opacity-50 pointer-events-none' : ''}`}>{children}</div>
      {pending && (
        <span className="absolute left-1/2 top-xl -translate-x-1/2 inline-flex items-center gap-sm px-md py-xs rounded-full bg-light-surface border border-light-border shadow-[0_4px_12px_rgba(16,24,40,0.12)] font-label text-label-md text-light-text" role="status">
          <Loader2 className="w-base h-base animate-spin text-light-primary" aria-hidden="true" />Loading…
        </span>
      )}
    </div>
  );
}

const plainClick = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * Segmented tabs that switch at once: items [{ key, label, count, icon, href }], active = the current key.
 * Real links (open in a new tab works); a plain click navigates in a transition with the clicked tab shown active.
 */
export function NavTabs({ items, active, label }) {
  const nav = useContext(Ctx);
  const [shown, setShown] = useOptimistic(active);
  return (
    <nav aria-label={label} className="inline-flex flex-wrap rounded-lg bg-light-surface-muted border border-light-border p-[3px]">
      {items.map((t) => {
        const on = shown === t.key;
        return (
          <a key={t.key || 'all'} href={t.href} aria-current={on ? 'page' : undefined}
            onClick={(e) => {
              if (!nav || !plainClick(e)) return;
              e.preventDefault();
              if (t.key === shown) return;
              nav.startTransition(() => setShown(t.key));
              nav.navigate(t.href);
            }}
            onMouseEnter={() => nav && nav.prefetch?.(t.href)}
            className={`inline-flex items-center gap-xs px-md py-xs rounded-md font-label text-label-md transition-colors duration-100 ${on ? 'bg-light-surface text-light-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]' : 'text-light-text-muted hover:text-light-text'}`}>
            {t.icon}{t.label}<span className="text-light-text-muted font-normal tabular-nums">{t.count}</span>
          </a>
        );
      })}
    </nav>
  );
}
