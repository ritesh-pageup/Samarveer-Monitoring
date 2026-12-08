'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { RefreshCw } from 'lucide-react';

export default function RefreshButton({ label = 'Refresh' }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" onClick={() => start(() => router.refresh())} aria-label={label}
      className="inline-flex items-center justify-center w-2xl h-2xl rounded bg-light-surface border border-light-border text-light-text-muted hover:bg-light-surface-muted hover:text-light-text transition-colors duration-150">
      <RefreshCw className={`w-base h-base ${pending ? 'animate-spin' : ''}`} aria-hidden="true" />
    </button>
  );
}
