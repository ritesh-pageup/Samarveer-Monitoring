import { redirect } from 'next/navigation';
import { LoginForm } from './fields';
import { audit } from '@monitoring/core';
import { pool } from '@/lib/server';
import { verifySamarveerLogin } from '@/lib/samarveer';
import { clientIp, getAdmin, startSession } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Samarveer Monitoring' };

// Simple in-memory brake on password guessing: 10 failed tries per IP + username per 15 minutes.
const attempts = (globalThis.__monLoginAttempts ??= new Map());
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 10;

const safeNext = (v) => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : '/');

// useActionState: an error comes back to the form (never in the URL) and the username stays filled in.
async function login(_prev, formData) {
  'use server';
  const username = String(formData.get('username') || '').trim();
  const password = String(formData.get('password') || '');
  const next = safeNext(formData.get('next'));
  const back = (error) => ({ error, username });
  if (!username || !password) return back('Enter your username and password.');

  const ip = await clientIp();
  const key = `${ip}|${username.toLowerCase()}`;
  const a = attempts.get(key);
  if (a && a.until > Date.now() && a.fails >= MAX_FAILS) return back('Too many attempts. Wait 15 minutes and try again.');

  const result = await verifySamarveerLogin(username, password);
  if (!result.ok) {
    const cur = a && a.until > Date.now() ? a : { fails: 0, until: Date.now() + WINDOW_MS };
    cur.fails += 1;
    attempts.set(key, cur);
    await audit(pool, { username, ip }, 'login_failed', { details: { reason: result.message } }).catch(() => {});
    return back(result.message);
  }
  attempts.delete(key);
  await startSession(result.admin);
  await audit(pool, { ...result.admin, ip }, 'login', { details: { role: result.admin.role } });
  redirect(next);
}

export default async function LoginPage({ searchParams }) {
  if (await getAdmin()) redirect('/');
  const sp = await searchParams;
  return (
    <main className="flex-1 flex items-center justify-center p-base">
      <LoginForm action={login} next={safeNext(sp.next)} />
    </main>
  );
}
