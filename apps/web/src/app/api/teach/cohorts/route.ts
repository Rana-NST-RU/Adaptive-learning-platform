import { z } from 'zod';
import { requireRole } from '@/server/access';
import { body, handler } from '@/server/http';
import { createCohort, portalCohorts } from '@/server/cohorts/service';

// A teacher's classes (Step 51): list them, or open one on a course.
const Body = z.object({ name: z.string().trim().min(1).max(80), courseId: z.uuid() });

export const GET = handler(async () => portalCohorts(await requireRole('teacher')));

export const POST = handler(async (req: Request) => {
  const teacher = await requireRole('teacher');
  return createCohort(teacher, await body(req, Body));
});
