import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { HttpError } from '@/server/auth';
import { cohortDetail } from '@/server/cohorts/service';
import { CloseCohortButton, MemberActions } from '@/components/CohortActions';

// One class for its teacher (Step 51): the join code, learners waiting to be
// confirmed, and the members. Progress per learner comes in Step 52.
export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRolePage('teacher');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const cohort = await cohortDetail(user, id.data).catch((e) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const waiting = cohort.members.filter((m) => m.status === 'pending');
  const members = cohort.members.filter((m) => m.status === 'active');

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{cohort.name}</h1>
          <p className="muted text-sm">{cohort.courseTitle}</p>
        </div>
        <Link href="/teach" className="btn btn-ghost">
          Back to teaching
        </Link>
      </header>

      {cohort.closedAt ? (
        <p className="card p-5">This class is closed.</p>
      ) : (
        <section className="card space-y-2 p-5">
          <p>
            Join code: <strong data-testid="join-code">{cohort.joinCode}</strong>
          </p>
          <p className="muted text-sm">
            Learners enter it under Classes. Anyone under 16 waits until you confirm they’re in your class: that confirmation is your school’s consent for them
            to use the app.
          </p>
        </section>
      )}

      {waiting.length > 0 && (
        <section className="card space-y-3 p-5">
          <h2 className="text-lg font-semibold">Waiting for you</h2>
          <ul className="space-y-2">
            {waiting.map((m) => (
              <li key={m.userId} className="flex items-center justify-between">
                <span>{m.name}</span>
                <MemberActions cohortId={cohort.id} userId={m.userId} name={m.name} status="pending" />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Learners ({members.length})</h2>
        {members.length === 0 ? (
          <p className="muted text-sm">Nobody has joined yet.</p>
        ) : (
          <ul className="space-y-2">
            {members.map((m) => (
              <li key={m.userId} className="flex items-center justify-between">
                <span>{m.name}</span>
                {!cohort.closedAt && <MemberActions cohortId={cohort.id} userId={m.userId} name={m.name} status="active" />}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!cohort.closedAt && (
        <section className="space-y-1">
          <CloseCohortButton cohortId={cohort.id} />
          <p className="muted text-sm">Close the class when the school year or your school’s agreement ends.</p>
        </section>
      )}
    </main>
  );
}
