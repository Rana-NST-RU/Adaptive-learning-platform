// Test fixtures: each test gets its own learner (unique email), enrolled in
// the seeded course, with a session on its first question. Tests never share
// a learner, so they don't depend on each other's order.

import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, inject } from 'vitest';
import { db, schema } from '../../src/server/db';
import { enroll, nextStep, startSession, type StepView } from '../../src/server/learner/service';

export const courseId = () => inject('seedCourseId');
/** Probability Foundations, the second seed course (Step 48). */
export const probCourseId = () => inject('probCourseId');

export async function newUser() {
  const [user] = await db
    .insert(schema.users)
    // Verified, as most existing tests assume; accounts.test.ts makes unverified ones.
    .values({ email: `it-${randomUUID()}@test.local`, name: 'Integration learner', passwordHash: 'not-a-real-hash', emailVerifiedAt: new Date() })
    .returning();
  return user!;
}

/**
 * A learner on their first practice question. Placement is switched off unless
 * asked for, so practice-path tests see practice questions (placement has its
 * own tests in placement.test.ts).
 */
export async function newLearner({ placement = false, course = courseId() } = {}) {
  const user = await newUser();
  await enroll(user!.id, course);
  if (!placement) {
    await db
      .update(schema.enrollments)
      .set({ placement: { status: 'skipped', belief: null } })
      .where(and(eq(schema.enrollments.userId, user!.id), eq(schema.enrollments.courseId, course)));
  }
  const step = await startSession(user!.id, course);
  return { userId: user!.id, sessionId: step.sessionId, step: await untilItem(user!.id, step) };
}

/** Skip lesson / break steps until the session shows a question. */
export async function untilItem(userId: string, step: StepView): Promise<StepView & { item: NonNullable<StepView['item']> }> {
  for (let i = 0; i < 10 && !step.item; i++) step = await nextStep(userId, step.sessionId);
  if (!step.item) throw new Error(`No question after 10 steps (last kind: ${step.kind})`);
  return step as StepView & { item: NonNullable<StepView['item']> };
}

export async function nextItem(userId: string, sessionId: string) {
  return untilItem(userId, await nextStep(userId, sessionId));
}

/** The full item row, including the key (never sent to clients). */
export async function itemRow(itemId: string) {
  return (await db.query.items.findFirst({ where: eq(schema.items.id, itemId) }))!;
}

export async function sessionRow(sessionId: string) {
  return (await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) }))!;
}

export async function wrongOption(itemId: string) {
  const it = await itemRow(itemId);
  return it.options.find((o) => o.id !== it.answer)!.id;
}

export const answer = (itemId: string, response: string, extra: { confidence?: number | null; latencyMs?: number } = {}) => ({
  itemId,
  response,
  confidence: extra.confidence ?? null,
  latencyMs: extra.latencyMs ?? 8_000,
});

/** Poll until `check` returns a truthy value (background jobs run in-process via the Conductor). */
export async function waitFor<T>(check: () => Promise<T | null | undefined | false>, what: string, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Wait until no job is running or ready to run, twice in a row (emit() is fire-and-forget). */
export async function jobsIdle(timeoutMs = 10_000) {
  let quiet = 0;
  await waitFor(
    async () => {
      const [row] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from jobs where status = 'running' or (status = 'queued' and run_after <= now())`,
      );
      quiet = row!.n === 0 ? quiet + 1 : 0;
      if (quiet < 3) await new Promise((r) => setTimeout(r, 60));
      return quiet >= 3;
    },
    'background jobs to finish',
    timeoutMs,
  );
}

/**
 * For tests of option ids and the misconceptions options carry: while the
 * calling file runs, the seed bank's short answers (Step 40) are retired and
 * its coding exercises (Step 47) flagged, so every question served is multiple
 * choice. Flagged items aren't served but the Author pipeline still counts
 * them, so its quotas match production. Restored afterwards.
 */
export function choiceItemsOnly() {
  let ids: string[] = [];
  beforeAll(async () => {
    const seedActive = (format: 'short_answer' | 'code_exercise') =>
      and(eq(schema.items.format, format), eq(schema.items.source, 'seed'), eq(schema.items.status, 'active'));
    const short = await db.update(schema.items).set({ status: 'retired' }).where(seedActive('short_answer')).returning({ id: schema.items.id });
    const code = await db.update(schema.items).set({ status: 'flagged' }).where(seedActive('code_exercise')).returning({ id: schema.items.id });
    ids = [...short, ...code].map((r) => r.id);
  });
  afterAll(async () => {
    if (ids.length) await db.update(schema.items).set({ status: 'active' }).where(inArray(schema.items.id, ids));
  });
}
