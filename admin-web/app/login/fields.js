'use client';
import Image from 'next/image';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';

const input = 'rounded-md bg-light-surface border border-light-border px-md py-sm font-body text-body-md text-light-text focus:border-light-primary focus:outline-none focus:ring-1 focus:ring-light-primary';

/**
 * Sign-in form. The server action returns { error, username } on failure (shown here, never put in the URL, the
 * username kept); on success it redirects.
 */
export function LoginForm({ action, next }) {
  const [state, formAction] = useActionState(action, { error: '', username: '' });
  return (
    <form action={formAction} noValidate aria-describedby={state.error ? 'login-error' : undefined}
      className="w-full max-w-[400px] bg-light-surface border border-light-border rounded-lg shadow-[0_12px_32px_rgba(16,24,40,0.08)] p-xl flex flex-col gap-base">
      <div className="flex items-center gap-sm">
        <Image src="/logo.png" alt="" width={32} height={32} priority className="w-2xl h-2xl object-contain" />
        <span className="font-title text-title-md text-light-text">Samarveer Monitoring</span>
      </div>
      <div>
        <h1 className="font-display text-display-lg-mobile text-light-text">Sign in</h1>
        <p className="font-body text-body-md text-light-text-muted">Use your Samarveer HRMS admin account</p>
      </div>
      {state.error && (
        <p id="login-error" role="alert" className="flex items-center gap-sm rounded-md bg-status-offline-bg px-md py-sm font-body text-body-md text-status-offline-text">
          <AlertCircle className="w-base h-base shrink-0" aria-hidden="true" />{state.error}
        </p>
      )}
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-sm text-light-text-muted">Username</span>
        {/* key: a failed attempt re-mounts the field with the username kept */}
        <input key={state.username} name="username" autoComplete="username" defaultValue={state.username} autoFocus={!state.username}
          autoCapitalize="none" spellCheck={false} className={input} />
      </label>
      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-sm text-light-text-muted">Password</span>
        <PasswordInput autoFocus={!!state.username} />
      </label>
      <SubmitButton />
      <p className="font-body text-body-sm text-light-text-muted">
        Forgot your password? Reset it in Samarveer HRMS, or ask your HRMS administrator. The username is case-sensitive.
      </p>
    </form>
  );
}

export function PasswordInput({ autoFocus }) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e) => setCaps(!!e.getModifierState?.('CapsLock'));
  return (
    <>
      <span className="relative">
        <input name="password" type={show ? 'text' : 'password'} autoComplete="current-password" autoFocus={autoFocus}
          onKeyDown={checkCaps} onKeyUp={checkCaps} onBlur={() => setCaps(false)} aria-describedby={caps ? 'caps-warning' : undefined}
          className={`${input} w-full pr-3xl`} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
          className="absolute right-sm top-1/2 -translate-y-1/2 p-xs text-light-text-muted hover:text-light-text">
          {show ? <EyeOff className="w-base h-base" aria-hidden="true" /> : <Eye className="w-base h-base" aria-hidden="true" />}
        </button>
      </span>
      {caps && <span id="caps-warning" className="font-body text-body-sm text-status-idle-text">Caps Lock is on</span>}
    </>
  );
}

export function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
      className="inline-flex items-center justify-center gap-sm w-full px-base py-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-70">
      {pending && <Loader2 className="w-base h-base animate-spin" aria-hidden="true" />}
      {pending ? 'Signing in…' : 'Sign in'}
    </button>
  );
}
