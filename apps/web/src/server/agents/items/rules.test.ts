import { describe, expect, it } from 'vitest';
import {
  applyRepairs,
  decide,
  decideShortAnswer,
  exercisesFor,
  isCodeExercise,
  isShortAnswer,
  validateCodeExercise,
  type DraftCodeExercise,
  levelFromLogit,
  sameNumberAsKey,
  shortAnswersFor,
  shuffledOptions,
  similarity,
  validateDraft,
  validateShortAnswer,
  type Audit,
  type BlindSolve,
  type DraftItem,
  type DraftShortAnswer,
  type OpenSolve,
} from './rules';
import { DSA_CONCEPTS, isChoiceItem } from '../../db/seed/dsa';
import { PROB_CONCEPTS } from '../../db/seed/probability';

const good: DraftItem = {
  stem: 'In a sorted array, the sum at the two pointers is less than the target. Which pointer should move?',
  code: null,
  codeLanguage: null,
  options: [
    { text: 'Move the right pointer one step left', correct: false, misconceptionId: 'tp-move-both', feedback: 'That shrinks the sum further.' },
    { text: 'Move the left pointer one step right', correct: true, misconceptionId: null, feedback: 'Yes, this increases the sum.' },
    { text: 'Move both pointers one step inward', correct: false, misconceptionId: 'tp-move-both', feedback: 'You could skip the answer.' },
    { text: 'Restart with the left pointer at 0', correct: false, misconceptionId: 'tp-unsorted', feedback: 'Pairs with smaller sums are already ruled out.' },
  ],
  explanation: 'Because the array is sorted, moving the left pointer right is the only move that can increase the sum.',
  hints: ['Which move makes the sum bigger?', 'The array is sorted ascending.'],
  level: 2,
  bloom: 'apply',
  citations: ['c1'],
};

const ctx = {
  misconceptionIds: ['tp-move-both', 'tp-unsorted'],
  existingStems: ['What is the time complexity of binary search?'],
  retrievedChunkIds: new Set(['c1']),
};

describe('validateDraft', () => {
  it('accepts a well-formed item', () => {
    expect(validateDraft(good, ctx)).toEqual([]);
  });

  it('rejects zero or multiple correct options', () => {
    const two = { ...good, options: good.options.map((o) => ({ ...o, correct: true, misconceptionId: null })) };
    expect(validateDraft(two, ctx).join()).toMatch(/Exactly one option/);
  });

  it('rejects unknown misconceptions, untagged distractors and invented citations', () => {
    const bad = {
      ...good,
      options: good.options.map((o) => (o.correct ? o : { ...o, misconceptionId: 'made-up' })),
      citations: ['not-retrieved'],
    };
    const errs = validateDraft(bad, ctx).join('\n');
    expect(errs).toMatch(/Unknown misconceptionId/);
    expect(errs).toMatch(/At least two distractors/);
    expect(errs).toMatch(/not returned by search_knowledge/);
  });

  it('rejects giveaways: letter prefixes, all-of-the-above, long correct option, answer in stem', () => {
    const lettered = { ...good, options: good.options.map((o, i) => ({ ...o, text: `${'ABCD'[i]}) ${o.text}` })) };
    expect(validateDraft(lettered, ctx).join()).toMatch(/prefix/);
    const aota = { ...good, options: good.options.map((o, i) => (i === 3 ? { ...o, text: 'All of the above' } : o)) };
    expect(validateDraft(aota, ctx).join()).toMatch(/all\/none/);
    const longKey = {
      ...good,
      options: good.options.map((o) =>
        o.correct ? { ...o, text: 'Move the left pointer one step right, because sorted order means a larger value is there and the sum grows' } : o,
      ),
    };
    expect(validateDraft(longKey, ctx).join()).toMatch(/much longer/);
    const leaked = { ...good, stem: `${good.stem} (Hint: move the left pointer one step right)` };
    expect(validateDraft(leaked, ctx).join()).toMatch(/gives away/);
  });

  it('rejects near-duplicates of existing and same-batch stems', () => {
    expect(validateDraft(good, { ...ctx, existingStems: [good.stem.replace('Which', 'which')] }).join()).toMatch(/Too similar/);
    expect(validateDraft(good, { ...ctx, acceptedStems: [good.stem] }).join()).toMatch(/Too similar/);
    expect(similarity('binary search halves the range', 'completely unrelated words here')).toBe(0);
  });
});

describe('verifier decision', () => {
  const blind: BlindSolve = { reasoning: '…', answerIndex: 1, confidence: 0.9, ambiguity: [] };
  const audit: Audit = {
    keyCorrect: true,
    singleBestAnswer: true,
    grounded: true,
    distractorsMatchMisconceptions: true,
    estimatedLevel: 3,
    issues: [],
    verdict: 'accept',
    repairedExplanation: null,
    retags: [],
  };

  it('accepts when the blind solve matches the key and the audit passes', () => {
    const d = decide(good, blind, audit);
    expect(d.accept).toBe(true);
    expect(d.level).toBe(3); // round((2 + 3) / 2)
  });

  it('rejects when the blind solver disagrees, even if the audit passes', () => {
    expect(decide(good, { ...blind, answerIndex: 0 }, audit).accept).toBe(false);
  });

  it('rejects on audit failures', () => {
    expect(decide(good, blind, { ...audit, keyCorrect: false }).accept).toBe(false);
    expect(decide(good, blind, { ...audit, singleBestAnswer: false }).accept).toBe(false);
    expect(decide(good, blind, { ...audit, grounded: false }).accept).toBe(false);
    expect(decide(good, blind, { ...audit, verdict: 'reject' }).accept).toBe(false);
    // Tag problems alone are a repair: the item is kept.
    expect(decide(good, blind, { ...audit, distractorsMatchMisconceptions: false, verdict: 'repair', retags: [{ optionIndex: 0, misconceptionId: null }] }).accept).toBe(true);
  });

  it('rejects a wrong option that gives the key’s number (Step 48)', () => {
    const numeric = (texts: string[]) => ({ ...good, options: texts.map((text, i) => ({ text, correct: i === 0, misconceptionId: i ? 'm1' : null, feedback: 'f' })) });
    expect(sameNumberAsKey(numeric(['10000', 'In other words: 10000', '5040']))).toBe(1);
    expect(sameNumberAsKey(numeric(['1/2', '0.25', '$\\frac{1}{2}$']))).toBe(2);
    expect(sameNumberAsKey(numeric(['0.375', '0.38', '3/4']))).toBe(-1); // a rounding is a different option
    expect(sameNumberAsKey(numeric(['1/2', 'Less than 1/2', 'More than 1/2']))).toBe(-1); // a comparison is a different answer
    expect(sameNumberAsKey(numeric(['O(n^2)', 'O(2^n)', 'O(n)']))).toBe(-1); // the key isn't a number
    expect(decide(numeric(['10000', 'In other words: 10000', '5040']), { ...blind, answerIndex: 0 }, audit).notes).toMatch(/^REJECTED: option 1 gives the same number as the key/);
    expect(validateDraft(numeric(['1/2', '0.25', '0.5', '1/3']), { misconceptionIds: ['m1'], existingStems: [], retrievedChunkIds: new Set() }).join(' ')).toMatch(/"0.5" gives the same number/);
  });

  it('finds no same-number twins in either seed bank', () => {
    for (const c of [...DSA_CONCEPTS, ...PROB_CONCEPTS])
      for (const it of c.items.filter(isChoiceItem)) {
        const options = it.options.map(([text, mis]) => ({ text, correct: mis === null, misconceptionId: mis, feedback: '' }));
        expect(sameNumberAsKey({ options }), it.stem).toBe(-1);
      }
  });

  it('rejects ambiguity flagged with low confidence', () => {
    expect(decide(good, { ...blind, confidence: 0.4, ambiguity: ['two options defensible'] }, audit).accept).toBe(false);
  });
});

describe('levelFromLogit', () => {
  it('inverts the authoring scale and clamps', () => {
    expect(levelFromLogit(0)).toBe(3);
    expect(levelFromLogit(-1.8)).toBe(1);
    expect(levelFromLogit(1.8)).toBe(5);
    expect(levelFromLogit(9)).toBe(5);
  });
});

describe('applyRepairs', () => {
  const base = {
    keyCorrect: true, singleBestAnswer: true, grounded: true, distractorsMatchMisconceptions: false, estimatedLevel: 2, issues: [],
    verdict: 'repair' as const, repairedExplanation: null as string | null, retags: [] as Array<{ optionIndex: number; misconceptionId: string | null }>,
  };
  it('retags distractors to catalogue ids or null, never touches the key, and swaps in a repaired explanation', () => {
    const fixed = applyRepairs(good, { ...base, repairedExplanation: '  Moving L right is the only way to increase the sum.  ', retags: [
      { optionIndex: 0, misconceptionId: 'tp-unsorted' },
      { optionIndex: 1, misconceptionId: 'tp-unsorted' }, // the key: ignored
      { optionIndex: 2, misconceptionId: 'made-up' },     // unknown: untagged
    ] }, ['tp-move-both', 'tp-unsorted']);
    expect(fixed.options.map((o) => o.misconceptionId)).toEqual(['tp-unsorted', null, null, good.options[3]!.misconceptionId]);
    expect(fixed.options[1]!.correct).toBe(true);
    expect(fixed.explanation).toBe('Moving L right is the only way to increase the sum.');
  });
  it('changes nothing unless the verdict is repair', () => {
    expect(applyRepairs(good, { ...base, verdict: 'accept', retags: [{ optionIndex: 0, misconceptionId: null }] }, ['tp-move-both'])).toBe(good);
  });
});

describe('options are shuffled when stored (Step 34)', () => {
  const opts = ['key', 'd1', 'd2', 'd3'].map((text) => ({ text, correct: text === 'key' }));

  it('keeps every option, and is reproducible for a stem', () => {
    const a = shuffledOptions(opts, 'What is a stack?');
    expect(a.map((o) => o.text).sort()).toEqual(['d1', 'd2', 'd3', 'key']);
    expect(shuffledOptions(opts, 'What is a stack?')).toEqual(a);
    expect(opts.map((o) => o.text)).toEqual(['key', 'd1', 'd2', 'd3']); // input untouched
  });

  it('spreads the key over every position across questions', () => {
    const at = [0, 0, 0, 0];
    for (let i = 0; i < 400; i++) at[shuffledOptions(opts, `Question ${i}: which one?`).findIndex((o) => o.correct)]!++;
    for (const n of at) expect(n).toBeGreaterThan(60); // ~100 each
  });

  it('leaves true/false alone and keeps "none of the above" last', () => {
    const tf = [{ text: 'True' }, { text: 'False' }];
    expect(shuffledOptions(tf, 'x')).toEqual(tf);
    const nota = [...opts, { text: 'None of the above', correct: false }];
    for (let i = 0; i < 20; i++) expect(shuffledOptions(nota, `q${i}`).at(-1)!.text).toBe('None of the above');
  });

  it('rejects explanations and feedback that point at a letter or position', () => {
    expect(validateDraft({ ...good, explanation: `${good.explanation} So option (b) is right.` }, ctx).join()).toMatch(/not by letter or position/);
    const fb = { ...good, options: good.options.map((o, i) => (i === 1 ? { ...o, feedback: 'Unlike the first option, this ignores the base case.' } : o)) };
    expect(validateDraft(fb, ctx).join()).toMatch(/not by letter or position/);
    expect(validateDraft(good, ctx)).toEqual([]);
  });
});

describe('short-answer items (Step 40)', () => {
  const short: DraftShortAnswer = {
    stem: 'What is the time complexity of two nested loops that each run n times? Answer in Big-O notation.',
    code: null,
    codeLanguage: null,
    answer: 'O(n^2)',
    acceptable: ['n^2', 'quadratic'],
    explanation: 'The inner loop runs n times for each of the n outer iterations, so the body runs n × n times.',
    hints: ['How many times does the inner loop run per outer iteration?', 'Nested loops multiply.'],
    level: 2,
    bloom: 'apply',
    citations: ['c1'],
  };

  it('accepts a well-formed short answer', () => {
    expect(validateShortAnswer(short, ctx)).toEqual([]);
  });

  it('rejects long answers, redundant spellings, and answers given away by the stem or a hint', () => {
    expect(validateShortAnswer({ ...short, answer: 'It is quadratic because the loops are nested inside each other' }, ctx).join()).toMatch(/at most 6 words/);
    expect(validateShortAnswer({ ...short, acceptable: ['O(n²)'] }, ctx).join()).toMatch(/repeat the answer/);
    expect(validateShortAnswer({ ...short, stem: 'Is the cost O(n^2) or O(n) for nested loops over n items?' }, ctx).join()).toMatch(/stem gives away/);
    expect(validateShortAnswer({ ...short, hints: ['Think: it is O(n²).', 'Nested loops multiply.'] }, ctx).join()).toMatch(/hint states the answer/);
  });

  it('shares the citation and duplicate checks with multiple choice', () => {
    const errs = validateShortAnswer({ ...short, citations: ['nope'], stem: 'What is the time complexity of binary search?' }, ctx);
    expect(errs.join()).toMatch(/Citation "nope"/);
    expect(errs.join()).toMatch(/Too similar/);
  });

  const audit: Audit = { keyCorrect: true, singleBestAnswer: true, grounded: true, distractorsMatchMisconceptions: true, estimatedLevel: 2, issues: [], verdict: 'accept', repairedExplanation: null, retags: [] };
  const solve: OpenSolve = { reasoning: 'n times n', answer: 'O(n²)', confidence: 0.9, ambiguity: [] };

  it('accepts only when grading credits the blind answer and the audit confirms the key', () => {
    expect(decideShortAnswer(short, solve, true, audit).accept).toBe(true);
    const wrong = decideShortAnswer(short, { ...solve, answer: 'O(n)' }, false, audit);
    expect(wrong.accept).toBe(false);
    expect(wrong.notes).toMatch(/blind solver answered "O\(n\)"/);
    expect(decideShortAnswer(short, solve, true, { ...audit, singleBestAnswer: false }).accept).toBe(false);
  });

  it('asks for one short answer per batch of 2+ until they are about a third of the bank', () => {
    const bank = (mcq: number, sa: number) => [...Array(mcq).fill({ format: 'mcq' }), ...Array(sa).fill({ format: 'short_answer' })];
    expect(shortAnswersFor(1, bank(3, 0))).toBe(0);
    expect(shortAnswersFor(3, bank(3, 0))).toBe(1);
    expect(shortAnswersFor(3, bank(4, 2))).toBe(1);
    expect(shortAnswersFor(3, bank(4, 4))).toBe(0);
  });
});

describe('coding exercises (Step 47)', () => {
  const exercise: DraftCodeExercise = {
    stem: 'Write `total(xs)`: return the sum of the numbers in `xs` without calling sum().',
    entry: 'total',
    starter: 'def total(xs):\n    pass\n',
    reference: 'def total(xs):\n    acc = 0\n    for x in xs:\n        acc = acc + x\n    return acc\n',
    tests: [
      { args: [[1, 2]], expected: 3, visible: true },
      { args: [[]], expected: 0, visible: false },
      { args: [[-1]], expected: -1, visible: false },
      { args: [[5, 5]], expected: 10, visible: false },
    ],
    explanation: 'Keep a running total and add each number to it: one pass, O(n).',
    hints: ['Start from zero.', 'Add each number to a running total.'],
    level: 1,
    bloom: 'apply',
    citations: [],
  };
  const noCtx = { misconceptionIds: [], existingStems: [], retrievedChunkIds: new Set<string>() };

  it('tells the three draft kinds apart', () => {
    expect(isCodeExercise(exercise)).toBe(true);
    expect(isShortAnswer(exercise)).toBe(false);
  });

  it('accepts a clean draft, and refuses hints or a stem that paste the solution', () => {
    expect(validateCodeExercise(exercise, noCtx)).toEqual([]);
    expect(validateCodeExercise({ ...exercise, hints: ['Try: for x in xs:', 'Then acc = acc + x'] }, noCtx)).toEqual([
      'A hint pastes a line of the reference solution. Hints guide; they never give the code.',
    ]);
    expect(validateCodeExercise({ ...exercise, stem: `${exercise.stem} Hint: acc = acc + x` }, noCtx)).toEqual(['The stem contains a line of the reference solution.']);
    expect(validateCodeExercise(exercise, { ...noCtx, existingStems: [exercise.stem] })[0]).toMatch(/^Too similar to an existing question/);
  });

  it('asks for one exercise only for a concept with Python code and no exercise yet', () => {
    const mcq = { format: 'mcq', codeLanguage: null };
    const snippet = { format: 'code_output', codeLanguage: 'python' };
    const ex = { format: 'code_exercise', codeLanguage: 'python' };
    expect(exercisesFor(3, [mcq, snippet])).toBe(1);
    expect(exercisesFor(3, [mcq])).toBe(0); // not a programming concept
    expect(exercisesFor(3, [snippet, ex])).toBe(0); // already has one
    expect(exercisesFor(1, [snippet])).toBe(0); // a single item stays multiple choice
  });
});
