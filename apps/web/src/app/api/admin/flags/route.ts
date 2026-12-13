import { z } from 'zod';
import { requireRole } from '@/server/access';
import { flagsView, setFlag } from '@/server/admin/console';
import { body, handler } from '@/server/http';

// Feature flags (Step 56): they only narrow what the server's environment allows.
const Body = z.object({ key: z.enum(['agents', 'provider', 'web_search', 'reminders']), value: z.string().max(20) });

export const GET = handler(async () => {
  await requireRole('admin');
  return flagsView();
});

export const PUT = handler(async (req: Request) => {
  const admin = await requireRole('admin');
  const { key, value } = await body(req, Body);
  await setFlag(admin, key, value);
  return flagsView();
});
