import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { body, handler } from '@/server/http';
import { requestParentConsent } from '@/server/privacy/consent';

const Input = z.object({ parentEmail: z.string().trim().toLowerCase().email().max(200) });

/** A 13–15-year-old asks a parent to approve their account (Step 50). */
export const POST = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { parentEmail } = await body(req, Input);
  return requestParentConsent(user, parentEmail);
});
