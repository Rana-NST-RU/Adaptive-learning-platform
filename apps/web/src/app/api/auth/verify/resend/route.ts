import { requireUser } from '@/server/auth';
import { sendVerification } from '@/server/accounts';
import { handler } from '@/server/http';

export const POST = handler(async () => {
  const user = await requireUser({ pendingOk: true });
  return sendVerification(user);
});
