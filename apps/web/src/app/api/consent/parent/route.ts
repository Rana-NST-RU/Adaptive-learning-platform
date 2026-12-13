import { z } from 'zod';
import { body, handler } from '@/server/http';
import { decideParentConsent } from '@/server/privacy/consent';

const Input = z.object({ token: z.string().min(1).max(200), decision: z.enum(['approve', 'decline', 'withdraw']) });

/** A parent's decision from their emailed link (Step 50). No sign-in: the link's token is the credential. */
export const POST = handler(async (req: Request) => {
  const { token, decision } = await body(req, Input);
  return decideParentConsent(token, decision);
});
