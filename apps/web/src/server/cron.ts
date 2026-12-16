import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

// Shared guard for routes called by machines: scheduled ones (reminders since
// Step 45, retention since Step 50) with `Authorization: Bearer $CRON_SECRET`,
// and CI's eval reports (Phase J) with their own token. 503 until it is set.

function authorised(req: Request, secret: string): boolean {
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A Response to return when the call isn't allowed, or null to go ahead. */
export function bearerRefusal(req: Request, what: string, envName: 'CRON_SECRET' | 'EVAL_HISTORY_TOKEN'): Response | null {
  const secret = process.env[envName];
  if (!secret) return NextResponse.json({ error: `${what}: not configured (${envName} unset)` }, { status: 503 });
  if (!authorised(req, secret)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  return null;
}

export const cronRefusal = (req: Request, what: string) => bearerRefusal(req, what, 'CRON_SECRET');
