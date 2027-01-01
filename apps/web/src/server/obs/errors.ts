// Error tracking (Phase J observability), kept in our own database so it works
// on any host and sends nothing to a third party. Server errors come from
// server/http.ts (API routes) and instrumentation.ts `onRequestError` (pages);
// browser errors from POST /api/errors. Repeats of one error share a row
// (server/obs/scrub.ts `fingerprint`). Recording never throws: a failure to
// record is logged and the original error handling carries on.

import { sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { buildInfo } from '../build-info';
import { fingerprint, normaliseRoute, scrub, STACK_MAX } from './scrub';

export interface ErrorReport {
  source: 'server' | 'client';
  name?: string;
  message?: string;
  stack?: string | null;
  route?: string | null;
  digest?: string | null;
}

/** An unknown thrown value as a report: Error instances keep their name, message, stack and digest. */
export function reportOf(e: unknown, source: ErrorReport['source'], route?: string | null): ErrorReport {
  if (e instanceof Error) return { source, name: e.name, message: e.message, stack: e.stack ?? null, route, digest: (e as { digest?: string }).digest ?? null };
  return { source, name: 'NonError', message: typeof e === 'string' ? e : (JSON.stringify(e) ?? String(e)), route };
}

/** Store one error (scrubbed), or count a repeat. Returns the fingerprint, or null when it couldn't be recorded. */
export async function recordError(r: ErrorReport, now = new Date()): Promise<string | null> {
  try {
    const name = scrub(r.name || 'Error', 100);
    const message = scrub(r.message || '(no message)');
    const stack = r.stack ? scrub(r.stack, STACK_MAX) : null;
    const fp = fingerprint({ source: r.source, name, message, stack });
    const row = {
      source: r.source,
      name,
      message,
      stack,
      route: normaliseRoute(r.route),
      digest: r.digest ? scrub(r.digest, 100) : null,
      release: buildInfo().version,
    };
    const t = schema.appErrors;
    await db
      .insert(t)
      .values({ fingerprint: fp, ...row, firstSeen: now, lastSeen: now })
      .onConflictDoUpdate({
        target: t.fingerprint,
        set: {
          ...row,
          count: sql`${t.count} + 1`,
          lastSeen: now,
          reopenedAt: sql`case when ${t.resolvedAt} is not null then ${now.toISOString()}::timestamptz else ${t.reopenedAt} end`,
          resolvedAt: null,
          resolvedBy: null,
        },
      });
    return fp;
  } catch (failure) {
    console.error('[errors] could not record an error:', (failure as Error).message);
    return null;
  }
}

/** Record a thrown value from the server. */
export function captureError(e: unknown, route?: string | null): Promise<string | null> {
  return recordError(reportOf(e, 'server', route));
}
