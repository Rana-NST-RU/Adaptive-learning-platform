import { z } from 'zod';
import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { clearGoal } from '@/server/cohorts/actions';

/** Clears a focus (Step 55). */
export const DELETE = handler(async (_req: Request, ctx: { params: Promise<{ id: string; goalId: string }> }) => {
  const user = await requireRole('teacher');
  const p = await ctx.params;
  return clearGoal(user, z.uuid().parse(p.id), z.uuid().parse(p.goalId));
});
