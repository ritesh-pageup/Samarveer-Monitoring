'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { acknowledgeAlertAction } from '@/app/actions';
import { toast } from './Toaster';

const LOOKS = {
  button: 'px-md py-xs rounded bg-light-surface border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted',
  link: 'font-label text-label-md text-light-primary hover:underline',
  dark: 'px-md py-sm rounded-md bg-light-text text-light-surface font-label text-label-md hover:opacity-90',
};

export default function AlertAckButton({ alertId, className = '', look = 'button' }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending}
      onClick={() => start(async () => { const r = await acknowledgeAlertAction(alertId); toast(r.message, r.ok ? 'info' : 'error'); router.refresh(); })}
      className={`${LOOKS[look] ?? LOOKS.button} transition-colors duration-150 disabled:opacity-50 shrink-0 ${className}`}>
      {pending ? 'Acknowledging…' : 'Acknowledge'}
    </button>
  );
}
