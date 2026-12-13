import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { portalCourses } from '@/server/portal/scope';
import { cohortCourseChoices, portalCohorts } from '@/server/cohorts/service';
import { CreateCohortForm } from '@/components/CohortActions';

// The teacher's home (Step 49): classes (Step 51) and courses. Progress and review arrive in Steps 52–55.
export default async function TeachPage() {
  const user = await requireRolePage('teacher');
  const [courses, cohorts, choices] = await Promise.all([portalCourses(user), portalCohorts(user), cohortCourseChoices(user)]);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Teaching</h1>
        <Link href="/learn" className="btn btn-ghost">
          Back to learning
        </Link>
      </header>
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">{user.role === 'admin' ? 'All classes' : 'Your classes'}</h2>
        {cohorts.length === 0 ? (
          <p className="muted text-sm">No classes yet. Open one below and share its join code with your learners.</p>
        ) : (
          <ul className="space-y-1">
            {cohorts.map((c) => (
              <li key={c.id} className="flex justify-between gap-4">
                <Link href={`/teach/classes/${c.id}`} className="underline">
                  {c.name}
                </Link>
                <span className="muted text-sm">
                  {c.courseTitle} ·{' '}
                  {c.closedAt
                    ? 'closed'
                    : `${c.active} learner${c.active === 1 ? '' : 's'}${c.pending ? `, ${c.pending} waiting` : ''} · ${c.joinCode}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        <CreateCohortForm courses={choices} />
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">{user.role === 'admin' ? 'All courses' : 'Your courses'}</h2>
        {courses.length === 0 ? (
          <p className="muted text-sm">
            You haven’t built a course yet.{' '}
            <Link href="/courses/new" className="underline">
              Build one
            </Link>{' '}
            from a goal or your own material.
          </p>
        ) : (
          <ul className="space-y-1">
            {courses.map((c) => (
              <li key={c.id} className="flex justify-between">
                {c.status === 'ready' ? (
                  <Link href={`/teach/courses/${c.id}`} className="underline">
                    {c.title}
                  </Link>
                ) : (
                  <span>{c.title}</span>
                )}
                <span className="muted text-sm">
                  {c.status !== 'ready' ? c.status : c.source === 'seed' ? 'ready-made' : c.publishedAt ? 'published' : 'draft'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-sm">
        <Link href="/teach/review" className="underline">
          Question review
        </Link>{' '}
        <span className="muted">: check the Author’s questions, fix or retire weak ones, and write your own.</span>
      </p>
    </main>
  );
}
