import Link from 'next/link';
import { requireActivePage } from '@/server/access';
import { asc, desc, sql } from 'drizzle-orm';
import { db, schema } from '@/server/db';
import { Onboarding } from '@/components/Onboarding';
import { visibleCourses } from '@/server/learner/visibility';
import { agentsEnabled } from '@/server/agents/runtime';

export default async function OnboardingPage() {
  const user = await requireActivePage();
  // Seed courses first, then the learner's own, each alphabetically, so the preselected course is stable.
  const courses = await db.query.courses.findMany({ where: visibleCourses(user.id), orderBy: [desc(sql`${schema.courses.source} = 'seed'`), asc(schema.courses.title)] });
  return (
    <>
      <Onboarding
      name={user.name}
      courses={courses.map((c) => ({ id: c.id, title: c.title, description: c.description }))}
      canBuild={agentsEnabled()}
      />
      <p className="muted mx-auto max-w-2xl px-6 pb-12 text-sm">
        Has your teacher given you a class code?{' '}
        <Link href="/classes" className="underline">
          Join your class
        </Link>
        .
      </p>
    </>
  );
}
