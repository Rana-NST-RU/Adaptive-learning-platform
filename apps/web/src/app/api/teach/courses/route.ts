import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { portalCourses } from '@/server/portal/scope';

export const GET = handler(async () => portalCourses(await requireRole('teacher')));
