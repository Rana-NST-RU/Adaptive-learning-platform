// Whether a learner may use the app yet (Step 50). Separate from consent.ts so
// auth.ts can use it without an import cycle.

import 'server-only';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { consentCovers, consentNeeded, type Birth } from './age';

export type ConsentState = 'ok' | 'parent' | 'school';

/** 'ok', or whose consent the learner still needs. */
export async function consentState(user: Birth & { id: string }, now = new Date()): Promise<ConsentState> {
  const needed = consentNeeded(user, now);
  if (!needed) return 'ok';
  const granted = await db
    .select({ kind: schema.consents.kind })
    .from(schema.consents)
    .where(and(eq(schema.consents.userId, user.id), eq(schema.consents.status, 'granted')));
  return granted.some((g) => consentCovers(g.kind, needed)) ? 'ok' : needed;
}
