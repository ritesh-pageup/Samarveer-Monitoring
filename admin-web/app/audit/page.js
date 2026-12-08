import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { listAudit } from '@monitoring/core';
import { pool } from '@/lib/server';
import { auditView } from '@/lib/audit';
import AuditTable from '@/components/AuditTable';

export const dynamic = 'force-dynamic';

// Audit log (all devices), from the user menu (design: UI-example GlobalAuditView.tsx).
export default async function AuditPage() {
  const rows = (await listAudit(pool, { limit: 1000 })).map(auditView);
  return (
    <main className="flex-1 w-full max-w-[1600px] mx-auto px-base md:px-xl py-xl flex flex-col gap-base">
      <div>
        <Link href="/" className="inline-flex items-center gap-xs font-label text-label-md text-light-text-muted hover:text-light-primary mb-xs">
          <ChevronLeft className="w-base h-base" aria-hidden="true" /><span>Back to Dashboard</span>
        </Link>
        <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-text">Audit log (all devices)</h1>
        <p className="font-body text-body-md text-light-text-muted">Admin actions, assignments, live views, sign-ins and agent security events (latest 1,000).</p>
      </div>
      <AuditTable rows={rows} now={Date.now()} showDevice emptyText="No audit entries yet." />
    </main>
  );
}
