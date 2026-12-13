import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { addTeacherNote, MAX_NOTE, resetPlacement } from '@/server/cohorts/actions';
import { learnerProgress } from '@/server/cohorts/progress';

/** One learner in the class, on the class's course only (Step 52). */
export const GET = handler(async (_req: Request, ctx: { params: Promise<{ id: string; userId: string }> }) => {
  const user = await requireRole('teacher');
  const p = await ctx.params;
  return learnerProgress(user, z.uuid().parse(p.id), z.uuid().parse(p.userId));
});

// Teacher actions on one learner (Step 55): restart their placement, or leave a note for the Tutor and Coach.
const Action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reset_placement') }),
  z.object({ action: z.literal('note'), note: z.string().max(MAX_NOTE + 100) }),
]);

export const POST = handler(async (req: Request, ctx: { params: Promise<{ id: string; userId: string }> }) => {
  const user = await requireRole('teacher');
  const p = await ctx.params;
  const [cohortId, userId] = [z.uuid().parse(p.id), z.uuid().parse(p.userId)];
  const a = await body(req, Action);
  return a.action === 'reset_placement' ? resetPlacement(user, cohortId, userId) : addTeacherNote(user, cohortId, userId, a.note);
});
