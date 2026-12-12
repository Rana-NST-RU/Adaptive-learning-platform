import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { handler } from '@/server/http';
import { sendDueReminders } from '@/server/reminders/send';

// Hourly review-reminder run (Step 45). Call it from a scheduler (Vercel Cron,
// GitHub Actions, any cron) with `Authorization: Bearer $CRON_SECRET`.
// Disabled (503) until CRON_SECRET is set.

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const run = handler(async (req: Request) => {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'Reminders are not configured (CRON_SECRET unset)' }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  return sendDueReminders();
});

export const GET = run;
export const POST = run;
