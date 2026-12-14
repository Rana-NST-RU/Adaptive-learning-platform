// Placement in production (Step 28): enrolment starts it, probes update only
// the stored belief, finishing writes the placed states, the learner can stop
// early, and hints and the tutor stay closed on a probe. Probe answers are
// marked as placement and kept out of practice totals (Step 37).

import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { effectiveMastery, PLACEMENT } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import { ENGINE_STAMP } from '../../src/server/learner/engine-version';
import { endSession, enroll, getHint, nextStep, startSession, stopPlacement, submitAnswer, type StepView } from '../../src/server/learner/service';
import { answer, choiceItemsOnly, courseId, itemRow, newUser, sessionRow } from './helpers';

async function learnerAt(level: number) {
  const user = await newUser();
  await db.insert(schema.learnerProfiles).values({ userId: user.id, selfRatedLevel: level });
  await enroll(user.id, courseId());
  const step = await startSession(user.id, courseId());
  return { userId: user.id, sessionId: step.sessionId, step };
}

const enrolment = async (userId: string) =>
  (await db.query.enrollments.findFirst({ where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId())) }))!;

const states = async (userId: string) => db.select().from(schema.conceptStates).where(eq(schema.conceptStates.userId, userId));

async function respond(itemId: string, right: boolean) {
  const it = await itemRow(itemId);
  if (right) return it.answer;
  return it.options.length ? it.options.find((o) => o.id !== it.answer)!.id : 'no idea';
}

/** Answer every probe right or wrong until placement says it is done. */
async function runPlacement(userId: string, sessionId: string, first: StepView, right: boolean) {
  let step = first;
  const items: string[] = [];
  for (let i = 0; i < PLACEMENT.maxQuestions + 1; i++) {
    expect(step.kind).toBe('placement');
    expect(step.placement).toMatchObject({ asked: i, max: PLACEMENT.maxQuestions });
    items.push(step.item!.id);
    const fb = await submitAnswer(userId, sessionId, answer(step.item!.id, await respond(step.item!.id, right)));
    expect(fb.correct).toBe(right);
    expect(fb.placement).toMatchObject({ asked: i + 1 });
    if (fb.placement!.done) return { items, fb };
    step = await nextStep(userId, sessionId);
  }
  throw new Error('placement did not finish within its budget');
}


// These tests read option ids and option misconceptions (seed short answers are covered in answer-flow and agents tests).
choiceItemsOnly();

describe('placement', () => {
  it('probes a learner who is not new, updates only the belief, then writes placed states', async () => {
    const { userId, sessionId, step } = await learnerAt(3);
    expect((await enrolment(userId)).placement).toMatchObject({ status: 'active' });
    expect(step.kind).toBe('placement');
    expect(step.item).not.toBeNull();
    expect(step.ux).toMatchObject({ askConfidence: false, hintPolicy: 'after_attempt', tutorNudge: null });
    expect((await sessionRow(sessionId)).currentProbe).toBe(true);

    const first = await itemRow(step.item!.id);
    const before = await states(userId);
    const { items, fb } = await runPlacement(userId, sessionId, step, true);
    expect(items.length).toBeGreaterThanOrEqual(PLACEMENT.minQuestions);
    expect(items.length).toBeLessThanOrEqual(PLACEMENT.maxQuestions);
    expect(new Set(items).size).toBe(items.length);
    expect(fb.placement!.mastered).toBeGreaterThan(0);
    expect(fb.placement!.concepts).toBe(before.length);

    // Items are not calibrated on placement answers.
    const firstAfter = await itemRow(first.id);
    expect([firstAfter.difficulty, firstAfter.timesServed]).toEqual([first.difficulty, first.timesServed]);

    // Every answer is recorded, with the belief's estimates.
    const attempts = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(attempts).toHaveLength(items.length);
    expect(attempts.every((a) => a.pKnownAfter! > a.pKnownBefore!)).toBe(true);

    // Placed: all-correct answers start the learner well above the self-rating prior, probed concepts carry their counts.
    const after = await states(userId);
    const now = new Date();
    expect(after).toHaveLength(before.length);
    const prior = before[0]!.pKnown;
    expect(after.filter((s) => s.pKnown > prior)).toHaveLength(after.length);
    expect(after.filter((s) => effectiveMastery({ ...s, memory: null, lastSeenAt: null }, now) >= 0.8).length).toBe(fb.placement!.mastered);
    const probed = after.filter((s) => attempts.some((a) => a.conceptId === s.conceptId));
    expect(probed.every((s) => s.attempts === attempts.filter((a) => a.conceptId === s.conceptId).length)).toBe(true);

    const e = await enrolment(userId);
    expect(e.placement).toMatchObject({ status: 'done' });
    expect(e.placement!.belief!.answers).toHaveLength(items.length);

    // Practice takes over.
    const next = await nextStep(userId, sessionId);
    expect(next.kind).not.toBe('placement');
    expect(next.placement).toBeNull();
    expect((await sessionRow(sessionId)).currentProbe).toBe(false);
  });

  it('starts a learner who gets every probe wrong low, with the misconceptions their answers showed', async () => {
    const { userId, sessionId, step } = await learnerAt(4);
    const { fb } = await runPlacement(userId, sessionId, step, false);
    expect(fb.placement!.mastered).toBe(0);
    const after = await states(userId);
    expect(Math.max(...after.map((s) => s.pKnown))).toBeLessThan(0.5);
    const tagged = await db
      .select({ conceptId: schema.attempts.conceptId })
      .from(schema.attempts)
      .where(and(eq(schema.attempts.sessionId, sessionId), inArray(schema.attempts.conceptId, after.map((s) => s.conceptId))));
    expect(tagged.length).toBeGreaterThan(0);
    expect(after.some((s) => Object.keys(s.misconceptions).length > 0)).toBe(true);
  });

  it('keeps hints and the tutor closed on a probe, and takes each probe answer once', async () => {
    const { userId, sessionId, step } = await learnerAt(3);
    await expect(getHint(userId, sessionId, step.item!.id)).rejects.toThrow(/placement/);
    const response = await respond(step.item!.id, true);
    await submitAnswer(userId, sessionId, answer(step.item!.id, response));
    await expect(submitAnswer(userId, sessionId, answer(step.item!.id, response))).rejects.toThrow(/no longer active/);
    expect((await enrolment(userId)).placement!.belief!.answers).toHaveLength(1);
  });

  it('lets the learner stop early: the answers so far still place them', async () => {
    const { userId, sessionId, step } = await learnerAt(3);
    await submitAnswer(userId, sessionId, answer(step.item!.id, await respond(step.item!.id, true)));
    await nextStep(userId, sessionId);
    const r = await stopPlacement(userId, sessionId);
    expect(r.mastered).not.toBeNull();
    expect(r.concepts).toBe((await states(userId)).length);
    expect((await enrolment(userId)).placement).toMatchObject({ status: 'done', reason: 'stopped_by_learner' });
    expect((await sessionRow(sessionId)).currentItemId).toBeNull();
    expect((await nextStep(userId, sessionId)).kind).not.toBe('placement');
    expect(await stopPlacement(userId, sessionId)).toEqual({ mastered: null, concepts: null });
  });

  it('keeps placement answers out of practice totals and the session summary (Step 37)', async () => {
    const { userId, sessionId, step } = await learnerAt(3);
    const { items } = await runPlacement(userId, sessionId, step, false);
    // Every probe is stored and marked as placement.
    const probes = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(probes).toHaveLength(items.length);
    expect(probes.every((a) => a.placement)).toBe(true);

    // The first practice step starts counting from zero.
    const practice = await nextStep(userId, sessionId);
    expect(practice.kind).not.toBe('placement');
    expect(practice.progress).toMatchObject({ answered: 0, correct: 0 });
    await submitAnswer(userId, sessionId, answer(practice.item!.id, await respond(practice.item!.id, true)));
    expect((await nextStep(userId, sessionId)).progress).toMatchObject({ answered: 1, correct: 1 });

    const summary = await endSession(userId, sessionId);
    expect(summary).toMatchObject({ answered: 1, correct: 1, placement: items.length });
    const stored = await db.select().from(schema.attempts).where(and(eq(schema.attempts.sessionId, sessionId), eq(schema.attempts.placement, false)));
    expect(stored).toHaveLength(1);
  });

  it('skips placement for a learner who says they are new, and keeps the record on re-enrolling', async () => {
    const { userId, step } = await learnerAt(1);
    expect((await enrolment(userId)).placement).toEqual({ status: 'skipped', belief: null, reason: 'new_to_topic', level: 1, engineVersion: ENGINE_STAMP });
    expect(step.kind).not.toBe('placement');

    const other = await learnerAt(3);
    await enroll(other.userId, courseId());
    expect((await enrolment(other.userId)).placement).toMatchObject({ status: 'active' });
  });
});
