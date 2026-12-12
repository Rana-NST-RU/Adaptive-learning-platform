// The answer path end to end: grading, persistence of the learner state
// (including Step 12's trend/velocity), item calibration, the atomic
// course learning-step update (Step 14), and the session guards.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { calibrateLearningStep } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import { endSession, submitAnswer } from '../../src/server/learner/service';
import { answer, choiceItemsOnly, courseId, itemRow, newLearner, nextItem, sessionRow, wrongOption } from './helpers';

const courseStep = async () => (await db.query.courses.findFirst({ where: eq(schema.courses.id, courseId()) }))!.learningStep;


// These tests read option ids and option misconceptions (seed short answers are covered in answer-flow and agents tests).
choiceItemsOnly();

describe('submitAnswer', () => {
  it('grades, persists the attempt and learner state, and calibrates item and course', async () => {
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    const stepBefore = await courseStep();

    const fb = await submitAnswer(userId, sessionId, answer(item.id, item.answer, { confidence: 4, latencyMs: 6_000 }));
    expect(fb.correct).toBe(true);
    expect(fb.correctOptionId).toBe(item.answer);
    expect(fb.mastery.after).toBeGreaterThan(fb.mastery.before);

    const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(attempt).toMatchObject({ itemId: item.id, correct: true, confidence: 4, latencyMs: 6_000, hintsUsed: 0, gradedBy: 'rule' });
    expect(attempt!.pKnownAfter).toBeGreaterThan(attempt!.pKnownBefore!);

    const state = (await db.query.conceptStates.findFirst({
      where: and(eq(schema.conceptStates.userId, userId), eq(schema.conceptStates.conceptId, item.conceptId)),
    }))!;
    expect(state).toMatchObject({ attempts: 1, correct: 1, streak: 1 });
    expect(state.pKnown).toBeCloseTo(attempt!.pKnownAfter!, 5);
    expect(state.velocity).toBeGreaterThan(0); // a correct answer the engine didn't fully expect
    expect(state.memory).not.toBeNull();

    const after = await itemRow(item.id);
    expect(after.timesServed).toBe(item.timesServed + 1);
    expect(after.timesCorrect).toBe(item.timesCorrect + 1);
    expect(after.difficulty).not.toBe(item.difficulty);

    // The SQL update matches the engine's rule (files run one at a time, so nothing else moved it).
    expect(await courseStep()).toBeCloseTo(calibrateLearningStep(stepBefore, state.velocity), 5);
  });

  it('records a wrong answer with the misconception its option carries', async () => {
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    const wrong = item.options.find((o) => o.id !== item.answer && o.misconceptionId)!;

    const fb = await submitAnswer(userId, sessionId, answer(item.id, wrong.id));
    expect(fb.correct).toBe(false);
    expect(fb.misconception).not.toBeNull();
    const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(attempt).toMatchObject({ correct: false, misconceptionId: wrong.misconceptionId });
  });

  it('accepts each question once, and only while it is the current one', async () => {
    const { userId, sessionId, step } = await newLearner();
    const first = step.item.id;
    await submitAnswer(userId, sessionId, answer(first, await wrongOption(first)));
    await expect(submitAnswer(userId, sessionId, answer(first, await wrongOption(first)))).rejects.toThrow(/no longer active/);

    const next = await nextItem(userId, sessionId);
    await expect(submitAnswer(userId, sessionId, answer(first, await wrongOption(first)))).rejects.toThrow(/no longer active/);
    expect((await sessionRow(sessionId)).currentItemId).toBe(next.item.id);
  });

  it('refuses another learner\'s session and an ended session', async () => {
    const a = await newLearner();
    const b = await newLearner();
    await expect(submitAnswer(b.userId, a.sessionId, answer(a.step.item.id, 'a'))).rejects.toThrow(/Session not found/);

    await endSession(a.userId, a.sessionId);
    await expect(submitAnswer(a.userId, a.sessionId, answer(a.step.item.id, 'a'))).rejects.toThrow(/Session has ended/);
    const s = await sessionRow(a.sessionId);
    expect(s.endedAt).not.toBeNull();
    expect([s.currentItemId, s.currentHints, s.currentTutorTurns]).toEqual([null, 0, 0]);
  });

  it('never sends the key to the client before the answer', async () => {
    const { step } = await newLearner();
    expect(Object.keys(step.item).sort()).toEqual(['code', 'codeLanguage', 'format', 'hintCount', 'id', 'options', 'stem']);
    for (const o of step.item.options) expect(Object.keys(o).sort()).toEqual(['id', 'text']);
  });

  it('grades a seed short answer by the exact rule with no model: any listed spelling counts, ² and ^2 alike (Step 40)', async () => {
    const seed = (await db.query.items.findFirst({
      where: and(eq(schema.items.format, 'short_answer'), eq(schema.items.stem, 'What is the time complexity of this code? Answer in Big-O notation.')),
    }))!;
    expect(seed).toMatchObject({ answer: 'O(n^2)', options: [], source: 'seed' });

    for (const [response, correct] of [['O(n²)', true], ['quadratic', true], ['O(n)', false]] as const) {
      const { userId, sessionId } = await newLearner();
      await db.update(schema.sessions).set({ currentItemId: seed.id }).where(eq(schema.sessions.id, sessionId));
      const fb = await submitAnswer(userId, sessionId, answer(seed.id, response));
      expect(fb.correct, response).toBe(correct);
      expect(fb.correctOptionId).toBeNull();
      const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
      expect(attempt).toMatchObject({ response, correct, gradedBy: 'rule', misconceptionId: null });
    }
  });
});
