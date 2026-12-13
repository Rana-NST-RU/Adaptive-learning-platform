import { z } from 'zod';
import { HttpError, requireUser } from '@/server/auth';
import { check, LIMITS, record } from '@/server/ratelimit';
import { body, handler } from '@/server/http';
import { joinCohort } from '@/server/cohorts/service';

// Joining a class with its code (Step 51). Open to accounts still waiting for
// approval: for an under-13 this is the only way in.
const Body = z.object({ code: z.string().trim().min(4).max(20), agreed: z.boolean() });

export const POST = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { code, agreed } = await body(req, Body);
  await check(LIMITS.joinFail, user.id, 'Too many wrong codes. Check the code with your teacher and try again in an hour.');
  try {
    return await joinCohort(user, code, agreed);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) await record(LIMITS.joinFail, user.id);
    throw e;
  }
});
