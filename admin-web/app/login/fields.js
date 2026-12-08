'use client';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';

export function PasswordInput({ className }) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative">
      <input name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required className={`${className} w-full pr-3xl`} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-sm top-1/2 -translate-y-1/2 p-xs text-light-text-muted hover:text-light-text">
        {show ? <EyeOff className="w-base h-base" aria-hidden="true" /> : <Eye className="w-base h-base" aria-hidden="true" />}
      </button>
    </span>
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
