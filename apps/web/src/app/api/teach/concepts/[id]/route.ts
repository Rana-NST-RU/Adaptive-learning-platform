import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { linkMaterial, renameConcept, rerunAuthor, splitConcept } from '@/server/curriculum/service';

// One concept of a course the teacher edits (Step 54): rename, split, link
// material, or ask the Author for more questions.
const Change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rename'), name: z.string().max(120), summary: z.string().max(600) }),
  z.object({ action: z.literal('split'), name: z.string().max(120), summary: z.string().max(600), itemIds: z.array(z.uuid()), chunkIds: z.array(z.uuid()) }),
  z.object({ action: z.literal('link_material'), chunkIds: z.array(z.uuid()) }),
  z.object({ action: z.literal('rerun_author') }),
]);

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireRole('teacher');
  const id = z.uuid().parse((await ctx.params).id);
  const c = await body(req, Change);
  switch (c.action) {
    case 'rename':
      return renameConcept(user, id, c);
    case 'split':
      return splitConcept(user, id, c);
    case 'link_material':
      return linkMaterial(user, id, c.chunkIds);
    case 'rerun_author':
      return rerunAuthor(user, id);
  }
});
