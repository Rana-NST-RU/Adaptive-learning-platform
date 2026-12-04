// Placement control. POST {action: "stop"} ends placement now: the answers
// given so far still place the learner, and practice starts from there.
import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { handler, body } from '@/server/http';
import { stopPlacement } from '@/server/learner/service';

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  await body(req, z.object({ action: z.literal('stop') }));
  return stopPlacement(user.id, z.uuid().parse(id));
});
