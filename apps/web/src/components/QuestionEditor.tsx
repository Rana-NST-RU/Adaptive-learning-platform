'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

// Editing and writing questions (Step 53). The server runs the Author's
// structural checks and returns every problem at once.

export interface EditorOption {
  text: string;
  correct: boolean;
  misconceptionId: string | null;
  feedback: string;
}
export interface EditorQuestion {
  kind: 'choice' | 'short';
  stem: string;
  code: string | null;
  options: EditorOption[];
  answer: string;
  acceptable: string[];
  explanation: string;
  hints: string[];
}
type Mix = { id: string; description: string };

const blankOption = (correct = false): EditorOption => ({ text: '', correct, misconceptionId: null, feedback: '' });
const blankQuestion = (): EditorQuestion => ({
  kind: 'choice',
  stem: '',
  code: null,
  options: [blankOption(true), blankOption(), blankOption(), blankOption()],
  answer: '',
  acceptable: [],
  explanation: '',
  hints: ['', ''],
});

const payload = (q: EditorQuestion) =>
  q.kind === 'choice'
    ? { kind: 'choice', stem: q.stem, code: q.code, options: q.options, explanation: q.explanation, hints: q.hints }
    : { kind: 'short', stem: q.stem, code: q.code, answer: q.answer, acceptable: q.acceptable, explanation: q.explanation, hints: q.hints };

export function QuestionEditor({
  initial,
  misconceptions,
  itemId,
  conceptId,
}: {
  /** The question to edit; a blank one when writing a new question. */
  initial?: EditorQuestion;
  misconceptions: Mix[];
  /** Editing an existing question; otherwise writing a new one for conceptId. */
  itemId?: string;
  conceptId?: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(initial ?? blankQuestion);
  const [level, setLevel] = useState(3);
  const [bloom, setBloom] = useState('understand');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const creating = !itemId;
  const set = (patch: Partial<EditorQuestion>) => setQ({ ...q, ...patch });
  const setOption = (i: number, patch: Partial<EditorOption>) => set({ options: q.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          if (itemId) {
            await api(`/api/teach/items/${itemId}`, payload(q), 'PUT');
            setMsg({ ok: true, text: 'Saved. Learners get this version now.' });
            router.refresh();
          } else {
            const r = await api<{ id: string }>('/api/teach/items', { conceptId, question: payload(q), level, bloom });
            router.push(`/teach/review/${r.id}`);
          }
        } catch (err) {
          setMsg({ ok: false, text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      {creating && (
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="space-y-1">
            <span className="block">Kind</span>
            <select
              className="input"
              value={q.kind === 'short' ? 'short' : q.options.length === 2 ? 'tf' : 'choice'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'short') set({ kind: 'short' });
                else if (v === 'tf') set({ kind: 'choice', options: [blankOption(true), blankOption()] });
                else set({ kind: 'choice', options: [blankOption(true), blankOption(), blankOption(), blankOption()] });
              }}
            >
              <option value="choice">Multiple choice (4 options)</option>
              <option value="tf">True / false</option>
              <option value="short">Short typed answer</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="block">Level</span>
            <select className="input" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block">Thinking skill</span>
            <select className="input" value={bloom} onChange={(e) => setBloom(e.target.value)}>
              {['remember', 'understand', 'apply', 'analyze', 'evaluate'].map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      <label className="block space-y-1 text-sm">
        <span>Question</span>
        <textarea className="input min-h-20 w-full" value={q.stem} onChange={(e) => set({ stem: e.target.value })} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Code (optional)</span>
        <textarea className="input w-full font-mono" value={q.code ?? ''} onChange={(e) => set({ code: e.target.value || null })} />
      </label>

      {q.kind === 'choice' ? (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Options (learners see them shuffled)</legend>
          {q.options.map((o, i) => (
            <div key={i} className="card space-y-2 p-3 text-sm">
              <div className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correct"
                  aria-label={`Option ${i + 1} is correct`}
                  checked={o.correct}
                  onChange={() => set({ options: q.options.map((x, j) => ({ ...x, correct: j === i, misconceptionId: j === i ? null : x.misconceptionId })) })}
                />
                <input className="input flex-1" aria-label={`Option ${i + 1}`} value={o.text} onChange={(e) => setOption(i, { text: e.target.value })} />
              </div>
              {!o.correct && (
                <select
                  className="input w-full"
                  aria-label={`Option ${i + 1} mix-up`}
                  value={o.misconceptionId ?? ''}
                  onChange={(e) => setOption(i, { misconceptionId: e.target.value || null })}
                >
                  <option value="">No mix-up tagged</option>
                  {misconceptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.description}
                    </option>
                  ))}
                </select>
              )}
              <input
                className="input w-full"
                aria-label={`Option ${i + 1} feedback`}
                placeholder="Feedback when a learner picks this"
                value={o.feedback}
                onChange={(e) => setOption(i, { feedback: e.target.value })}
              />
            </div>
          ))}
        </fieldset>
      ) : (
        <>
          <label className="block space-y-1 text-sm">
            <span>Answer</span>
            <input className="input w-full" value={q.answer} onChange={(e) => set({ answer: e.target.value })} />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Other accepted spellings (one per line)</span>
            <textarea className="input w-full" value={q.acceptable.join('\n')} onChange={(e) => set({ acceptable: e.target.value.split('\n') })} />
          </label>
        </>
      )}

      <label className="block space-y-1 text-sm">
        <span>Explanation</span>
        <textarea className="input min-h-20 w-full" value={q.explanation} onChange={(e) => set({ explanation: e.target.value })} />
      </label>
      {q.hints.map((h, i) => (
        <label key={i} className="block space-y-1 text-sm">
          <span>Hint {i + 1}</span>
          <input className="input w-full" value={h} onChange={(e) => set({ hints: q.hints.map((x, j) => (j === i ? e.target.value : x)) })} />
        </label>
      ))}
      {q.hints.length < 3 && (
        <button type="button" className="btn btn-ghost text-sm" onClick={() => set({ hints: [...q.hints, ''] })}>
          Add a hint
        </button>
      )}

      <div className="flex items-center gap-3">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Checking…' : creating ? 'Add question' : 'Save and approve'}
        </button>
      </div>
      {msg && (
        <p className="text-sm" role="status" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

/** Approve or retire, on the question page. */
export function ReviewButtons({ itemId, status }: { itemId: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: 'approve' | 'retire') => {
    if (action === 'retire' && !window.confirm('Retire this question? Learners won’t get it again.')) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/teach/items/${itemId}`, { action });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-2">
      {status !== 'retired' && (
        <button className="btn btn-primary" disabled={busy} onClick={() => act('approve')}>
          Approve
        </button>
      )}
      {status !== 'retired' && (
        <button className="btn btn-ghost" disabled={busy} onClick={() => act('retire')}>
          Retire
        </button>
      )}
      {error && (
        <span className="text-sm" style={{ color: 'var(--bad)' }}>
          {error}
        </span>
      )}
    </div>
  );
}
