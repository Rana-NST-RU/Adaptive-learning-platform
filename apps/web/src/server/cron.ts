import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

// Shared guard for scheduled routes (reminders since Step 45, retention since
// Step 50): `Authorization: Bearer $CRON_SECRET`, and 503 until it is set.

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A Response to return when the call isn't allowed, or null to go ahead. */
export function cronRefusal(req: Request, what: string): Response | null {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: `${what}: not configured (CRON_SECRET unset)` }, { status: 503 });
  if (!authorised(req)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  return null;
}
