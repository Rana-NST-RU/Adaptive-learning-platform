import { z } from 'zod';
import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { learnerProgress } from '@/server/cohorts/progress';

/** One learner in the class, on the class's course only (Step 52). */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string; userId: string }> }) => {
  const user = await requireRole('teacher');
  const p = await ctx.params;
  return learnerProgress(user, z.uuid().parse(p.id), z.uuid().parse(p.userId));
});
