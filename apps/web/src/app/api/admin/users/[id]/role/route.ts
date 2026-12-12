import { z } from 'zod';
import { requireRole } from '@/server/access';
import { setRole } from '@/server/admin/roles';
import { body, handler } from '@/server/http';

// The portal only moves people between learner and teacher (admins come from scripts/set-role.ts).
const Body = z.object({ role: z.enum(['learner', 'teacher']) });

export const PUT = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const actor = await requireRole('admin');
  const { id } = await ctx.params;
  const { role } = await body(req, Body);
  return setRole(z.uuid().parse(id), role, { via: 'portal', actor });
});
