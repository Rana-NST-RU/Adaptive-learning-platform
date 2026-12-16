import { z } from 'zod';
import { HttpError } from '@/server/auth';
import { bearerRefusal } from '@/server/cron';
import { reportSchema } from '@/server/evals/drift';
import { recordEvalReports } from '@/server/evals/history';
import { handler } from '@/server/http';

// CI stores its eval reports here (Phase J) with `Authorization: Bearer $EVAL_HISTORY_TOKEN`.
// Its own token, not CRON_SECRET: CI must not be able to send reminders or run retention.
const MAX_BYTES = 4_000_000;
const Body = z.object({ reports: z.array(reportSchema).min(1).max(50) });

export const POST = handler(async (req: Request) => {
  const refused = bearerRefusal(req, 'Eval history', 'EVAL_HISTORY_TOKEN');
  if (refused) return refused;
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) throw new HttpError(413, 'Too large');
  const text = await req.text();
  if (text.length > MAX_BYTES) throw new HttpError(413, 'Too large');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Expected a JSON body');
  }
  return recordEvalReports(Body.parse(json).reports);
});
