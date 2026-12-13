// What a portal user may see (Step 49): a teacher sees only what they own, an
// admin sees everything. Cohorts (Step 51) are scoped the same way.

import 'server-only';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '../db';
import type { CurrentUser } from '../auth';

/** Courses a teacher owns, or every course for an admin. */
export async function portalCourses(user: CurrentUser) {
  return db
    .select({
      id: schema.courses.id,
      title: schema.courses.title,
      source: schema.courses.source,
      status: schema.courses.status,
      ownerId: schema.courses.ownerId,
      publishedAt: schema.courses.publishedAt,
    })
    .from(schema.courses)
    .where(user.role === 'admin' ? undefined : eq(schema.courses.ownerId, user.id))
    .orderBy(desc(schema.courses.createdAt));
}
