// The second seed subject (Step 48): Probability Foundations runs through the
// same engine and answer path as DSA, with no code anywhere, and its numeric
// short answers accept any equal number.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db, schema } from '../../src/server/db';
import { submitAnswer } from '../../src/server/learner/service';
import { answer, itemRow, newLearner, probCourseId, wrongOption } from './helpers';

describe('Probability Foundations', () => {
  it('starts a new learner on a root concept and diagnoses a wrong option with a probability misconception', async () => {
    const { userId, sessionId, step } = await newLearner({ course: probCourseId() });
    const item = await itemRow(step.item.id);
    const concept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.id, item.conceptId) }))!;
    expect(concept.courseId).toBe(probCourseId());
    expect(item.code).toBeNull();
    expect(item.format).not.toBe('code_output');

    if (item.options.length) {
      const fb = await submitAnswer(userId, sessionId, answer(item.id, await wrongOption(item.id)));
      expect(fb.correct).toBe(false);
      const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
      expect(attempt!.misconceptionId).toMatch(/^prob-/);
    }
  });

  it('accepts any equal number for a numeric short answer, graded by rule with no model', async () => {
    const seed = (await db.query.items.findFirst({
      where: and(
        eq(schema.items.format, 'short_answer'),
        eq(schema.items.stem, 'Three fair coins are tossed. What is the probability of exactly two heads? Give a fraction or a decimal.'),
      ),
    }))!;
    expect(seed).toMatchObject({ answer: '3/8', source: 'seed' });

    const cases = [
      ['0.375', true],
      ['$\\frac{3}{8}$', true],
      ['6/16', true],
      ['37.5 %', true],
      ['0.38', true],
      ['0.4', false],
      ['1/8', false],
    ] as const;
    for (const [response, correct] of cases) {
      const { userId, sessionId } = await newLearner({ course: probCourseId() });
      await db.update(schema.sessions).set({ currentItemId: seed.id }).where(eq(schema.sessions.id, sessionId));
      const fb = await submitAnswer(userId, sessionId, answer(seed.id, response));
      expect(fb.correct, response).toBe(correct);
      const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
      expect(attempt).toMatchObject({ response, correct, gradedBy: 'rule' });
    }
  });
});
