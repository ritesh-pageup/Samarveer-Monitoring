import { NextResponse } from 'next/server';

// Every panel page needs a signed-in admin (Samarveer login, see app/login). Not covered:
// /api/agent/* (agents authenticate with the enrollment key / device token), /api/health, /login itself, and
// top-level .png files from public/ (logo + icons, needed on the login page). Only root-level: /devices/x.png still needs a session.
export const config = { matcher: ['/((?!api/agent/|api/health|login|_next/static|_next/image|favicon.ico|[^/]+\\.png$).*)'] };

const COOKIE = 'mon_session';
const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function validSession(raw, secret) {
  if (!raw || !secret || secret.length < 32) return false;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(sig), new TextEncoder().encode(payload));
  } catch {
    return false;
  }
  if (!ok) return false;
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(payload))).exp > Date.now();
  } catch {
    return false;
  }
}

export async function middleware(request) {
  if (await validSession(request.cookies.get(COOKIE)?.value, process.env.SESSION_SECRET)) return NextResponse.next();
  const url = request.nextUrl.clone();
  const next = url.pathname + url.search;
  url.pathname = '/login';
  url.search = next && next !== '/' ? `?next=${encodeURIComponent(next)}` : '';
  return NextResponse.redirect(url);
}
