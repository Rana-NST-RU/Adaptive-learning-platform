import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { addPrerequisite, curriculumView, publishCourse, removePrerequisite, reorderConcepts } from '@/server/curriculum/service';

// A course's curriculum for its owner (or an admin), Step 54: read it, reorder
// concepts, add or remove prerequisites, publish it for classes.
type Ctx = { params: Promise<{ id: string }> };
const idOf = async (ctx: Ctx) => z.uuid().parse((await ctx.params).id);

export const GET = handler(async (_req: Request, ctx: Ctx) => curriculumView(await requireRole('teacher'), await idOf(ctx)));

const Change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reorder'), order: z.array(z.uuid()) }),
  z.object({ action: z.literal('add_prerequisite'), from: z.uuid(), to: z.uuid() }),
  z.object({ action: z.literal('remove_prerequisite'), from: z.uuid(), to: z.uuid() }),
  z.object({ action: z.literal('publish') }),
]);

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireRole('teacher');
  const id = await idOf(ctx);
  const c = await body(req, Change);
  switch (c.action) {
    case 'reorder':
      return reorderConcepts(user, id, c.order);
    case 'add_prerequisite':
      return addPrerequisite(user, id, c.from, c.to);
    case 'remove_prerequisite':
      return removePrerequisite(user, id, c.from, c.to);
    case 'publish':
      return publishCourse(user, id);
  }
});
