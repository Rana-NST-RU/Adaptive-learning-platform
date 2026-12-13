import { z } from 'zod';
import { requireRole } from '@/server/access';
import { runTrace } from '@/server/admin/console';
import { handler } from '@/server/http';

// One run's full trace (Step 56). Every opening is recorded in admin_actions.
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireRole('admin');
  const { id } = await ctx.params;
  return runTrace(admin, z.uuid().parse(id));
});
