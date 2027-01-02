// Which courses a learner may see: ready-made courses, their own agent-built
// ones, and (Step 51) the course of any open class they are an active member of.
// A course whose owner deleted their account has no owner either, but it is not
// ready-made: it stays only for learners already enrolled in it (Phase J privacy),
// so a private course built from someone's own material never becomes public.
import 'server-only';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { schema } from '../db';

export function visibleCourses(userId: string) {
  return and(
    eq(schema.courses.status, 'ready'),
    or(
      and(isNull(schema.courses.ownerId), eq(schema.courses.source, 'seed')),
      eq(schema.courses.ownerId, userId),
      and(
        isNull(schema.courses.ownerId),
        sql`exists (select 1 from ${schema.enrollments} e where e.user_id = ${userId} and e.course_id = ${schema.courses.id})`,
      ),
      sql`exists (select 1 from ${schema.cohortMembers} m join ${schema.cohorts} c on c.id = m.cohort_id
        where m.user_id = ${userId} and m.status = 'active' and c.closed_at is null and c.course_id = ${schema.courses.id})`,
    ),
  );
}
