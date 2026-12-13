'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

// Teacher actions on learners (Step 55): set or clear a focus, restart
// placement, leave a note for the Tutor and Coach.

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (url: string, payload: unknown, ok: string, method?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api(url, payload, method);
      setMsg({ ok: true, text: ok });
      router.refresh();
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

/** Pick concepts and an optional last day; for the whole class, or one learner when userId is set. */
export function FocusForm({ cohortId, userId, concepts }: { cohortId: string; userId: string | null; concepts: Array<{ id: string; name: string }> }) {
  const { busy, run, note } = useAction();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [deadline, setDeadline] = useState('');
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(`/api/teach/cohorts/${cohortId}/goals`, { userId, conceptIds: [...chosen], deadline: deadline || null }, 'Focus set.'))
          setChosen(new Set());
      }}
    >
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {concepts.map((c) => (
          <label key={c.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={chosen.has(c.id)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(c.id);
                else next.delete(c.id);
                setChosen(next);
              }}
            />
            {c.name}
          </label>
        ))}
      </div>
      <div className="flex items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block">By (optional)</span>
          <input className="input" type="date" aria-label="Focus deadline" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <button className="btn btn-primary" disabled={busy || chosen.size === 0}>
          {userId ? 'Set focus for this learner' : 'Set focus for the class'}
        </button>
      </div>
      {note}
    </form>
  );
}

export function ClearFocusButton({ cohortId, goalId }: { cohortId: string; goalId: string }) {
  const { busy, run, note } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        onClick={() => run(`/api/teach/cohorts/${cohortId}/goals/${goalId}`, undefined, 'Cleared.', 'DELETE')}
      >
        Clear
      </button>
      {note}
    </span>
  );
}

export function ResetPlacementButton({ cohortId, userId, name }: { cohortId: string; userId: string; name: string }) {
  const { busy, run, note } = useAction();
  return (
    <div className="space-y-1">
      <button
        className="btn btn-ghost"
        disabled={busy}
        onClick={() => {
          if (window.confirm(`Restart placement for ${name}? Their next session starts with a few placement questions.`))
            void run(`/api/teach/cohorts/${cohortId}/learners/${userId}`, { action: 'reset_placement' }, 'Placement restarts at their next session.');
        }}
      >
        Restart placement
      </button>
      {note}
    </div>
  );
}

export function TeacherNoteForm({ cohortId, userId }: { cohortId: string; userId: string }) {
  const { busy, run, note } = useAction();
  const [text, setText] = useState('');
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(`/api/teach/cohorts/${cohortId}/learners/${userId}`, { action: 'note', note: text }, 'Note saved. The Tutor and Coach will see it.'))
          setText('');
      }}
    >
      <textarea
        className="input w-full"
        aria-label="Note for the Tutor and Coach"
        maxLength={500}
        placeholder="e.g. Missed two weeks; rebuild confidence before new material."
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="btn btn-ghost" disabled={busy || !text.trim()}>
        Save note
      </button>
      {note}
    </form>
  );
}
