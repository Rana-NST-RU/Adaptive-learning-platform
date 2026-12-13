import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { cohortGoals, setGoal } from '@/server/cohorts/actions';

// The class's focus (Step 55): concepts to work on, for the whole class or one
// learner, optionally by a date. The Director's plan rules honour it.
type Ctx = { params: Promise<{ id: string }> };
const Body = z.object({ userId: z.uuid().nullable(), conceptIds: z.array(z.uuid()), deadline: z.string().nullable() });

export const GET = handler(async (_req: Request, ctx: Ctx) => cohortGoals(await requireRole('teacher'), z.uuid().parse((await ctx.params).id)));

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  return setGoal(user, z.uuid().parse((await ctx.params).id), await body(req, Body));
});
