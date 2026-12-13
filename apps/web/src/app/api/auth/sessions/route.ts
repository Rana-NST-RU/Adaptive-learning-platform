import { z } from 'zod';
import { liveSessions } from '@/server/accounts';
import { currentSessionId, requireUser, revokeSessions } from '@/server/auth';
import { body, handler } from '@/server/http';

export const GET = handler(async () => {
  const user = await requireUser({ pendingOk: true });
  return liveSessions(user.id, await currentSessionId());
});

/** Sign out every other browser. */
export const POST = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  await body(req, z.object({ action: z.literal('sign_out_others') }));
  return { signedOut: await revokeSessions(user.id, await currentSessionId()) };
});
