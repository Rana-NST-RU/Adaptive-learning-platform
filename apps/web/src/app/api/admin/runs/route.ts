import { requireRole } from '@/server/access';
import { runLog } from '@/server/admin/console';
import { handler } from '@/server/http';

// The agent-run log (Step 56): metadata only; ?agent=, ?status=, ?before=ISO time.
export const GET = handler(async (req: Request) => {
  await requireRole('admin');
  const q = new URL(req.url).searchParams;
  const before = q.get('before') ? new Date(q.get('before')!) : undefined;
  return runLog({ agent: q.get('agent') ?? undefined, status: q.get('status') ?? undefined, before: before && !isNaN(+before) ? before : undefined });
});
