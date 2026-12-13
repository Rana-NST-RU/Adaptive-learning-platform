'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

const errorText = (e: unknown) => (e as Error).message;

/** A 13–15-year-old sends their parent the approval email (Step 50). */
export function ConsentRequestForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          const r = await api<{ sentTo: string }>('/api/consent/request', { parentEmail: email });
          setMsg({ ok: true, text: `Sent to ${r.sentTo}. Ask them to open the link in the email.` });
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: errorText(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>Your parent or guardian’s email</span>
        <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Sending…' : 'Send approval email'}
      </button>
      {msg && (
        <p className="text-sm" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

/** The parent's buttons on their emailed link (Step 50). */
export function ParentDecision({ token, status, expired }: { token: string; status: 'pending' | 'granted' | 'declined' | 'withdrawn'; expired: boolean }) {
  const [state, setState] = useState(status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decide = async (decision: 'approve' | 'decline' | 'withdraw') => {
    setBusy(true);
    setError(null);
    try {
      setState((await api<{ status: typeof status }>('/api/consent/parent', { token, decision })).status);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="font-semibold" data-testid="consent-status">
        {state === 'granted'
          ? 'You have approved this account.'
          : state === 'declined'
            ? 'You declined. The account stays paused.'
            : state === 'withdrawn'
              ? 'You withdrew your approval. The account is paused.'
              : expired
                ? 'This link has expired.'
                : 'Waiting for your decision.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {state !== 'granted' && !(state === 'pending' && expired) && (
          <button className="btn btn-primary" disabled={busy} onClick={() => decide('approve')}>
            Approve
          </button>
        )}
        {state === 'pending' && !expired && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => decide('decline')}>
            Decline
          </button>
        )}
        {state === 'granted' && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => decide('withdraw')}>
            Withdraw approval
          </button>
        )}
      </div>
      {error && (
        <p className="text-sm" style={{ color: 'var(--bad)' }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Delete one of the assistants' notes about the learner. */
export function DeleteNoteButton({ at }: { at: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn btn-ghost text-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await api('/api/me/memory', { at }, 'DELETE').catch(() => {});
        router.refresh();
        setBusy(false);
      }}
    >
      {busy ? 'Deleting…' : 'Delete'}
    </button>
  );
}

/** Delete the account, confirmed with the password. */
export function DeleteAccountForm() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!window.confirm('Delete your account and everything in it? This can’t be undone.')) return;
        setBusy(true);
        setError(null);
        try {
          await api('/api/me', { password }, 'DELETE');
          router.push('/');
          router.refresh();
        } catch (err) {
          setError(errorText(err));
          setBusy(false);
        }
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>Your password, to confirm</span>
        <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button className="btn btn-ghost" style={{ color: 'var(--bad)' }} disabled={busy}>
        {busy ? 'Deleting…' : 'Delete my account'}
      </button>
      {error && (
        <p className="text-sm" style={{ color: 'var(--bad)' }}>
          {error}
        </p>
      )}
    </form>
  );
}
