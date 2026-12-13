import { z } from 'zod';
import { endUserSession, requireUser } from '@/server/auth';
import { body, handler } from '@/server/http';
import { deleteAccount } from '@/server/privacy/data';

const Input = z.object({ password: z.string().min(1).max(200) });

/** Delete the account and all its data (Step 50). Works while waiting for consent too. */
export const DELETE = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { password } = await body(req, Input);
  await deleteAccount(user, password);
  await endUserSession();
  return { deleted: true };
});
