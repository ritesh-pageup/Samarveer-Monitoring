'use client';
import { useEffect, useState } from 'react';

/** Show a toast from any client component: toast('Saved') / toast('Failed', 'error'). */
export function toast(message, kind = 'info') {
  window.dispatchEvent(new CustomEvent('mon-toast', { detail: { message, kind } }));
}

/** Bottom-right toast (design: App.tsx). One at a time, 3.2 s. */
export default function Toaster() {
  const [t, setT] = useState(null);
  useEffect(() => {
    let timer;
    const on = (e) => {
      setT(e.detail);
      clearTimeout(timer);
      timer = setTimeout(() => setT(null), 3200);
    };
    window.addEventListener('mon-toast', on);
    return () => { window.removeEventListener('mon-toast', on); clearTimeout(timer); };
  }, []);
  if (!t) return null;
  return (
    <div role="status" aria-live="polite"
      className={`fixed bottom-xl right-xl z-50 px-base py-md rounded-md shadow-[0_12px_32px_rgba(16,24,40,0.18)] font-label text-label-md no-print ${
        t.kind === 'error' ? 'bg-light-danger text-light-on-danger' : 'bg-light-text text-light-surface'}`}>
      {t.message}
    </div>
  );
}
