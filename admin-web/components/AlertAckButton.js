'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { acknowledgeAlertAction } from '@/app/actions';
import { toast } from './Toaster';

export default function AlertAckButton({ alertId, className = '' }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending}
      onClick={() => start(async () => { const r = await acknowledgeAlertAction(alertId); toast(r.message, r.ok ? 'info' : 'error'); router.refresh(); })}
      className={`px-md py-xs rounded bg-light-surface border border-light-border font-label text-label-sm text-light-text hover:bg-light-surface-muted transition-colors duration-150 disabled:opacity-50 shrink-0 ${className}`}>
      {pending ? 'Acknowledging…' : 'Acknowledge'}
    </button>
  );
}
