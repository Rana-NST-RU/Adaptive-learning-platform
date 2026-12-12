// Step 47: answering a coding exercise end to end against a real database and
// the real sandbox: the code runs against the seed exercise's tests, the
// learner model updates (all tests must pass to count as correct), the
// feedback shows visible-test details only, and nothing is recorded when the
// runtime is missing. Placement never serves an exercise.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db, schema } from '../../src/server/db';
import { submitAnswer, toItemView } from '../../src/server/learner/service';
import { loadItemSummaries } from '../../src/server/learner/repo';
import { sandboxAvailable } from '../../src/server/code/sandbox';
import { courseId, newLearner } from './helpers';

const TWO_SUM =
  'def two_sum(nums, target):\n    seen = {}\n    for j, x in enumerate(nums):\n        if target - x in seen:\n            return [seen[target - x], j]\n        seen[x] = j\n';
/** Passes every test except the two whose pair repeats a value ([3, 3] and [0, 4, 3, 0]), both hidden. */
const PAIRS_ONLY =
  'def two_sum(nums, target):\n    for i in range(len(nums)):\n        for j in range(i + 1, len(nums)):\n            if nums[i] + nums[j] == target and nums[i] != nums[j]:\n                return [i, j]\n';

async function exerciseItem() {
  const { userId, sessionId } = await newLearner();
  const [item] = await db
    .select()
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .where(and(eq(schema.concepts.courseId, courseId()), eq(schema.items.format, 'code_exercise'), eq(schema.concepts.slug, 'hashing')));
  await db.update(schema.sessions).set({ currentItemId: item!.items.id }).where(eq(schema.sessions.id, sessionId));
  return { userId, sessionId, item: item!.items };
}

const answer = (itemId: string, response: string) => ({ itemId, response, confidence: null, latencyMs: 240_000 });
const attemptsFor = (userId: string, itemId: string) =>
  db
    .select()
    .from(schema.attempts)
    .where(and(eq(schema.attempts.userId, userId), eq(schema.attempts.itemId, itemId)));

describe.skipIf(!sandboxAvailable())('coding exercises', () => {
  it('sends the starter code and the visible tests, never the hidden tests or the solution', async () => {
    const { item } = await exerciseItem();
    const view = toItemView(item);
    expect(view).toMatchObject({ format: 'code_exercise', code: expect.stringContaining('def two_sum'), codeLanguage: 'python' });
    expect(view.examples).toEqual([
      { args: [[2, 7, 11, 15], 9], expected: [0, 1] },
      { args: [[3, 2, 4], 6], expected: [1, 2] },
    ]);
    expect(JSON.stringify(view)).not.toContain('seen[target - x]');
    expect(JSON.stringify(view)).not.toContain('[1,5,9,14,20,33]'); // a hidden test's input
  });

  it('a solution that passes every test is correct, graded by the run', async () => {
    const { userId, sessionId, item } = await exerciseItem();
    const fb = await submitAnswer(userId, sessionId, answer(item.id, TWO_SUM));
    expect(fb.correct).toBe(true);
    expect(fb.code).toMatchObject({ passed: 6, total: 6, problem: null });
    expect(fb.correctAnswer).toContain('def two_sum');
    const [a] = await attemptsFor(userId, item.id);
    expect(a).toMatchObject({ correct: true, gradedBy: 'run', response: TWO_SUM });
    expect(a!.pKnownAfter!).toBeGreaterThan(a!.pKnownBefore!);
  });

  it('partial credit counts as wrong, and hidden failures stay hidden', async () => {
    const { userId, sessionId, item } = await exerciseItem();
    const fb = await submitAnswer(userId, sessionId, answer(item.id, PAIRS_ONLY));
    expect(fb.correct).toBe(false);
    expect(fb.code).toMatchObject({ passed: 4, total: 6, problem: null });
    expect(fb.code!.results.filter((r) => !r.passed)).toEqual([{ passed: false }, { passed: false }]); // hidden: no inputs or values
    expect((await attemptsFor(userId, item.id))[0]).toMatchObject({ correct: false, gradedBy: 'run' });
  });

  it('explains code that does not run', async () => {
    const { userId, sessionId, item } = await exerciseItem();
    const fb = await submitAnswer(userId, sessionId, answer(item.id, 'def two_sum(nums, target)\n    return []'));
    expect(fb.code).toMatchObject({ passed: 0, problem: expect.stringMatching(/^Your code didn't run: SyntaxError/) });
  });

  it('records nothing when the runtime is missing', async () => {
    const { userId, sessionId, item } = await exerciseItem();
    process.env.PYTHON_WASI_DIR = '/nonexistent/python-runtime';
    try {
      await expect(submitAnswer(userId, sessionId, answer(item.id, TWO_SUM))).rejects.toMatchObject({ status: 503 });
    } finally {
      delete process.env.PYTHON_WASI_DIR;
    }
    expect(await attemptsFor(userId, item.id)).toEqual([]);
  });

  it('placement leaves coding exercises out', async () => {
    const concepts = await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId()));
    const ids = concepts.map((c) => c.id);
    const exercises = await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.format, 'code_exercise'));
    const practice = new Set((await loadItemSummaries(ids)).map((i) => i.id));
    const placement = new Set((await loadItemSummaries(ids, { placement: true })).map((i) => i.id));
    expect(exercises.some((e) => practice.has(e.id))).toBe(true);
    expect(exercises.some((e) => placement.has(e.id))).toBe(false);
  });

  it('serves no coding exercises when the runtime is missing', async () => {
    const concepts = await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId()));
    const exercises = new Set((await db.select({ id: schema.items.id }).from(schema.items).where(eq(schema.items.format, 'code_exercise'))).map((e) => e.id));
    process.env.PYTHON_WASI_DIR = '/nonexistent/python-runtime';
    try {
      const served = await loadItemSummaries(concepts.map((c) => c.id));
      expect(served.length).toBeGreaterThan(0);
      expect(served.some((i) => exercises.has(i.id))).toBe(false);
    } finally {
      delete process.env.PYTHON_WASI_DIR;
    }
  });
});
