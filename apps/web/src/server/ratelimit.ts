// Rate limits for sign-in, sign-up and emailed links (Phase J), counted in
// Postgres so they hold across server instances. Each attempt is a row in
// rate_events; the retention job prunes rows older than a day.

import 'server-only';
import { and, count, eq, gte } from 'drizzle-orm';
import { db, schema } from './db';
import { HttpError } from './auth';

export interface Limit {
  bucket: string;
  max: number;
  windowMs: number;
}

const MIN = 60_000;
/**
 * Per-address limits are sized for a school: a whole class signs up or in
 * from one network address at once. They only stop floods; per-account limits
 * (failed sign-ins, reset emails) are what stop guessing and spam.
 */
export const LIMITS = {
  /** Every sign-in attempt from one address. */
  loginIp: { bucket: 'login_ip', max: 300, windowMs: 15 * MIN },
  /** Failed sign-ins for one account: slows password guessing without locking the owner out for long. */
  loginFail: { bucket: 'login_fail', max: 5, windowMs: 15 * MIN },
  registerIp: { bucket: 'register_ip', max: 100, windowMs: 60 * MIN },
  resetEmail: { bucket: 'reset_email', max: 3, windowMs: 60 * MIN },
  resetIp: { bucket: 'reset_ip', max: 30, windowMs: 60 * MIN },
  verifyUser: { bucket: 'verify_user', max: 3, windowMs: 60 * MIN },
  /** Tutor messages per learner: a burst limit on top of the daily token budget (Phase J). */
  tutorBurst: { bucket: 'tutor_burst', max: 15, windowMs: 5 * MIN },
  /** Course builds started per account per day: each one is the most expensive thing the agents do. */
  buildDay: { bucket: 'build_day', max: 3, windowMs: 24 * 60 * MIN },
  /** Wrong class codes per account: codes are 40 bits, so this keeps guessing hopeless. */
  joinFail: { bucket: 'join_fail', max: 10, windowMs: 60 * MIN },
  /** Browser error reports from one address (Phase J observability): enough to see a broken page, not enough to flood the table. */
  clientErrors: { bucket: 'client_errors', max: 30, windowMs: 10 * MIN },
} satisfies Record<string, Limit>;

export async function attempts(limit: Limit, key: string, now = new Date()): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(schema.rateEvents)
    .where(
      and(eq(schema.rateEvents.bucket, limit.bucket), eq(schema.rateEvents.key, key), gte(schema.rateEvents.at, new Date(now.getTime() - limit.windowMs))),
    );
  return row?.n ?? 0;
}

export async function record(limit: Limit, key: string, now = new Date()) {
  await db.insert(schema.rateEvents).values({ bucket: limit.bucket, key, at: now });
}

/** 429 when `key` already used up `limit` in its window. */
export async function check(limit: Limit, key: string, message = 'Too many attempts. Wait a few minutes and try again.', now = new Date()) {
  if ((await attempts(limit, key, now)) >= limit.max) throw new HttpError(429, message);
}

/** Check, then count this attempt. */
export async function take(limit: Limit, key: string, message?: string, now = new Date()) {
  await check(limit, key, message, now);
  await record(limit, key, now);
}

/**
 * The client's address. Behind a proxy (any real deployment) the first
 * X-Forwarded-For entry is set by the proxy; without one the header can be
 * forged, so per-account limits (failed sign-ins, reset emails) carry the
 * weight and per-address limits only add a second line.
 */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (fwd || req.headers.get('x-real-ip') || 'local').slice(0, 64);
}
