import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { body, handler } from '@/server/http';
import { joinCohort } from '@/server/cohorts/service';

// Joining a class with its code (Step 51). Open to accounts still waiting for
// approval: for an under-13 this is the only way in.
const Body = z.object({ code: z.string().trim().min(4).max(20), agreed: z.boolean() });

export const POST = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { code, agreed } = await body(req, Body);
  return joinCohort(user, code, agreed);
});
