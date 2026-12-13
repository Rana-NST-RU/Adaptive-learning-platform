import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { reviewQueue, writableConcepts } from '@/server/review/service';
import { Inline } from '@/lib/md';
import { ConceptPicker } from '@/components/ConceptPicker';

// The teacher's question review queue (Step 53): Author-written questions not
// yet reviewed, flagged or rejected ones, and ones whose statistics look off.
export default async function ReviewPage() {
  const user = await requireRolePage('teacher');
  const [queue, concepts] = await Promise.all([reviewQueue(user), writableConcepts(user)]);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Question review</h1>
        <Link href="/teach" className="btn btn-ghost">
          Back to teaching
        </Link>
      </header>
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Needs a look ({queue.length})</h2>
        {queue.length === 0 ? (
          <p className="muted text-sm">Nothing to review.</p>
        ) : (
          <ul className="space-y-3" data-testid="review-queue">
            {queue.map((q) => (
              <li key={q.id} className="space-y-1">
                <Link href={`/teach/review/${q.id}`} className="underline">
                  <Inline text={q.stem.length > 140 ? `${q.stem.slice(0, 140)}…` : q.stem} />
                </Link>
                <p className="muted text-sm">
                  {q.course} · {q.concept} · {q.reasons.join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Write a question</h2>
        {concepts.length === 0 ? (
          <p className="muted text-sm">You can write questions for courses you own.</p>
        ) : (
          <ConceptPicker concepts={concepts.map((c) => ({ id: c.id, label: `${c.course} · ${c.name}` }))} />
        )}
      </section>
    </main>
  );
}
