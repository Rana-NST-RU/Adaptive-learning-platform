import { requireRole } from '@/server/access';
import { listUsers } from '@/server/admin/roles';
import { handler } from '@/server/http';

export const GET = handler(async (req: Request) => {
  await requireRole('admin');
  const q = new URL(req.url).searchParams.get('q') ?? '';
  return listUsers(q.slice(0, 100));
});
