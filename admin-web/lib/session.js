import 'server-only';
import crypto from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';

// Signed session cookie: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload part, SESSION_SECRET)).
// middleware.js verifies the same format with Web Crypto (edge runtime).
export const COOKIE = 'mon_session';
const TTL_HOURS = Number(process.env.SESSION_HOURS || 12);

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new Error('SESSION_SECRET must be set (at least 32 characters)');
  return s;
}

const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest('base64url');

/** @param {{ employeeId: string, username: string, name: string, role: string }} admin */
export async function startSession(admin) {
  const payload = Buffer.from(JSON.stringify({ ...admin, exp: Date.now() + TTL_HOURS * 3600 * 1000 })).toString('base64url');
  (await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.SESSION_COOKIE_SECURE !== 'false',
    path: '/',
    maxAge: TTL_HOURS * 3600,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

/** The signed-in admin, or null. */
export async function getAdmin() {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

/** For server actions / pages: the admin as an audit actor, or redirect to /login. */
export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  return { ...admin, ip: await clientIp() };
}

export async function clientIp() {
  const h = await headers();
  const raw = (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || '';
  // Some proxies (e.g. Azure App Service) send "ip:port" or "[ipv6]:port": keep the address only.
  const ip = raw.replace(/^\[([^\]]+)\](:\d+)?$/, '$1').replace(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/, '$1');
  return ip || null;
}
