'use client';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { startNavigationProgress } from '@/components/NavigationProgress';

/**
 * useRouter() whose push / replace also start the top progress bar (filters, period pickers, tabs, paging that
 * navigate in code). refresh() stays silent: the 30 s auto refresh shouldn't flash a bar.
 */
export function useNavRouter() {
  const r = useRouter();
  return useMemo(() => ({
    back: () => { startNavigationProgress(); r.back(); },
    forward: () => r.forward(),
    refresh: () => r.refresh(),
    prefetch: (href, opts) => r.prefetch(href, opts),
    push: (href, opts) => { startNavigationProgress(href); r.push(href, opts); },
    replace: (href, opts) => { startNavigationProgress(href); r.replace(href, opts); },
  }), [r]);
}
