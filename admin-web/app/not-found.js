import Link from 'next/link';
import { SearchX } from 'lucide-react';

export const metadata = { title: 'Page not found · Samarveer Monitoring' };

// Shown for unknown addresses (and notFound() in pages), inside the app's layout: the sidebar stays when signed in.
export default function NotFound() {
  return (
    <main className="flex-1 flex items-center justify-center p-xl">
      <div className="max-w-[440px] w-full bg-light-surface border border-light-border rounded-lg p-xl flex flex-col items-center text-center gap-base">
        <SearchX className="w-2xl h-2xl text-light-text-muted" aria-hidden="true" />
        <div className="flex flex-col gap-xs">
          <h1 className="font-title text-title-md text-light-text">Page not found</h1>
          <p className="font-body text-body-md text-light-text-muted">
            This address doesn&apos;t exist, or the person, PC or report it pointed to has been removed or archived.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-sm">
          <Link href="/" className="px-base py-sm rounded-md bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-90">Go to the Dashboard</Link>
          <Link href="/devices" className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">Devices</Link>
          <Link href="/people" className="px-base py-sm rounded-md border border-light-border bg-light-surface font-label text-label-md text-light-text hover:bg-light-surface-muted">People</Link>
        </div>
      </div>
    </main>
  );
}
