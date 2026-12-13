import { requireActivePage } from '@/server/access';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '@/server/db';
import { learnerOverview } from '@/server/learner/service';
import { visibleCourses } from '@/server/learner/visibility';
import { Inline } from '@/lib/md';

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);

export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const user = await requireActivePage();
  // Courses the learner is enrolled in and may still open (leaving a class closes a teacher's course, Step 54).
  const enrolled = await db
    .select({ id: schema.enrollments.courseId })
    .from(schema.enrollments)
    .innerJoin(schema.courses, and(eq(schema.courses.id, schema.enrollments.courseId), visibleCourses(user.id)))
    .where(eq(schema.enrollments.userId, user.id))
    .orderBy(desc(schema.enrollments.createdAt));
  if (!enrolled.length) redirect('/onboarding');
  const wanted = (await searchParams).course;
  const courseId = enrolled.find((e) => e.id === wanted)?.id ?? enrolled[0]!.id;
  const o = await learnerOverview(user.id, courseId);

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">What the learner model believes about you</h1>
        <Link href="/learn" className="btn btn-ghost">← Dashboard</Link>
      </header>
      <p className="muted max-w-3xl text-sm">
        This is the same model the platform uses to choose your next question. <strong>Knowledge</strong> is the
        probability you’ve learned a concept. <strong>Recall</strong> is how likely you are to remember it right now.
        <strong> Mastery</strong> needs both, plus consistent performance on average-difficulty questions.
      </p>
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
              <th className="p-3">Watch out for</th>
            </tr>
          </thead>
          <tbody>
            {o.concepts.map((c) => (
              <tr key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
                <td className="p-3 font-medium">{c.name}</td>
                <td className="p-3 capitalize">{c.status}{c.due ? ' · due' : ''}</td>
                <td className="p-3">{pct(c.mastery)}</td>
                <td className="p-3">{pct(c.pKnown)}</td>
                <td className="p-3">{c.attempts ? pct(c.recall) : '—'}</td>
                <td className="p-3">{c.attempts ? `${pct(c.accuracy)} of ${c.attempts}` : '—'}</td>
                <td className="p-3 muted">{c.misconceptions.length ? <Inline text={c.misconceptions.join('; ')} /> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
