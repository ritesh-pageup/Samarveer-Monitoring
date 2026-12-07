import Link from 'next/link';
import { getAdmin } from '@/lib/session';
import { logoutAction } from './actions';
import './globals.css';

export const metadata = { title: 'Monitoring Admin' };

export default async function RootLayout({ children }) {
  const admin = await getAdmin().catch(() => null);
  return (
    <html lang="en">
      <body>
        {admin && (
          <nav className="topnav">
            <strong>Monitoring</strong>
            <Link href="/">Dashboard</Link>
            <Link href="/devices">Devices</Link>
            <Link href="/activity">Activity</Link>
            <Link href="/screenshots">Screenshots</Link>
            <Link href="/reports">Reports</Link>
            <Link href="/live">Live</Link>
            <Link href="/audit">Audit</Link>
            <span className="spacer" />
            <span className="muted">{admin.name} · {admin.role}</span>
            <form action={logoutAction}><button type="submit" className="linkish">Sign out</button></form>
          </nav>
        )}
        {children}
      </body>
    </html>
  );
}
