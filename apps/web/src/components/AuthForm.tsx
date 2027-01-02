'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: '', email: '', password: '', birthMonth: '', birthYear: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ consent: 'ok' | 'parent' | 'school' }>(
        `/api/auth/${mode}`,
        mode === 'login'
          ? { email: form.email, password: form.password }
          : { name: form.name, email: form.email, password: form.password, birthMonth: Number(form.birthMonth), birthYear: Number(form.birthYear) },
      );
      router.push(res.consent !== 'ok' ? '/consent' : mode === 'register' ? '/onboarding' : '/learn');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <form onSubmit={submit} className="card space-y-4 p-6">
        <h1 className="text-xl font-bold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
        {mode === 'register' && (
          <label className="block space-y-1 text-sm">
            <span>Name</span>
            <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
        )}
        <label className="block space-y-1 text-sm">
          <span>Email</span>
          <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Password</span>
          <input
            className="input"
            type="password"
            required
            minLength={mode === 'register' ? 8 : 1}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        {mode === 'register' && (
          <fieldset className="space-y-1 text-sm">
            <legend>Date of birth</legend>
            <div className="flex gap-2">
              <select className="input" aria-label="Birth month" required value={form.birthMonth} onChange={(e) => setForm({ ...form, birthMonth: e.target.value })}>
                <option value="">Month</option>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>{m}</option>
                ))}
              </select>
              <input
                className="input"
                aria-label="Birth year"
                placeholder="Year"
                inputMode="numeric"
                required
                pattern="(19|20)[0-9]{2}"
                value={form.birthYear}
                onChange={(e) => setForm({ ...form, birthYear: e.target.value })}
              />
            </div>
            <span className="muted block">
              Under 16? A parent or your school approves your account first. <Link className="underline" href="/privacy">How we use your data</Link>
            </span>
          </fieldset>
        )}
        {error && <p className="text-sm" style={{ color: 'var(--bad)' }}>{error}</p>}
        {mode === 'login' && (
          <p className="text-sm">
            <Link className="underline" href="/forgot-password">Forgot your password?</Link>
          </p>
        )}
        {mode === 'register' && (
          <p className="muted text-sm">
            By creating an account you agree to the <Link className="underline" href="/terms">terms of service</Link> and confirm you’ve read{' '}
            <Link className="underline" href="/privacy">how we use your data</Link>.
          </p>
        )}
        <button className="btn btn-primary w-full" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
        <p className="muted text-center text-sm">
          {mode === 'login' ? (
            <>New here? <Link className="underline" href="/register">Create an account</Link></>
          ) : (
            <>Already have an account? <Link className="underline" href="/login">Sign in</Link></>
          )}
        </p>
      </form>
    </main>
  );
}
