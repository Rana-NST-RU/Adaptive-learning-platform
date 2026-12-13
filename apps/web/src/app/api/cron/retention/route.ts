import { cronRefusal } from '@/server/cron';
import { handler } from '@/server/http';
import { runRetention } from '@/server/privacy/retention';

// Daily data retention (Step 50): call once a day with `Authorization: Bearer $CRON_SECRET`.
const run = handler(async (req: Request) => cronRefusal(req, 'Retention') ?? runRetention());

export const GET = run;
export const POST = run;
