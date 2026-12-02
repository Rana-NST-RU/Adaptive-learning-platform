import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { handler, body } from '@/server/http';
import { getHint } from '@/server/learner/service';

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  // The server owns the ladder position; any client-sent level is ignored.
  const { itemId } = await body(req, z.object({ itemId: z.uuid() }));
  return getHint(user.id, z.uuid().parse(id), itemId);
});
