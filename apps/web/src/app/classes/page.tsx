import Link from 'next/link';
import { requireActivePage } from '@/server/access';
import { myCohorts } from '@/server/cohorts/service';
import { TEACHER_CAN_SEE, TEACHER_CANNOT_SEE } from '@/server/privacy/notice';
import { JoinClassForm, LeaveClassButton } from '@/components/CohortActions';

// The learner's classes (Step 51): join one with a code, see which ones
// they're in, and leave one.
export default async function ClassesPage() {
  const user = await requireActivePage();
  const classes = await myCohorts(user.id);

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your classes</h1>
        <Link href="/learn" className="btn btn-ghost">
          Back to learning
        </Link>
      </header>
      <section className="card space-y-3 p-5">
        {classes.length === 0 ? (
          <p className="muted text-sm">You’re not in a class.</p>
        ) : (
          <ul className="space-y-3">
            {classes.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-4">
                <span>
                  <strong>{c.name}</strong> · {c.courseTitle}
                  <span className="muted block text-sm">
                    {c.teacherName}
                    {c.status === 'pending' ? ' · waiting for your teacher to confirm you' : ''}
                  </span>
                </span>
                <LeaveClassButton cohortId={c.id} name={c.name} warn={c.consentFromClass} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Join a class</h2>
        <JoinClassForm teacherCanSee={TEACHER_CAN_SEE} teacherCannotSee={TEACHER_CANNOT_SEE} />
      </section>
    </main>
  );
}
