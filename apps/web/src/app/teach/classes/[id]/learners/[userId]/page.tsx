import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { HttpError } from '@/server/auth';
import { learnerProgress } from '@/server/cohorts/progress';
import { Inline } from '@/lib/md';
import { LearnerFacts } from '@/components/ClassProgress';
import { actionsFor } from '@/server/cohorts/actions';
import { FocusForm, ResetPlacementButton, TeacherNoteForm } from '@/components/TeacherActions';

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

// One learner for their teacher (Step 52): the same table as the learner's own
// insights page, for the class's course only.
export default async function ClassLearnerPage({ params }: { params: Promise<{ id: string; userId: string }> }) {
  const user = await requireRolePage('teacher');
  const p = await params;
  const id = z.uuid().safeParse(p.id);
  const userId = z.uuid().safeParse(p.userId);
  if (!id.success || !userId.success) notFound();
  const data = await learnerProgress(user, id.data, userId.data).catch((e) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const l = data.learner;
  const actions = await actionsFor(user, id.data, userId.data);
  const conceptName = new Map(data.concepts.map((c) => [c.id, c.name]));
  const describe = (a: (typeof actions)[number]) => {
    const d = a.detail as { note?: string; conceptIds?: string[]; deadline?: string | null };
    switch (a.action) {
      case 'note':
        return `Note: “${d.note}”`;
      case 'set_goal':
        return `Focus set: ${(d.conceptIds ?? []).map((c) => conceptName.get(c) ?? 'a removed concept').join(', ')}${d.deadline ? ` by ${d.deadline}` : ''}`;
      case 'clear_goal':
        return 'Focus cleared';
      case 'reset_placement':
        return 'Placement restarted';
    }
  };

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{l.name}</h1>
          <p className="muted text-sm">{data.cohort.name}</p>
        </div>
        <Link href={`/teach/classes/${data.cohort.id}`} className="btn btn-ghost">
          Back to the class
        </Link>
      </header>
      <LearnerFacts learner={l} total={data.concepts.length} />
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="muted">
            <tr>
              <th className="p-3">Concept</th>
              <th className="p-3">Status</th>
              <th className="p-3">Mastery</th>
              <th className="p-3">Knowledge</th>
              <th className="p-3">Recall now</th>
              <th className="p-3">Accuracy</th>
              <th className="p-3">Mix-ups</th>
            </tr>
          </thead>
          <tbody>
            {data.concepts.map((c) => (
              <tr key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
                <td className="p-3 font-medium">{c.name}</td>
                <td className="p-3 capitalize">
                  {c.status}
                  {c.due ? ' · due' : ''}
                </td>
                <td className="p-3">{pct(c.mastery)}</td>
                <td className="p-3">{pct(c.pKnown)}</td>
                <td className="p-3">{c.attempts ? pct(c.recall) : '—'}</td>
                <td className="p-3">{c.attempts ? `${pct(c.accuracy)} of ${c.attempts}` : '—'}</td>
                <td className="muted p-3">{c.misconceptions.length ? <Inline text={c.misconceptions.join('; ')} /> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="card space-y-4 p-5">
        <h2 className="text-lg font-semibold">Help {l.name.split(' ')[0]}</h2>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Focus for this learner</h3>
          <FocusForm cohortId={data.cohort.id} userId={l.userId} concepts={data.concepts.map((c) => ({ id: c.id, name: c.name }))} />
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">A note for the Tutor and Coach</h3>
          <p className="muted text-sm">The learner can see and delete it on their “Your data” page.</p>
          <TeacherNoteForm cohortId={data.cohort.id} userId={l.userId} />
        </div>
        <ResetPlacementButton cohortId={data.cohort.id} userId={l.userId} name={l.name} />
        {actions.length > 0 && (
          <ul className="muted space-y-1 text-sm" data-testid="teacher-actions">
            {actions.map((a, i) => (
              <li key={i}>
                {a.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: {describe(a)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="muted text-sm">Only this course. Tutor chats, the assistants’ notes, email and birth date are never shown to teachers.</p>
    </main>
  );
}
