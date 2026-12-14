// Engine versioning (Phase J): live writes are stamped with the engine that
// computed them and record what each answer saw; replaying a learner's answers
// reproduces their stored states exactly; a learner computed under another
// engine is found, shown in a dry run without writing, recomputed and stamped
// on apply (or skipped if they answered meanwhile), or adopted as is; and a
// placement a teacher restarted stays replayable.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { PLACEMENT } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import type { CurrentUser } from '../../src/server/auth';
import { newJoinCode } from '../../src/server/cohorts/codes';
import { resetPlacement } from '../../src/server/cohorts/actions';
import { ENGINE_STAMP } from '../../src/server/learner/engine-version';
import { applyReplay, formatReport, migrateEngine, planEnrolment, staleEnrolments } from '../../src/server/learner/migrate';
import { replayEnrolment } from '../../src/server/learner/replay';
import { toState } from '../../src/server/learner/repo';
import { enroll, nextStep, startSession, submitAnswer, type StepView } from '../../src/server/learner/service';
import { answer, choiceItemsOnly, courseId, itemRow, newUser, untilItem } from './helpers';

choiceItemsOnly();

const enrolment = async (userId: string) =>
  (await db.query.enrollments.findFirst({ where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId())) }))!;
const states = async (userId: string) => db.select().from(schema.conceptStates).where(eq(schema.conceptStates.userId, userId));

async function respond(itemId: string, right: boolean) {
  const it = await itemRow(itemId);
  return right ? it.answer : it.options.find((o) => o.id !== it.answer)!.id;
}

/** A learner who rated themselves 3: placement starts on enrolment. */
async function placedLearner() {
  const user = await newUser();
  await db.insert(schema.learnerProfiles).values({ userId: user.id, selfRatedLevel: 3 });
  await enroll(user.id, courseId());
  const step = await startSession(user.id, courseId());
  return { userId: user.id, sessionId: step.sessionId, step };
}

/** Answer probes (alternating right and wrong) until placement finishes. */
async function finishPlacementRun(userId: string, sessionId: string, first: StepView) {
  let step = first;
  for (let i = 0; i <= PLACEMENT.maxQuestions; i++) {
    expect(step.kind).toBe('placement');
    const fb = await submitAnswer(userId, sessionId, answer(step.item!.id, await respond(step.item!.id, i % 3 !== 1)));
    if (fb.placement!.done) return;
    step = await nextStep(userId, sessionId);
  }
  throw new Error('placement did not finish');
}

/** Practise `n` questions, mostly right, some with a confidence rating. */
async function practise(userId: string, sessionId: string, n: number) {
  for (let i = 0; i < n; i++) {
    const step = await untilItem(userId, await nextStep(userId, sessionId));
    await submitAnswer(userId, sessionId, answer(step.item.id, await respond(step.item.id, i % 4 !== 2), { confidence: i % 2 ? 3 : null }));
  }
}

async function practisedLearner(n = 6) {
  const l = await placedLearner();
  await finishPlacementRun(l.userId, l.sessionId, l.step);
  await practise(l.userId, l.sessionId, n);
  return l;
}

describe('stamping and replay', () => {
  it('stamps live writes, records what each answer saw, and replays them exactly', async () => {
    const { userId } = await practisedLearner();

    const rows = await states(userId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.engineVersion === ENGINE_STAMP)).toBe(true);
    const e = await enrolment(userId);
    expect(e.placement).toMatchObject({ status: 'done', level: 3, engineVersion: ENGINE_STAMP });
    expect(e.placement!.belief!.answers.every((a) => typeof a.difficulty === 'number' && typeof a.optionCount === 'number')).toBe(true);
    const practice = await db
      .select()
      .from(schema.attempts)
      .where(and(eq(schema.attempts.userId, userId), eq(schema.attempts.placement, false)));
    expect(practice).toHaveLength(6);
    expect(practice.every((a) => a.itemDifficulty !== null && a.itemServed !== null && a.learningStep !== null)).toBe(true);

    const replay = await replayEnrolment(userId, courseId());
    expect(replay.approximate).toBe(0);
    expect(replay.placement!.belief).toEqual(e.placement!.belief);
    for (const r of rows) expect(replay.states[r.conceptId]).toEqual(toState(r)); // exact, not just close
    const { plan } = await planEnrolment(userId, courseId());
    expect(plan).toMatchObject({ changes: [], staleStates: 0, stalePlacement: false });
    expect(await staleEnrolments({ userId })).toEqual([]);
  });

  it('keeps a stale row stale when a later answer updates it', async () => {
    const { userId, sessionId } = await practisedLearner(2);
    await db.update(schema.conceptStates).set({ engineVersion: '0.old' }).where(eq(schema.conceptStates.userId, userId));
    await practise(userId, sessionId, 2);
    expect((await states(userId)).every((r) => r.engineVersion === '0.old')).toBe(true);
    expect(await staleEnrolments({ userId })).toEqual([{ userId, courseId: courseId() }]);
  });
});

describe('migration', () => {
  it('shows a dry-run diff without writing, then applies, stamps, and finds nothing more', async () => {
    const { userId } = await practisedLearner();
    const practisedRow = (await states(userId)).find((r) => r.attempts > 0)!;
    const truth = toState(practisedRow);
    // As if computed by an older engine that put this concept much higher.
    await db
      .update(schema.conceptStates)
      .set({ pKnown: 0.99, engineVersion: '0.old' })
      .where(and(eq(schema.conceptStates.userId, userId), eq(schema.conceptStates.conceptId, practisedRow.conceptId)));
    expect(await staleEnrolments({ userId })).toEqual([{ userId, courseId: courseId() }]);

    const dry = await migrateEngine({ userId });
    expect(dry).toMatchObject({ mode: 'dry-run', enrolments: 1, changed: 1, applied: 0, busy: 0 });
    const [plan] = dry.plans;
    expect(plan).toMatchObject({ staleStates: 1, stalePlacement: false, outcome: 'planned' });
    expect(plan!.changes).toEqual([
      expect.objectContaining({
        conceptId: practisedRow.conceptId,
        pKnown: [expect.closeTo(0.99, 5), truth.pKnown],
        attempts: [truth.attempts, truth.attempts],
      }),
    ]);
    expect(formatReport(dry)).toContain('nothing written');
    expect(formatReport(dry)).toContain(`pKnown 0.990 → ${truth.pKnown.toFixed(3)}`);
    const untouched = (await states(userId)).find((r) => r.conceptId === practisedRow.conceptId)!;
    expect(untouched).toMatchObject({ engineVersion: '0.old' });
    expect(untouched.pKnown).toBeCloseTo(0.99, 5);

    const applied = await migrateEngine({ mode: 'apply', userId });
    expect(applied).toMatchObject({ enrolments: 1, applied: 1, busy: 0 });
    const after = await states(userId);
    expect(after.every((r) => r.engineVersion === ENGINE_STAMP)).toBe(true);
    expect(toState(after.find((r) => r.conceptId === practisedRow.conceptId)!)).toEqual(truth);
    expect(await migrateEngine({ mode: 'apply', userId })).toMatchObject({ enrolments: 0 });
  });

  it('recomputes an old placement record and stamps it', async () => {
    const { userId } = await practisedLearner(1);
    const e = await enrolment(userId);
    const { engineVersion: _v, level: _l, ...legacy } = e.placement!;
    await db
      .update(schema.enrollments)
      .set({ placement: legacy })
      .where(and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId())));
    expect((await planEnrolment(userId, courseId())).plan.stalePlacement).toBe(true);
    expect(await migrateEngine({ mode: 'apply', userId })).toMatchObject({ applied: 1 });
    expect((await enrolment(userId)).placement).toEqual({ ...legacy, level: undefined, engineVersion: ENGINE_STAMP });
  });

  it('marks answers saved before inputs were recorded as approximate', async () => {
    const { userId } = await practisedLearner(3);
    await db
      .update(schema.attempts)
      .set({ itemDifficulty: null })
      .where(and(eq(schema.attempts.userId, userId), eq(schema.attempts.placement, false)));
    expect((await replayEnrolment(userId, courseId())).approximate).toBe(3);
  });

  it('skips a learner who answered after the replay read their history', async () => {
    const { userId, sessionId } = await practisedLearner(2);
    await db.update(schema.conceptStates).set({ engineVersion: '0.old' }).where(eq(schema.conceptStates.userId, userId));
    const replay = await replayEnrolment(userId, courseId());
    await practise(userId, sessionId, 1);
    const before = await states(userId);
    expect(await applyReplay(userId, courseId(), replay)).toBe('busy');
    expect(await states(userId)).toEqual(before);
  });

  it('adopts stored values as current without recomputing them', async () => {
    const { userId } = await practisedLearner(2);
    const row = (await states(userId)).find((r) => r.attempts > 0)!;
    await db
      .update(schema.conceptStates)
      .set({ pKnown: 0.5, engineVersion: null })
      .where(and(eq(schema.conceptStates.userId, userId), eq(schema.conceptStates.conceptId, row.conceptId)));
    expect(await migrateEngine({ mode: 'adopt', userId })).toMatchObject({ enrolments: 1, applied: 1 });
    const adopted = (await states(userId)).find((r) => r.conceptId === row.conceptId)!;
    expect(adopted).toMatchObject({ pKnown: 0.5, engineVersion: ENGINE_STAMP });
    expect(await staleEnrolments({ userId })).toEqual([]);
  });
});

describe('a restarted placement', () => {
  it('keeps the earlier placement in history and still replays exactly', async () => {
    const { userId, sessionId, step } = await placedLearner();
    await finishPlacementRun(userId, sessionId, step);
    await practise(userId, sessionId, 2);
    const first = (await enrolment(userId)).placement!;

    const t = await newUser();
    await db.update(schema.users).set({ role: 'teacher' }).where(eq(schema.users.id, t.id));
    const [c] = await db.insert(schema.cohorts).values({ teacherId: t.id, courseId: courseId(), name: 'Set 1', joinCode: newJoinCode() }).returning();
    await db.insert(schema.cohortMembers).values({ cohortId: c!.id, userId, status: 'active', agreedNotice: 'test' });
    await resetPlacement({ id: t.id, role: 'teacher' } as CurrentUser, c!.id, userId);

    const restarted = (await enrolment(userId)).placement!;
    expect(restarted).toMatchObject({ status: 'active', engineVersion: ENGINE_STAMP });
    expect(restarted.history).toEqual([first]);
    await finishPlacementRun(userId, sessionId, await nextStep(userId, sessionId));
    await practise(userId, sessionId, 2);

    const replay = await replayEnrolment(userId, courseId());
    expect(replay.approximate).toBe(0);
    for (const r of await states(userId)) expect(replay.states[r.conceptId]).toEqual(toState(r));
    expect(replay.placement).toEqual((await enrolment(userId)).placement);
  });
});
