import { z } from 'zod';
import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { approveMember, removeMember } from '@/server/cohorts/service';

type Ctx = { params: Promise<{ id: string; userId: string }> };
const ids = async (ctx: Ctx) => {
  const p = await ctx.params;
  return [z.uuid().parse(p.id), z.uuid().parse(p.userId)] as const;
};

/** The teacher confirms a waiting learner is in the class (records the school's consent for an under-16). */
export const POST = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  const [cohortId, userId] = await ids(ctx);
  return approveMember(user, cohortId, userId);
});

/** The teacher removes a learner, or declines a waiting one. */
export const DELETE = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  const [cohortId, userId] = await ids(ctx);
  return removeMember(user, cohortId, userId);
});
