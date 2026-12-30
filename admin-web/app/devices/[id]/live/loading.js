import { Loader2 } from 'lucide-react';

// Full-screen live view (dark, no sidebar): a dark placeholder, not the light page skeleton.
export default function Loading() {
  return (
    <div className="min-h-screen flex flex-col bg-dark-bg text-dark-text" aria-busy="true">
      <div className="h-14 border-b border-dark-border bg-dark-surface" />
      <main className="flex-1 flex items-center justify-center p-base md:p-xl">
        <div className="w-full max-w-6xl aspect-[16/10] bg-dark-surface border border-dark-border rounded-md flex flex-col items-center justify-center gap-base">
          <Loader2 className="w-2xl h-2xl text-dark-text-muted animate-spin" aria-hidden="true" />
          <p className="font-body text-body-md text-dark-text-muted" role="status">Opening live view…</p>
        </div>
      </main>
    </div>
  );
}
