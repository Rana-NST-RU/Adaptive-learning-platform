import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { hasRole, requireActivePage } from '@/server/access';
import { ResendVerification } from '@/components/AccountForms';
import { aiAllowance } from '@/server/agents/runtime';
import { db, schema } from '@/server/db';
import { latestReflection, learnerOverview } from '@/server/learner/service';
import { KnowledgeMap } from '@/components/KnowledgeMap';
import { ReminderToggle, StartSessionButton, SignOutButton } from '@/components/DashboardActions';
import { reminderSettings } from '@/server/reminders/send';
import { ReflectionCard } from '@/components/ReflectionCard';
import { GoalCard } from '@/components/GoalCard';
import { habitOverview } from '@/server/habits/service';
import { teacherFocusFor } from '@/server/cohorts/actions';
import { visibleCourses } from '@/server/learner/visibility';

export default async function LearnPage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const user = await requireActivePage();
  const allowance = await aiAllowance(user.id);
  const enrolled = await db
    .select({ id: schema.courses.id, title: schema.courses.title })
    .from(schema.enrollments)
    .innerJoin(schema.courses, and(eq(schema.courses.id, schema.enrollments.courseId), visibleCourses(user.id)))
    .where(eq(schema.enrollments.userId, user.id))
    .orderBy(desc(schema.enrollments.createdAt));
  if (enrolled.length === 0) redirect('/onboarding');
  const wanted = (await searchParams).course;
  const courseId = enrolled.find((c) => c.id === wanted)?.id ?? enrolled[0]!.id;
  const course = (await db.query.courses.findFirst({ where: eq(schema.courses.id, courseId) }))!;
  const [o, reflection, reminders, habits, focus] = await Promise.all([
    learnerOverview(user.id, course.id),
    latestReflection(user.id, course.id),
    reminderSettings(user.id),
    habitOverview(user.id),
    teacherFocusFor(user.id, course.id),
  ]);
  const focusNames = focus ? o.concepts.filter((c) => focus.conceptIds.includes(c.id)) : [];

  const cal = o.calibration;
  const calText =
    cal.label === 'insufficient_data'
      ? 'Rate your confidence on a few more answers to see this.'
      : cal.label === 'overconfident'
        ? 'You tend to feel surer than your results. Slowing down on “certain” answers helps.'
        : cal.label === 'underconfident'
          ? 'You know more than you think. Trust your first instinct a bit more.'
          : 'Your confidence matches your results well.';

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <div>
          <p className="muted text-sm">{course.title}</p>
          <h1 className="text-2xl font-bold">Welcome back, {user.name.split(' ')[0]}</h1>
        </div>
        <div className="flex items-center gap-2">
          {hasRole(user, 'teacher') && <Link href="/teach" className="btn btn-ghost">Teaching</Link>}
          {hasRole(user, 'admin') && <Link href="/admin" className="btn btn-ghost">Admin</Link>}
          <Link href="/courses/new" className="btn btn-ghost">+ New course</Link>
          <Link href={`/learn/insights?course=${course.id}`} className="btn btn-ghost">Insights</Link>
          <Link href="/classes" className="btn btn-ghost">Classes</Link>
          <Link href="/account" className="btn btn-ghost">Your data</Link>
          <SignOutButton />
        </div>
      </header>

      {allowance.exhausted && (
        <section className="card p-4 text-sm" data-testid="ai-limit" role="status">
          {allowance.exhausted === 'user'
            ? 'You’ve used today’s AI help. Practice, hints and worked explanations carry on as usual; the tutor and newly written questions are back tomorrow.'
            : 'The AI assistants have reached today’s limit for everyone. Practice, hints and worked explanations carry on as usual; the tutor is back tomorrow.'}
        </section>
      )}

      {!user.emailVerified && (
        <section className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm" data-testid="verify-banner">
          <span>
            Please confirm your email address: we sent a link to {user.email}. Until then we won’t email you, so reminders stay off and a password reset can’t
            reach you.
          </span>
          <ResendVerification />
        </section>
      )}

      {enrolled.length > 1 && (
        <nav className="flex flex-wrap gap-2" aria-label="Your courses">
          {enrolled.map((c) => (
            <Link key={c.id} href={`/learn?course=${c.id}`} className="chip" data-on={c.id === course.id}>
              {c.title}
            </Link>
          ))}
        </nav>
      )}

      <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h2 className="text-lg font-semibold">
            {o.totals.due > 0 ? `${o.totals.due} concept${o.totals.due > 1 ? 's' : ''} ready for review` : o.totals.answered === 0 ? 'Ready when you are' : 'Keep the momentum going'}
          </h2>
          <p className="muted text-sm">The session adapts to you question by question: difficulty, pace, hints and tone.</p>
          <div className="mt-2">
            <ReminderToggle enabled={reminders.enabled} />
          </div>
        </div>
        <StartSessionButton courseId={course.id} />
      </section>

      <GoalCard h={habits} courseId={course.id} />

      {focusNames.length > 0 && (
        <section className="card p-5" data-testid="teacher-focus">
          <h2 className="mb-1 font-semibold">Your teacher’s focus</h2>
          <p className="text-sm">
            {focusNames.map((c) => `${c.name}${c.status === 'mastered' ? ' ✓' : ''}`).join(', ')}
            {focus?.deadline ? ` · by ${new Date(`${focus.deadline}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : ''}
          </p>
          <p className="muted text-sm">Your sessions keep to these, or to what they need first.</p>
        </section>
      )}

      {reflection && (
        <section className="card p-5">
          <h2 className="mb-2 font-semibold">From your coach, after your last session</h2>
          <ReflectionCard r={reflection} />
        </section>
      )}

      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Mastered" value={`${o.totals.mastered}/${o.totals.concepts}`} />
        <Stat label="Questions answered" value={String(o.totals.answered)} />
        <Stat label="Due for review" value={String(o.totals.due)} />
      </section>

      <section className="card p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-semibold">Your knowledge map</h2>
          <p className="muted text-xs">Colour = mastery · faded = fading from memory · arrows = prerequisites</p>
        </div>
        <KnowledgeMap concepts={o.concepts} />
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-2 font-semibold">Confidence check</h2>
          <p className="muted text-sm">{calText}</p>
        </div>
        <div className="card p-5">
          <h2 className="mb-2 font-semibold">What your AI team did</h2>
          {o.activity.length === 0 ? (
            <p className="muted text-sm">Nothing yet. Agents step in when they can help: writing fresh questions, re-planning, reflecting.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {o.activity.map((a, i) => (
                <li key={i}>
                  <span className="font-medium capitalize">{a.agent.replace('_', ' ')}</span>: {a.summary ?? a.status}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <p className="muted text-sm">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}
