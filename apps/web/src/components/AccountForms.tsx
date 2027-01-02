'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

// Account forms (Phase J): forgot and reset password, confirm an email
// address, change the password, sign out other browsers, and (Phase J
// privacy) correct the name.

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setMsg(null);
    try {
      const ok = await fn();
      if (ok) setMsg({ ok: true, text: ok });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const note = msg && (
    <p className="text-sm" role="status" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>
      {msg.text}
    </p>
  );
  return { busy, run, note };
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <div className="card space-y-4 p-6">
        <h1 className="text-xl font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function ForgotPasswordForm() {
  const { busy, run, note } = useSubmit();
  const [email, setEmail] = useState('');
  return (
    <Card title="Reset your password">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api('/api/auth/password/forgot', { email });
            return 'If that address has an account, we’ve emailed it a link. It works for an hour.';
          });
        }}
      >
        <label className="block space-y-1 text-sm">
          <span>Email</span>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button className="btn btn-primary w-full" disabled={busy}>
          {busy ? 'Please wait…' : 'Email me a link'}
        </button>
        {note}
        <p className="muted text-center text-sm">
          <Link className="underline" href="/login">
            Back to sign in
          </Link>
        </p>
      </form>
    </Card>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const { busy, run, note } = useSubmit();
  const [password, setPassword] = useState('');
  return (
    <Card title="Choose a new password">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const res = await api<{ consent: string }>('/api/auth/password/reset', { token, password });
            router.push(res.consent !== 'ok' ? '/consent' : '/learn');
            router.refresh();
          });
        }}
      >
        <label className="block space-y-1 text-sm">
          <span>New password</span>
          <input className="input" type="password" required minLength={8} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <p className="muted text-sm">This signs you out everywhere else.</p>
        <button className="btn btn-primary w-full" disabled={busy}>
          {busy ? 'Please wait…' : 'Save and sign in'}
        </button>
        {note}
      </form>
    </Card>
  );
}

export function ConfirmEmail({ token }: { token: string }) {
  const { busy, run, note } = useSubmit();
  const [done, setDone] = useState(false);
  return (
    <Card title="Confirm your email address">
      {done ? (
        <p className="text-sm" role="status">
          Thanks, your email address is confirmed.{' '}
          <Link className="underline" href="/learn">
            Continue
          </Link>
        </p>
      ) : (
        <>
          <button
            className="btn btn-primary w-full"
            disabled={busy}
            onClick={async () => {
              if (await run(() => api('/api/auth/verify', { token }).then(() => undefined))) setDone(true);
            }}
          >
            {busy ? 'Please wait…' : 'Confirm my email'}
          </button>
          {note}
        </>
      )}
    </Card>
  );
}

export function ResendVerification({ label = 'Send the link again' }: { label?: string }) {
  const { busy, run, note } = useSubmit();
  return (
    <span className="space-y-1">
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        onClick={() => run(async () => `Sent to ${(await api<{ sentTo: string }>('/api/auth/verify/resend', {})).sentTo}.`)}
      >
        {busy ? 'Sending…' : label}
      </button>
      {note}
    </span>
  );
}

/** Correct the account's name (Phase J privacy). */
export function ChangeNameForm({ name }: { name: string }) {
  const router = useRouter();
  const { busy, run, note } = useSubmit();
  const [value, setValue] = useState(name);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await run(async () => {
          await api('/api/me', { name: value }, 'PATCH');
          router.refresh();
          return 'Name saved.';
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input className="input" aria-label="Your name" required maxLength={80} value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="btn btn-ghost" disabled={busy || value.trim() === name}>
          Save name
        </button>
      </div>
      {note}
    </form>
  );
}

export function ChangePasswordForm() {
  const { busy, run, note } = useSubmit();
  const [form, setForm] = useState({ current: '', next: '' });
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(async () => {
          const { signedOut } = await api<{ signedOut: number }>('/api/auth/password/change', form);
          return `Password changed.${signedOut ? ` Signed out ${signedOut} other ${signedOut === 1 ? 'browser' : 'browsers'}.` : ''}`;
        });
        if (ok) setForm({ current: '', next: '' });
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input
          className="input"
          type="password"
          aria-label="Current password"
          placeholder="Current password"
          required
          value={form.current}
          onChange={(e) => setForm({ ...form, current: e.target.value })}
        />
        <input
          className="input"
          type="password"
          aria-label="New password"
          placeholder="New password"
          required
          minLength={8}
          maxLength={200}
          value={form.next}
          onChange={(e) => setForm({ ...form, next: e.target.value })}
        />
        <button className="btn btn-ghost" disabled={busy}>
          Change password
        </button>
      </div>
      {note}
    </form>
  );
}

export function SignOutOthersButton() {
  const router = useRouter();
  const { busy, run, note } = useSubmit();
  return (
    <span className="space-y-1">
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const { signedOut } = await api<{ signedOut: number }>('/api/auth/sessions', { action: 'sign_out_others' });
            router.refresh();
            return `Signed out ${signedOut} other ${signedOut === 1 ? 'browser' : 'browsers'}.`;
          })
        }
      >
        Sign out everywhere else
      </button>
      {note}
    </span>
  );
}
