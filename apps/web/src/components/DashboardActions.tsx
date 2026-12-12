'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

export function StartSessionButton({ courseId }: { courseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn btn-primary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const step = await api<{ sessionId: string }>('/api/sessions', { courseId });
        router.push(`/learn/session/${step.sessionId}`);
      }}
    >
      {busy ? 'Preparing…' : 'Start session'}
    </button>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <button
      className="btn btn-ghost"
      onClick={async () => {
        await api('/api/auth/logout', {});
        router.push('/');
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}

/** Opt-in review reminders (Step 45): at most one email a day, only when a review is due. */
export function ReminderToggle({ enabled }: { enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={on}
        disabled={busy}
        data-testid="reminder-toggle"
        onChange={async (e) => {
          const next = e.target.checked;
          setOn(next); // optimistic; reverted if the save fails
          setBusy(true);
          setError(false);
          try {
            await api('/api/profile', { remindersEnabled: next, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, 'PUT');
          } catch {
            setOn(!next);
            setError(true);
          } finally {
            setBusy(false);
          }
        }}
      />
      <span>Email me when reviews are due (at most once a day, never at night)</span>
      {error && <span className="text-red-600">Couldn’t save. Try again.</span>}
    </label>
  );
}
