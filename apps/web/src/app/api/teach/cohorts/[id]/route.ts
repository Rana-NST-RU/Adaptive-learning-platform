import { z } from 'zod';
import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { closeCohort, cohortDetail } from '@/server/cohorts/service';

type Ctx = { params: Promise<{ id: string }> };

/** One of the teacher's classes: code and learners. */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  return cohortDetail(user, z.uuid().parse((await ctx.params).id));
});

/** Closes the class: every learner leaves it, and the school consents it gave are withdrawn. */
export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  return closeCohort(user, z.uuid().parse((await ctx.params).id));
});
