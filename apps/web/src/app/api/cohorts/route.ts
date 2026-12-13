import { requireUser } from '@/server/auth';
import { handler } from '@/server/http';
import { myCohorts } from '@/server/cohorts/service';

/** The learner's classes (Step 51), including ones still waiting for the teacher. Open to accounts waiting for approval. */
export const GET = handler(async () => myCohorts((await requireUser({ pendingOk: true })).id));
