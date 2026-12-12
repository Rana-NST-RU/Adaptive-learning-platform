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

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Daily goal chips (Step 46). Changing the goal also restarts the week before the Coach suggests another. */
export function GoalPicker({ goal, options }: { goal: number; options: readonly number[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const choices = options.includes(goal) ? options : [...options, goal].sort((a, b) => a - b);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Daily goal">
      <span className="muted">Daily goal:</span>
      {choices.map((m) => (
        <button
          key={m}
          type="button"
          className="chip"
          data-on={m === goal}
          aria-pressed={m === goal}
          disabled={busy}
          onClick={async () => {
            if (m === goal) return;
            setBusy(true);
            setError(false);
            try {
              await api('/api/profile', { dailyGoalMinutes: m, timezone: browserTimeZone() }, 'PUT');
              router.refresh();
            } catch {
              setError(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {m} min
        </button>
      ))}
      {error && <span className="text-red-600">Couldn’t save. Try again.</span>}
    </div>
  );
}

/** The Coach's goal suggestion (Step 46): take it, or keep the current goal for another week. */
export function GoalSuggestionActions({ minutes, goal }: { minutes: number; goal: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const save = async (input: Record<string, unknown>) => {
    setBusy(true);
    setError(false);
    try {
      await api('/api/profile', { ...input, timezone: browserTimeZone() }, 'PUT');
      router.refresh();
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save({ dailyGoalMinutes: minutes })}>
        Make it {minutes} min
      </button>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save({ keepGoal: true })}>
        Keep {goal} min
      </button>
      {error && <span className="text-sm text-red-600">Couldn’t save. Try again.</span>}
    </div>
  );
}
