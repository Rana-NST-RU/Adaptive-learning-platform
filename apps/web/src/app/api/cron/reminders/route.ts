import { cronRefusal } from '@/server/cron';
import { handler } from '@/server/http';
import { sendDueReminders } from '@/server/reminders/send';

// Hourly review-reminder run (Step 45). Call it from a scheduler (Vercel Cron,
// GitHub Actions, any cron) with `Authorization: Bearer $CRON_SECRET`.
// Disabled (503) until CRON_SECRET is set.

const run = handler(async (req: Request) => cronRefusal(req, 'Reminders') ?? sendDueReminders());

export const GET = run;
export const POST = run;
