import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { HttpError } from '@/server/auth';
import { cohortDetail } from '@/server/cohorts/service';
import { classProgress } from '@/server/cohorts/progress';
import { cohortGoals } from '@/server/cohorts/actions';
import { ClearFocusButton, FocusForm } from '@/components/TeacherActions';
import { ProgressGrid } from '@/components/ClassProgress';
import { Inline } from '@/lib/md';
import { CloseCohortButton, MemberActions } from '@/components/CohortActions';

// One class for its teacher (Step 51): the join code, learners waiting to be
// confirmed, the members, and their progress on the class's course (Step 52).
export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRolePage('teacher');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const cohort = await cohortDetail(user, id.data).catch((e) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const [progress, goals] = await Promise.all([classProgress(user, cohort.id), cohortGoals(user, cohort.id)]);
  const needsLook = progress.learners.filter((l) => l.stuck.length);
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

      {!cohort.closedAt && (
        <section className="card space-y-3 p-5">
          <h2 className="text-lg font-semibold">Focus</h2>
          {goals.length === 0 ? (
            <p className="muted text-sm">No focus set: the learner model chooses what each learner practises.</p>
          ) : (
            <ul className="space-y-1 text-sm" data-testid="focus-list">
              {goals.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2">
                  <span>
                    {g.learner ?? 'Whole class'}: {g.concepts.join(', ')}
                    {g.deadline ? ` · by ${g.deadline}` : ''}
                  </span>
                  <ClearFocusButton cohortId={cohort.id} goalId={g.id} />
                </li>
              ))}
            </ul>
          )}
          <FocusForm cohortId={cohort.id} userId={null} concepts={progress.concepts} />
          <p className="muted text-sm">Learners see the focus on their dashboard, and their session plans keep to it (or to what it needs first).</p>
        </section>
      )}

      {progress.learners.length > 0 && (
        <>
          <section className="card space-y-3 p-5">
            <h2 className="text-lg font-semibold">Needs a look</h2>
            {needsLook.length === 0 ? (
              <p className="muted text-sm">Nobody looks stuck right now.</p>
            ) : (
              <ul className="space-y-1 text-sm" data-testid="needs-look">
                {needsLook.map((l) => (
                  <li key={l.userId}>
                    <Link href={`/teach/classes/${cohort.id}/learners/${l.userId}`} className="underline">
                      {l.name}
                    </Link>
                    : {l.stuck.join('; ')}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card space-y-3 p-5">
            <h2 className="text-lg font-semibold">Mastery by concept</h2>
            <ProgressGrid cohortId={cohort.id} concepts={progress.concepts} learners={progress.learners} />
          </section>
          <section className="card space-y-3 p-5">
            <h2 className="text-lg font-semibold">Common mix-ups</h2>
            {progress.misconceptions.length === 0 ? (
              <p className="muted text-sm">None seen yet.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {progress.misconceptions.map((m) => (
                  <li key={`${m.concept}:${m.description}`}>
                    <strong>{m.learners}</strong> {m.learners === 1 ? 'learner' : 'learners'} · {m.concept}: <Inline text={m.description} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card overflow-x-auto p-5">
            <h2 className="mb-3 text-lg font-semibold">Activity</h2>
            <table className="w-full text-left text-sm">
              <thead className="muted">
                <tr>
                  <th className="p-2">Learner</th>
                  <th className="p-2">Mastered</th>
                  <th className="p-2">Placement</th>
                  <th className="p-2">Last practised</th>
                  <th className="p-2">Last 7 days</th>
                  <th className="p-2">Streak</th>
                </tr>
              </thead>
              <tbody>
                {progress.learners.map((l) => (
                  <tr key={l.userId} style={{ borderTop: '1px solid var(--line)' }}>
                    <td className="p-2">{l.name}</td>
                    <td className="p-2">
                      {l.mastered} of {progress.concepts.length}
                    </td>
                    <td className="p-2">{l.placement === 'done' ? 'placed' : l.placement === 'none' ? 'not started' : l.placement}</td>
                    <td className="p-2">
                      {l.lastPractised ? new Date(l.lastPractised).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'never'}
                    </td>
                    <td className="p-2">{l.minutesLast7Days} min</td>
                    <td className="p-2">{l.streak} days</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Learners ({members.length})</h2>
        {members.length === 0 ? (
          <p className="muted text-sm">Nobody has joined yet.</p>
        ) : (
          <ul className="space-y-2">
            {members.map((m) => (
              <li key={m.userId} className="flex items-center justify-between">
                <Link href={`/teach/classes/${cohort.id}/learners/${m.userId}`} className="underline">
                  {m.name}
                </Link>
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
