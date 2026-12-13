import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { approveItem, editItem, itemForReview, QuestionInput, retireItem } from '@/server/review/service';

// One question under review (Step 53): read it, edit it, approve or retire it.
type Ctx = { params: Promise<{ id: string }> };
const idOf = async (ctx: Ctx) => z.uuid().parse((await ctx.params).id);

export const GET = handler(async (_req: Request, ctx: Ctx) => itemForReview(await requireRole('teacher'), await idOf(ctx)));

export const PUT = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  return editItem(user, await idOf(ctx), await body(req, QuestionInput));
});

const Action = z.object({ action: z.enum(['approve', 'retire']) });

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  const id = await idOf(ctx);
  const { action } = await body(req, Action);
  return action === 'approve' ? approveItem(user, id) : retireItem(user, id);
});
