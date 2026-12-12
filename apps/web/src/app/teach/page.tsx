import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { portalCourses } from '@/server/portal/scope';

// The teacher's home (Step 49). Classes, progress and review arrive in Steps 51–55.
export default async function TeachPage() {
  const user = await requireRolePage('teacher');
  const courses = await portalCourses(user);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Teaching</h1>
        <Link href="/learn" className="btn btn-ghost">
          Back to learning
        </Link>
      </header>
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
                <span>{c.title}</span>
                <span className="muted text-sm">{c.status === 'ready' ? (c.source === 'seed' ? 'ready-made' : 'ready') : c.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="muted text-sm">Classes with join codes, and your learners’ progress, are coming next.</p>
    </main>
  );
}
