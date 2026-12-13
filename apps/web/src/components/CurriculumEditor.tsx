'use client';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

// The course editor (Step 54). Each change is one request; the server checks
// it (no prerequisite loops, order respects prerequisites) and records it.

export interface EditorConcept {
  id: string;
  name: string;
  summary: string;
  prerequisites: Array<{ id: string; name: string }>;
  active: number;
  material: number;
  questions: Array<{ id: string; stem: string }>;
}
export interface EditorChunk {
  id: string;
  document: string;
  ordinal: number;
  conceptId: string | null;
  preview: string;
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (url: string, payload: unknown, ok?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api(url, payload);
      if (ok) setMsg({ ok: true, text: ok });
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

export function PublishButton({ courseId }: { courseId: string }) {
  const { busy, run, note } = useAction();
  return (
    <div className="space-y-1">
      <button className="btn btn-primary" disabled={busy} onClick={() => run(`/api/teach/courses/${courseId}`, { action: 'publish' })}>
        Publish for classes
      </button>
      {note}
    </div>
  );
}

export function CurriculumEditor({
  courseId,
  concepts,
  chunks,
  agents,
}: {
  courseId: string;
  concepts: EditorConcept[];
  chunks: EditorChunk[];
  agents: boolean;
}) {
  const { busy, run, note } = useAction();
  const courseUrl = `/api/teach/courses/${courseId}`;
  const move = (i: number, by: number) => {
    const order = concepts.map((c) => c.id);
    [order[i], order[i + by]] = [order[i + by]!, order[i]!];
    return run(courseUrl, { action: 'reorder', order });
  };

  return (
    <div className="space-y-3">
      {note}
      {concepts.map((c, i) => (
        <details key={c.id} className="card p-4" data-testid={`concept-${c.name}`}>
          <summary className="flex cursor-pointer items-center justify-between gap-3">
            <span>
              <strong>
                {i + 1}. {c.name}
              </strong>
              <span className="muted text-sm">
                {' '}
                · {c.active} questions · {c.material} pieces of material
                {c.prerequisites.length ? ` · needs ${c.prerequisites.map((p) => p.name).join(', ')}` : ''}
              </span>
            </span>
            <span className="flex gap-1">
              <button
                className="btn btn-ghost text-sm"
                aria-label={`Move ${c.name} up`}
                disabled={busy || i === 0}
                onClick={(e) => (e.preventDefault(), move(i, -1))}
              >
                ↑
              </button>
              <button
                className="btn btn-ghost text-sm"
                aria-label={`Move ${c.name} down`}
                disabled={busy || i === concepts.length - 1}
                onClick={(e) => (e.preventDefault(), move(i, 1))}
              >
                ↓
              </button>
            </span>
          </summary>
          <div className="mt-4 space-y-5">
            <Rename concept={c} />
            <Prerequisites courseId={courseId} concept={c} concepts={concepts} />
            <Material concept={c} chunks={chunks} />
            <Split concept={c} chunks={chunks.filter((ch) => ch.conceptId === c.id)} />
            {agents && <AskAuthor concept={c} />}
          </div>
        </details>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Rename({ concept: c }: { concept: EditorConcept }) {
  const { busy, run, note } = useAction();
  const [name, setName] = useState(c.name);
  const [summary, setSummary] = useState(c.summary);
  return (
    <Section title="Name and summary">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(`/api/teach/concepts/${c.id}`, { action: 'rename', name, summary }, 'Saved.');
        }}
      >
        <input className="input w-full" aria-label={`Name of ${c.name}`} value={name} onChange={(e) => setName(e.target.value)} />
        <textarea className="input w-full" aria-label={`Summary of ${c.name}`} value={summary} onChange={(e) => setSummary(e.target.value)} />
        <button className="btn btn-ghost text-sm" disabled={busy}>
          Save name
        </button>
        {note}
      </form>
    </Section>
  );
}

function Prerequisites({ courseId, concept: c, concepts }: { courseId: string; concept: EditorConcept; concepts: EditorConcept[] }) {
  const { busy, run, note } = useAction();
  const options = concepts.filter((x) => x.id !== c.id && !c.prerequisites.some((p) => p.id === x.id));
  const [from, setFrom] = useState(options[0]?.id ?? '');
  const url = `/api/teach/courses/${courseId}`;
  return (
    <Section title="Needs first">
      <ul className="flex flex-wrap gap-2 text-sm">
        {c.prerequisites.length === 0 && <li className="muted">Nothing: learners can start here.</li>}
        {c.prerequisites.map((p) => (
          <li key={p.id} className="card flex items-center gap-1 px-2 py-1">
            {p.name}
            <button
              className="btn btn-ghost px-1 text-xs"
              aria-label={`${c.name} no longer needs ${p.name}`}
              disabled={busy}
              onClick={() => run(url, { action: 'remove_prerequisite', from: p.id, to: c.id })}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      {options.length > 0 && (
        <div className="flex items-center gap-2">
          <select className="input" aria-label={`Add a prerequisite to ${c.name}`} value={from} onChange={(e) => setFrom(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <button className="btn btn-ghost text-sm" disabled={busy || !from} onClick={() => run(url, { action: 'add_prerequisite', from, to: c.id })}>
            Add
          </button>
        </div>
      )}
      {note}
    </Section>
  );
}

function Material({ concept: c, chunks }: { concept: EditorConcept; chunks: EditorChunk[] }) {
  const { busy, run, note } = useAction();
  const [chosen, setChosen] = useState(() => new Set(chunks.filter((ch) => ch.conceptId === c.id).map((ch) => ch.id)));
  if (!chunks.length) return null;
  return (
    <Section title="Source material for this concept">
      <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
        {chunks.map((ch) => (
          <li key={ch.id}>
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={chosen.has(ch.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(ch.id);
                  else next.delete(ch.id);
                  setChosen(next);
                }}
              />
              <span>
                <span className="muted">
                  {ch.document} #{ch.ordinal + 1}:
                </span>{' '}
                {ch.preview}
                {ch.conceptId && ch.conceptId !== c.id ? <span className="muted"> (linked elsewhere)</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        onClick={() => run(`/api/teach/concepts/${c.id}`, { action: 'link_material', chunkIds: [...chosen] }, 'Material saved.')}
      >
        Save material
      </button>
      {note}
    </Section>
  );
}

function Split({ concept: c, chunks }: { concept: EditorConcept; chunks: EditorChunk[] }) {
  const { busy, run, note } = useAction();
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [items, setItems] = useState<Set<string>>(new Set());
  const [material, setMaterial] = useState<Set<string>>(new Set());
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  return (
    <Section title="Split into two">
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await run(
              `/api/teach/concepts/${c.id}`,
              { action: 'split', name, summary, itemIds: [...items], chunkIds: [...material] },
              'Split. The new concept comes right after this one.',
            )
          ) {
            setName('');
            setSummary('');
            setItems(new Set());
            setMaterial(new Set());
          }
        }}
      >
        <input
          className="input w-full"
          aria-label={`New concept from ${c.name}`}
          placeholder="Name of the new concept"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <textarea
          className="input w-full"
          aria-label={`Summary of the new concept from ${c.name}`}
          placeholder="What it covers"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
        {c.questions.length > 0 && <p className="muted text-sm">Questions to move:</p>}
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {c.questions.map((q) => (
            <li key={q.id}>
              <label className="flex gap-2">
                <input type="checkbox" checked={items.has(q.id)} onChange={(e) => setItems(toggle(items, q.id, e.target.checked))} />
                <span>{q.stem}</span>
              </label>
            </li>
          ))}
          {chunks.map((ch) => (
            <li key={ch.id}>
              <label className="flex gap-2">
                <input type="checkbox" checked={material.has(ch.id)} onChange={(e) => setMaterial(toggle(material, ch.id, e.target.checked))} />
                <span className="muted">Material: {ch.preview}</span>
              </label>
            </li>
          ))}
        </ul>
        <button className="btn btn-ghost text-sm" disabled={busy || !name.trim() || !summary.trim()}>
          Split
        </button>
        {note}
      </form>
    </Section>
  );
}

function AskAuthor({ concept: c }: { concept: EditorConcept }) {
  const { busy, run, note } = useAction();
  return (
    <Section title="More questions">
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        onClick={() =>
          run(`/api/teach/concepts/${c.id}`, { action: 'rerun_author' }, 'The Author is writing new questions. They appear in Question review when checked.')
        }
      >
        Ask the Author for more questions
      </button>
      {note}
    </Section>
  );
}
