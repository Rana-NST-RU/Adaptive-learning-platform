import { z } from 'zod';
import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { classProgress } from '@/server/cohorts/progress';

/** The class's progress (Step 52): mastery grid, who looks stuck, common mix-ups, activity. */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireRole('teacher');
  return classProgress(user, z.uuid().parse((await ctx.params).id));
});
