import { z } from 'zod';
import { requireRole } from '@/server/access';
import { resolveError } from '@/server/admin/monitoring';
import { body, handler } from '@/server/http';

// Resolve an error group, or open it again (Phase J observability).
export const PUT = handler(async (req: Request, ctx: { params: Promise<{ fingerprint: string }> }) => {
  const admin = await requireRole('admin');
  const { fingerprint } = await ctx.params;
  const { resolved } = await body(req, z.object({ resolved: z.boolean() }));
  await resolveError(
    admin,
    z
      .string()
      .regex(/^[0-9a-f]{16}$/)
      .parse(fingerprint),
    resolved,
  );
  return { ok: true };
});
