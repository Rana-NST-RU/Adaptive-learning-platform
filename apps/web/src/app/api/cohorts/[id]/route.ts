import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { handler } from '@/server/http';
import { leaveCohort } from '@/server/cohorts/service';

/** Leaves a class (Step 51). Any school approval it gave ends with it. */
export const DELETE = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser({ pendingOk: true });
  return leaveCohort(user, z.uuid().parse((await ctx.params).id));
});
