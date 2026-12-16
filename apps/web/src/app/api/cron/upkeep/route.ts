import { cronRefusal } from '@/server/cron';
import { kick } from '@/server/conductor';
import { handler } from '@/server/http';
import { runItemUpkeep } from '@/server/upkeep/service';

// Daily item-bank upkeep (Phase J): call once a day with `Authorization: Bearer $CRON_SECRET`.
const run = handler(async (req: Request) => {
  const refused = cronRefusal(req, 'Item upkeep');
  if (refused) return refused;
  const report = await runItemUpkeep({ apply: true });
  if (report.refills) kick();
  return report;
});

export const GET = run;
export const POST = run;
