import { requireRole } from '@/server/access';
import { handler } from '@/server/http';
import { reviewQueue } from '@/server/review/service';

/** Questions needing a look (Step 53), in the courses this teacher reviews. */
export const GET = handler(async () => reviewQueue(await requireRole('teacher')));
