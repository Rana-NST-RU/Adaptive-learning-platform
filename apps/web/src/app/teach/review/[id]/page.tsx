import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { HttpError } from '@/server/auth';
import { itemForReview } from '@/server/review/service';
import { Inline } from '@/lib/md';
import { QuestionEditor, ReviewButtons, type EditorQuestion } from '@/components/QuestionEditor';

// One question under review (Step 53): why it's here, how learners answer it,
// the editor, approve or retire, and its history.
export default async function ReviewItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRolePage('teacher');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const r = await itemForReview(user, id.data).catch((e) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const it = r.item;
  const choice = it.format !== 'short_answer';
  const initial: EditorQuestion = {
    kind: choice ? 'choice' : 'short',
    stem: it.stem,
    code: it.code,
    options: it.options.map((o) => ({ text: o.text, correct: o.id === it.answer, misconceptionId: o.misconceptionId ?? null, feedback: o.feedback ?? '' })),
    answer: choice ? '' : it.answer,
    acceptable: it.acceptable,
    explanation: it.explanation,
    hints: it.hints,
  };

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Review a question</h1>
          <p className="muted text-sm">
            {r.course} · {r.concept.name} · {it.source === 'agent' ? 'written by the Author' : it.source === 'teacher' ? 'written by a teacher' : 'ready-made'}{' '}
            · <span data-testid="item-status">{it.status}</span>
          </p>
        </div>
        <Link href="/teach/review" className="btn btn-ghost">
          Back to the queue
        </Link>
      </header>

      {r.reasons.length > 0 && <p className="card p-4 text-sm">{r.reasons.join(' · ')}</p>}

      <section className="card space-y-2 p-5 text-sm">
        <h2 className="text-lg font-semibold">How learners answer it</h2>
        <p>
          Served {it.timesServed} times, {it.timesServed ? Math.round((it.timesCorrect / it.timesServed) * 100) : 0}% correct. Written as level{' '}
          {it.authoredLevel}.{r.stats.answers ? ` ${r.stats.answers} answers since the last review.` : ''}
        </p>
        {choice && r.stats.answers > 0 && (
          <ul className="ml-5 list-disc">
            {it.options.map((o) => (
              <li key={o.id}>
                <Inline text={o.text} />
                {o.id === it.answer ? ' (correct)' : ''}: {r.stats.picks[o.id] ?? 0}
              </li>
            ))}
          </ul>
        )}
        {it.verifierNotes && <pre className="muted whitespace-pre-wrap text-xs">{it.verifierNotes}</pre>}
      </section>

      <ReviewButtons itemId={it.id} status={it.status} />

      {r.editable ? (
        <section className="card p-5">
          <h2 className="mb-3 text-lg font-semibold">Edit</h2>
          <QuestionEditor initial={initial} misconceptions={r.concept.misconceptions} itemId={it.id} />
        </section>
      ) : (
        <p className="muted text-sm">Coding exercises can be approved or retired here, not edited.</p>
      )}

      {r.history.length > 0 && (
        <section className="card space-y-1 p-5 text-sm">
          <h2 className="text-lg font-semibold">History</h2>
          <ul>
            {r.history.map((h, i) => (
              <li key={i}>
                {h.why ? `${h.action} automatically (${h.why})` : `${h.action} by ${h.by ?? 'a deleted user'}`} on {h.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
