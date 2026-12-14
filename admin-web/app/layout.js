import { Inter, JetBrains_Mono } from 'next/font/google';
import { activeLiveSession, listAlerts } from '@monitoring/core';
import { pool } from '@/lib/server';
import { getAdmin } from '@/lib/session';
import { fmtTime, initials } from '@/lib/format';
import TopNav from '@/components/TopNav';
import Toaster from '@/components/Toaster';
import './globals.css';

// Fonts are downloaded at build time and served by the app itself (the CSP allows only same-origin fonts).
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata = { title: 'Samarveer Monitoring', icons: { icon: '/icon.png', apple: '/apple-icon.png' } };

const ROLE = { superadmin: 'HRMS superadmin', admin: 'HRMS admin' };

export default async function RootLayout({ children }) {
  const admin = await getAdmin().catch(() => null);
  let nav = null;
  if (admin) {
    const [alerts, live] = await Promise.all([
      listAlerts(pool, { needsAttention: true, limit: 20 }).catch(() => []),
      activeLiveSession(pool).catch(() => null),
    ]);
    nav = {
      admin: { name: admin.name, role: ROLE[admin.role] ?? admin.role, initials: initials(admin.name) },
      alerts: alerts.map((a) => ({ id: a.id, deviceId: a.device_id, pcName: a.machine_name, time: fmtTime(a.raised_at), message: a.message })),
      liveDeviceId: live?.device_id ?? null,
    };
  }
  return (
    // suppressHydrationWarning: browser extensions (e.g. Grammarly) add attributes to <html>/<body> before React
    // hydrates. It applies to these two elements' own attributes only, not to anything inside them.
    <html lang="en" className={`${inter.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-screen flex flex-col bg-light-bg text-light-text font-body antialiased" suppressHydrationWarning>
        {nav && <TopNav {...nav} />}
        {children}
        <Toaster />
      </body>
    </html>
  );
}
