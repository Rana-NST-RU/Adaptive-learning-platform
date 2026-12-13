import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRolePage } from '@/server/access';
import { writableConcepts } from '@/server/review/service';
import { QuestionEditor } from '@/components/QuestionEditor';

// A teacher writes their own question for one concept (Step 53).
export default async function NewQuestionPage({ searchParams }: { searchParams: Promise<{ concept?: string }> }) {
  const user = await requireRolePage('teacher');
  const wanted = (await searchParams).concept;
  const concept = (await writableConcepts(user)).find((c) => c.id === wanted);
  if (!concept) notFound();
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Write a question</h1>
          <p className="muted text-sm">
            {concept.course} · {concept.name}
          </p>
        </div>
        <Link href="/teach/review" className="btn btn-ghost">
          Back to the queue
        </Link>
      </header>
      <p className="muted text-sm">
        It goes through the same checks as the Author’s questions: one correct option, at least two wrong options tagged with a mix-up, feedback on each, an
        explanation and 2–3 hints.
      </p>
      <section className="card p-5">
        <QuestionEditor misconceptions={concept.misconceptions} conceptId={concept.id} />
      </section>
    </main>
  );
}
