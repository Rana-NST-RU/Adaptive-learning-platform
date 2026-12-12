// Step 47: the Item Author writes a coding exercise and the pipeline verifies it
// by running it, with a scripted fake model and the real sandbox. The arrays
// concept has Python snippets and no exercise, so one of three new items is
// asked for as an exercise. A first draft whose reference solution fails its
// own tests is sent back with the sandbox's verdict; the fixed one goes live.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db, schema } from '../../src/server/db';
import { generateItems } from '../../src/server/agents/items/pipeline';
import { sandboxAvailable } from '../../src/server/code/sandbox';
import { useFakeClaude } from './agent-harness';
import { courseId } from './helpers';

const fake = useFakeClaude();

const CHOICE = {
  stem: 'Inserting one value at index 0 of a Python list holding n values costs what, and why?',
  code: null,
  codeLanguage: null,
  options: [
    { text: 'O(n): every existing value shifts one place right', correct: true, misconceptionId: null, feedback: 'Yes: each later element moves once.' },
    {
      text: 'O(1): the list just gains a new first slot',
      correct: false,
      misconceptionId: 'array-insert-o1',
      feedback: 'Arrays are contiguous, so making room means moving elements.',
    },
    { text: 'O(n²): each element shifts n times', correct: false, misconceptionId: 'array-shift-cost', feedback: 'Each element moves once, not n times.' },
    { text: 'O(log n): the list finds the slot by halving', correct: false, misconceptionId: null, feedback: 'There is no search: the position is given.' },
  ],
  explanation: 'A list stores values contiguously, so inserting at the front moves every existing value one place: n moves, O(n).',
  hints: ['Picture the values laid out side by side in memory.', 'Count how many values have to move to make room.'],
  level: 2,
  bloom: 'understand' as const,
  citations: [],
};

const SHORT = {
  stem: 'A Python list has 12 elements. What is the index of its last element?',
  code: null,
  codeLanguage: null,
  answer: '11',
  acceptable: ['eleven'],
  explanation: 'Indexes start at 0, so a list of 12 elements uses indexes 0 to 11.',
  hints: ['What index does the first element have?', 'Count from that first index up to the twelfth element.'],
  level: 1,
  bloom: 'remember' as const,
  citations: [],
};

const EXERCISE = {
  stem: 'Write `rotate_left(xs, k)`: return a new list with the elements of `xs` moved `k` places to the left, wrapping around (`k` can exceed `len(xs)`; an empty list stays empty).',
  entry: 'rotate_left',
  starter: 'def rotate_left(xs, k):\n    # Return a new list; do not change xs\n    pass\n',
  reference: 'def rotate_left(xs, k):\n    if not xs:\n        return []\n    k %= len(xs)\n    return xs[k:] + xs[:k]\n',
  tests: [
    { args: [[1, 2, 3, 4, 5], 2], expected: [3, 4, 5, 1, 2], visible: true },
    { args: [[1, 2, 3], 0], expected: [1, 2, 3], visible: true },
    { args: [[], 3], expected: [], visible: false },
    { args: [[7], 100], expected: [7], visible: false },
    { args: [[1, 2, 3], 4], expected: [2, 3, 1], visible: false },
  ],
  explanation:
    'Reduce k modulo the length so large shifts wrap, then join the tail after position k with the head before it. Slicing builds a new list in O(n).',
  hints: ['What happens when k equals the length of the list?', 'Use the remainder of k divided by the length, then two slices.'],
  level: 3,
  bloom: 'apply' as const,
  citations: [],
};
// The first draft forgets the wrap-around, so its own tests catch it.
const NO_WRAP = { ...EXERCISE, reference: 'def rotate_left(xs, k):\n    return xs[k:] + xs[:k]\n' };

describe.skipIf(!sandboxAvailable())('Item Author → coding exercise', () => {
  it('asks for one exercise, sends back a draft whose reference fails its tests, and stores the fixed one as verified', async () => {
    const arrays = (await db.query.concepts.findFirst({ where: and(eq(schema.concepts.courseId, courseId()), eq(schema.concepts.slug, 'arrays')) }))!;

    fake.on('author', (r) => {
      if (r.turn === 0) {
        expect(r.prompt).toMatch(/Write 1 of the 3 as a Python coding exercise with submit_code_exercise/);
        expect(r.tools).toContain('submit_code_exercise');
        return {
          toolUse: [
            { name: 'submit_item', input: CHOICE },
            { name: 'submit_short_answer', input: SHORT },
            { name: 'submit_code_exercise', input: NO_WRAP },
          ],
        };
      }
      if (r.turn === 1) {
        expect(r.toolResults.at(-1)).toMatch(/Not accepted[\s\S]*the reference solution fails test 5/);
        return { toolUse: [{ name: 'submit_code_exercise', input: EXERCISE }] };
      }
      return { text: 'Wrote three arrays items, one of them a coding exercise.' };
    });
    fake.on('blind', () => ({ json: { reasoning: 'Each value shifts.', answerIndex: 0, confidence: 0.9, ambiguity: [] } }));
    fake.on('blind_open', () => ({ json: { reasoning: 'Zero-based.', answer: '11', confidence: 0.95, ambiguity: [] } }));
    fake.on('audit', () => ({
      json: {
        keyCorrect: true,
        singleBestAnswer: true,
        grounded: true,
        distractorsMatchMisconceptions: true,
        estimatedLevel: 2,
        issues: [],
        verdict: 'accept',
        repairedExplanation: null,
        retags: [],
      },
    }));

    const result = await generateItems({ conceptId: arrays.id, trigger: 'test', count: 3 });
    expect(result).toMatchObject({ generated: 3, accepted: 3, rejected: 0 });

    const [row] = await db
      .select()
      .from(schema.items)
      .where(and(eq(schema.items.conceptId, arrays.id), eq(schema.items.format, 'code_exercise')));
    expect(row).toMatchObject({
      status: 'active',
      source: 'agent',
      code: EXERCISE.starter,
      codeLanguage: 'python',
      answer: EXERCISE.reference,
      exercise: { entry: 'rotate_left', tests: EXERCISE.tests },
      verifierNotes: 'Ran in the sandbox: the reference passes all 5 tests; the starter code does not.',
    });
    expect(fake.calls('blind')).toHaveLength(1); // the exercise needs no model to verify it

    await db.delete(schema.items).where(and(eq(schema.items.conceptId, arrays.id), eq(schema.items.source, 'agent'))); // keep the seed bank as other files expect it
  });
});
