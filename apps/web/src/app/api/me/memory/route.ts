import { z } from 'zod';
import { requireUser } from '@/server/auth';
import { body, handler } from '@/server/http';
import { deleteMemoryNote } from '@/server/privacy/data';

const Input = z.object({ at: z.string().min(1).max(40) });

/** Delete one of the assistants' notes about the learner (Step 50). */
export const DELETE = handler(async (req: Request) => {
  const user = await requireUser({ pendingOk: true });
  const { at } = await body(req, Input);
  return deleteMemoryNote(user.id, at);
});
