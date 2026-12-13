import { z } from 'zod';
import { changePassword } from '@/server/accounts';
import { currentSessionId, requireUser } from '@/server/auth';
import { body, handler } from '@/server/http';

export const POST = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { current, next } = await body(req, z.object({ current: z.string().min(1).max(200), next: z.string().max(200) }));
  return changePassword(user, current, next, await currentSessionId());
});
