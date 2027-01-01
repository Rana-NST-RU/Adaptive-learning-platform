import { cronRefusal } from '@/server/cron';
import { handler } from '@/server/http';
import { runMonitor } from '@/server/obs/monitor';

// Hourly monitor (Phase J observability): call with `Authorization: Bearer $CRON_SECRET`.
const run = handler(async (req: Request) => {
  const refused = cronRefusal(req, 'Monitor');
  if (refused) return refused;
  return runMonitor();
});

export const GET = run;
export const POST = run;
