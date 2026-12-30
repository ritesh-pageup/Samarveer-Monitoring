import { Inter, JetBrains_Mono } from 'next/font/google';
import { activeLiveSession, liveSettings, liveUsageToday, openAlertsCount, refreshSettings, searchIndex } from '@monitoring/core';
import { pool } from '@/lib/server';
import { getAdmin } from '@/lib/session';
import { initials } from '@/lib/format';
import { Suspense } from 'react';
import NavigationProgress from '@/components/NavigationProgress';
import Sidebar from '@/components/Sidebar';
import Toaster from '@/components/Toaster';
import './globals.css';

// Fonts are downloaded at build time and served by the app itself (the CSP allows only same-origin fonts).
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata = { title: 'Samarveer Monitoring', icons: { icon: '/icon.png', apple: '/apple-icon.png' } };

const ROLE = { superadmin: 'Super administrator', admin: 'Administrator' };

export default async function RootLayout({ children }) {
  const admin = await getAdmin().catch(() => null);
  let nav = null;
  if (admin) {
    await refreshSettings(pool).catch(() => {});
    const [alerts, live, pcs, liveUsed] = await Promise.all([
      openAlertsCount(pool).catch(() => 0),
      activeLiveSession(pool).catch(() => null),
      searchIndex(pool).catch(() => []),
      liveUsageToday(pool).catch(() => 0),
    ]);
    nav = {
      admin: { name: admin.name, role: ROLE[admin.role] ?? admin.role, initials: initials(admin.name) },
      alertsCount: alerts,
      devicesCount: pcs.length,
      liveDeviceId: live?.device_id ?? null,
      liveToday: { usedMin: Math.round(liveUsed / 60), capMin: Math.round(liveSettings().dailyCapSeconds / 60), enabled: liveSettings().liveEnabled },
      searchIndex: pcs.map((d) => ({ id: d.id, pcName: d.machine_name, employeeName: d.employee_name, employeeNo: d.employee_no, department: d.designation })),
    };
  }
  return (
    // suppressHydrationWarning: browser extensions (e.g. Grammarly) add attributes to <html>/<body> before React
    // hydrates. It applies to these two elements' own attributes only, not to anything inside them.
    <html lang="en" className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-screen flex flex-col bg-light-bg text-light-text font-body antialiased" suppressHydrationWarning>
        {/* Suspense: it reads the search params (needed for pages rendered without them) */}
        <Suspense fallback={null}><NavigationProgress /></Suspense>
        {nav ? (
          <div className="flex-1 flex flex-col md:flex-row">
            <Sidebar {...nav} />
            <div className="flex-1 min-w-0 flex flex-col">{children}</div>
          </div>
        ) : children}
        <Toaster />
      </body>
    </html>
  );
}
