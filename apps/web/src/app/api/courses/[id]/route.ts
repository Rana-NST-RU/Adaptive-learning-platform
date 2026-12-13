// Course status + the owner's recent agent activity (for the build progress page).
import { z } from 'zod';
import { and, desc, eq, gte, or } from 'drizzle-orm';
import { visibleCourses } from '@/server/learner/visibility';
import { db, schema } from '@/server/db';
import { requireUser, HttpError } from '@/server/auth';
import { handler } from '@/server/http';

export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const id = z.uuid().parse((await ctx.params).id);
  // The owner sees it while it builds; anyone else only if it is a course they may see (Phase J review: drafts and others' courses were readable by id).
  const course = await db.query.courses.findFirst({ where: and(eq(schema.courses.id, id), or(eq(schema.courses.ownerId, user.id), visibleCourses(user.id))) });
  if (!course) throw new HttpError(404, 'Course not found');
  const activity = await db
    .select({ agent: schema.agentRuns.agent, status: schema.agentRuns.status, summary: schema.agentRuns.summary, createdAt: schema.agentRuns.createdAt })
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.userId, user.id), gte(schema.agentRuns.createdAt, course.createdAt)))
    .orderBy(desc(schema.agentRuns.createdAt))
    .limit(12);
  const concepts = course.status === 'ready' ? await db.$count(schema.concepts, eq(schema.concepts.courseId, id)) : 0;
  return { id: course.id, title: course.title, description: course.description, status: course.status, concepts, activity };
});
