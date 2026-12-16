import { z } from 'zod';
import { requireRole } from '@/server/access';
import { acceptEvalRun } from '@/server/evals/history';
import { handler } from '@/server/http';

// Accept a drifted eval run's numbers as the new normal (Phase J).
export const POST = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireRole('admin');
  await acceptEvalRun(admin, z.uuid().parse((await ctx.params).id));
  return { ok: true };
});
