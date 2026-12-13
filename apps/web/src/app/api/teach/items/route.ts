import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { createItem, QuestionInput } from '@/server/review/service';

// A teacher writes a question (Step 53); it passes the Author's structural checks.
const Body = z.object({ conceptId: z.uuid(), question: QuestionInput, level: z.number(), bloom: z.string() });

export const POST = handler(async (req: Request) => {
  const user = await requireRole('teacher');
  const b = await body(req, Body);
  return createItem(user, b.conceptId, b.question, { level: b.level, bloom: b.bloom });
});
