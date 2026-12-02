// Test fixtures: each test gets its own learner (unique email), enrolled in
// the seeded course, with a session on its first question. Tests never share
// a learner, so they don't depend on each other's order.

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { inject } from 'vitest';
import { db, schema } from '../../src/server/db';
import { enroll, nextStep, startSession, type StepView } from '../../src/server/learner/service';

export const courseId = () => inject('seedCourseId');

export async function newLearner() {
  const [user] = await db
    .insert(schema.users)
    .values({ email: `it-${randomUUID()}@test.local`, name: 'Integration learner', passwordHash: 'not-a-real-hash' })
    .returning();
  await enroll(user!.id, courseId());
  const step = await startSession(user!.id, courseId());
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
