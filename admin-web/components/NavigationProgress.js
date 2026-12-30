'use client';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

// A thin bar at the top while the next page loads. loading.js covers going to another page; this also covers what it
// can't: a change of tab, filter, period or page number only changes the query string, which keeps the current page on
// screen until the new one is ready. Starts on an in-app link click (any <a>/<Link>) or startNavigationProgress()
// (useNavRouter's push / replace), ends when the URL changes. Shown only after 120 ms, so instant navigations don't
// flash; gives up after 15 s.

const EVENT = 'samarveer:navigation-start';

/** Start the bar for a navigation done in code. Ignored when `href` is the current page. */
export function startNavigationProgress(href) {
  if (typeof window === 'undefined') return;
  if (href !== undefined) {
    try {
      const u = new URL(String(href), window.location.href);
      if (u.origin !== window.location.origin || (u.pathname === window.location.pathname && u.search === window.location.search)) return;
    } catch { return; }
  }
  window.dispatchEvent(new Event(EVENT));
}

export default function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const [pct, setPct] = useState(0);
  const [visible, setVisible] = useState(false);
  const t = useRef({ active: false, show: null, trickle: null, hide: null, giveUp: null });

  const clear = () => {
    const x = t.current;
    clearTimeout(x.show); clearInterval(x.trickle); clearTimeout(x.giveUp); clearTimeout(x.hide);
  };
  const finish = useCallback(() => {
    const x = t.current;
    if (!x.active) return;
    x.active = false;
    clear();
    setPct(100);
    x.hide = setTimeout(() => { setVisible(false); setPct(0); }, 250);
  }, []);
  const start = useCallback(() => {
    const x = t.current;
    if (x.active) return;
    clear();
    x.active = true;
    setPct(8);
    x.show = setTimeout(() => setVisible(true), 120);
    x.trickle = setInterval(() => setPct((p) => p + (90 - p) * 0.08), 250);
    x.giveUp = setTimeout(finish, 15000);
  }, [finish]);

  // The URL changed: the new page (or the new query) is on screen.
  useEffect(() => { finish(); }, [pathname, search, finish]);

  useEffect(() => {
    const onClick = (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      let u;
      try { u = new URL(a.href, window.location.href); } catch { return; }
      if (u.origin !== window.location.origin) return;
      if (u.pathname === window.location.pathname && u.search === window.location.search) return; // same page / #hash
      if (u.pathname.startsWith('/api/')) return; // downloads (Excel export) don't navigate
      start();
    };
    // Capture phase: Next's <Link> cancels the click (preventDefault) before it would bubble up here.
    document.addEventListener('click', onClick, true);
    window.addEventListener(EVENT, start);
    window.addEventListener('popstate', start);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener(EVENT, start);
      window.removeEventListener('popstate', start);
      clear();
    };
  }, [start]);

  return (
    <div aria-hidden="true" className={`fixed top-0 left-0 right-0 z-[100] h-[3px] pointer-events-none transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}>
      <div className="h-full bg-light-primary shadow-[0_0_8px_rgba(47,91,234,0.55)] transition-[width] duration-200 ease-out" style={{ width: `${pct}%` }} />
    </div>
  );
}
