// Which courses a learner may see: ready-made courses, their own agent-built
// ones, and (Step 51) the course of any open class they are an active member of.
import 'server-only';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { schema } from '../db';

export function visibleCourses(userId: string) {
  return and(
    eq(schema.courses.status, 'ready'),
    or(
      isNull(schema.courses.ownerId),
      eq(schema.courses.ownerId, userId),
      sql`exists (select 1 from ${schema.cohortMembers} m join ${schema.cohorts} c on c.id = m.cohort_id
        where m.user_id = ${userId} and m.status = 'active' and c.closed_at is null and c.course_id = ${schema.courses.id})`,
    ),
  );
}
