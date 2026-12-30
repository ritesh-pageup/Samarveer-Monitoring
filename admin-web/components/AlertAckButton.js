'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { acknowledgeAlertAction } from '@/app/actions';
import { toast } from './Toaster';

const LOOKS = {
  button: 'px-md py-xs rounded bg-light-surface border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted',
  link: 'font-label text-label-md text-light-primary hover:underline',
  dark: 'px-md py-sm rounded-md bg-light-text text-light-surface font-label text-label-md hover:opacity-90',
};

/** label: what is being acknowledged, for screen readers (several Acknowledge buttons on one page). */
export default function AlertAckButton({ alertId, className = '', look = 'button', label }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [, startRefresh] = useTransition(); // the page refresh runs in the background, it doesn't keep this busy
  return (
    <button type="button" disabled={pending} aria-label={label ? `Acknowledge: ${label}` : undefined}
      onClick={async () => {
        setPending(true);
        try {
          const r = await acknowledgeAlertAction(alertId);
          toast(r.message, r.ok ? 'info' : 'error');
          if (r.ok) startRefresh(() => router.refresh());
        } catch { toast('Could not acknowledge the alert. Try again.', 'error'); } finally { setPending(false); }
      }}
      className={`${LOOKS[look] ?? LOOKS.button} transition-colors duration-150 disabled:opacity-50 shrink-0 ${className}`}>
      {pending ? 'Acknowledging…' : 'Acknowledge'}
    </button>
  );
}
