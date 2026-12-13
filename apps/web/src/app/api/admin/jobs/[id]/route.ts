import { z } from 'zod';
import { requireRole } from '@/server/access';
import { requeueJob } from '@/server/admin/console';
import { kick } from '@/server/conductor';
import { handler } from '@/server/http';

// Re-queue a failed job (Step 56), then wake the queue.
export const POST = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireRole('admin');
  const { id } = await ctx.params;
  await requeueJob(admin, z.uuid().parse(id));
  kick();
  return { ok: true };
});
