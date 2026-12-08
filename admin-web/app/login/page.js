import { redirect } from 'next/navigation';
import { AlertCircle, Monitor } from 'lucide-react';
import { PasswordInput, SubmitButton } from './fields';
import { audit } from '@monitoring/core';
import { pool } from '@/lib/server';
import { verifySamarveerLogin } from '@/lib/samarveer';
import { clientIp, getAdmin, startSession } from '@/lib/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Monitoring Admin' };

// Simple in-memory brake on password guessing: 10 failed tries per IP + username per 15 minutes.
const attempts = (globalThis.__monLoginAttempts ??= new Map());
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 10;

const safeNext = (v) => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : '/');

async function login(formData) {
  'use server';
  const username = String(formData.get('username') || '').trim();
  const password = String(formData.get('password') || '');
  const next = safeNext(formData.get('next'));
  const back = (error) => redirect(`/login?${new URLSearchParams({ error, ...(next !== '/' ? { next } : {}) })}`);
  if (!username || !password) back('Enter your username and password');

  const ip = await clientIp();
  const key = `${ip}|${username.toLowerCase()}`;
  const a = attempts.get(key);
  if (a && a.until > Date.now() && a.fails >= MAX_FAILS) back('Too many attempts. Wait 15 minutes and try again.');

  const result = await verifySamarveerLogin(username, password);
  if (!result.ok) {
    const cur = a && a.until > Date.now() ? a : { fails: 0, until: Date.now() + WINDOW_MS };
    cur.fails += 1;
    attempts.set(key, cur);
    await audit(pool, { username, ip }, 'login_failed', { details: { reason: result.message } }).catch(() => {});
    back(result.message);
  }
  attempts.delete(key);
  await startSession(result.admin);
  await audit(pool, { ...result.admin, ip }, 'login', { details: { role: result.admin.role } });
  redirect(next);
}

export default async function LoginPage({ searchParams }) {
  if (await getAdmin()) redirect('/');
  const sp = await searchParams;
  const error = typeof sp.error === 'string' ? sp.error : '';
  const input = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none focus:ring-1 focus:ring-light-primary';
  return (
    <main className="flex-1 flex items-center justify-center p-base">
      <form action={login} className="w-full max-w-[400px] bg-light-surface border border-light-border rounded-lg shadow-[0_12px_32px_rgba(16,24,40,0.08)] p-xl flex flex-col gap-base">
        <div className="flex items-center gap-sm">
          <span className="w-xl h-xl rounded-sm bg-light-primary text-light-on-primary inline-flex items-center justify-center"><Monitor className="w-base h-base" aria-hidden="true" /></span>
          <span className="font-title text-title-md text-light-text">Monitoring</span>
        </div>
        <div>
          <h1 className="font-display text-display-lg-mobile text-light-text">Sign in</h1>
          <p className="font-body text-body-md text-light-text-muted">Use your Samarveer HRMS admin account</p>
        </div>
        {error && (
          <p role="alert" className="flex items-center gap-sm rounded-md bg-status-offline-bg px-md py-sm font-body text-body-md text-status-offline-text">
            <AlertCircle className="w-base h-base shrink-0" aria-hidden="true" />{error}
          </p>
        )}
        <input type="hidden" name="next" value={safeNext(sp.next)} />
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-sm text-light-text-muted">Username</span>
          <input name="username" autoComplete="username" required autoFocus className={input} />
        </label>
        <label className="flex flex-col gap-xs">
          <span className="font-label text-label-sm text-light-text-muted">Password</span>
          <PasswordInput className={input} />
        </label>
        <SubmitButton />
      </form>
    </main>
  );
}
