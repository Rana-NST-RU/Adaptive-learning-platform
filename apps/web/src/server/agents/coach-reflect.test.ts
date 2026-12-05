import { beforeEach, describe, expect, it, vi } from 'vitest';

const replies: unknown[] = [];
const prompts: string[] = [];
vi.mock('./llm', () => ({
  structured: vi.fn(async (_run: unknown, opts: { prompt: string }) => {
    prompts.push(opts.prompt);
    return replies.shift();
  }),
}));

const { checkReflection, coachPrompt, coachReflect, evidenceMismatches, fallbackReflection } = await import('./coach-reflect');
type Evidence = Parameters<typeof checkReflection>[1];
type Card = Parameters<typeof checkReflection>[0];

const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  goal: null,
  answered: 9,
  correct: 6,
  minutes: 12,
  sequence: '✓✗✓✓✗✓✓✗✓',
  // T = two pointers, R = recursion. The one fast answer (#2) is wrong; hints on #2, #5, #8, #9.
  answers: [
    ['T', true, 0, false, 4],
    ['T', false, 1, true, 3],
    ['T', true, 0, false, 4],
    ['T', true, 0, false, 2],
    ['R', false, 1, false, 3],
    ['T', true, 0, false, 4],
    ['R', true, 0, false, 3],
    ['R', false, 1, false, 3],
    ['R', true, 1, false, 4],
  ].map(([c, correct, hints, fast, confidence]) => ({
    concept: c === 'T' ? 'Two pointers' : 'Recursion',
    correct: correct as boolean,
    hints: hints as number,
    fast: fast as boolean,
    confidence: confidence as number,
  })),
  concepts: [
    { name: 'Two pointers', n: 5, correct: 4, hints: 1, before: 0.4, after: 0.62, mistakes: [] },
    { name: 'Recursion', n: 4, correct: 2, hints: 3, before: 0.5, after: 0.41, mistakes: ['Omits or misplaces the base case'] },
  ],
  confidence: { rated: 9, certainWrong: 0, unsureRight: 1, label: 'well_calibrated' },
  fastAnswers: 1,
  tutorMessages: 2,
  planHeadline: null,
  memory: [{ source: 'coach', note: 'Strong on two pointers, shaky on recursion base cases.' }],
  ...over,
});

const card = (over: Partial<Card> = {}): Card => ({
  headline: 'Solid two-pointer work, with recursion still settling',
  wentWell: 'You got 4 of 5 right on two pointers, moving the right pointer for the right reason.',
  toWorkOn: 'Recursion: check the base case before writing the recursive call.',
  calibrationNote: null,
  nextStep: 'Start with a 5-minute recursion warm-up.',
  memoryNote: null,
  ...over,
});

describe('checkReflection', () => {
  it('accepts a card that quotes only real numbers', () => {
    expect(checkReflection(card({ headline: '6 of 9 right in 12 minutes', toWorkOn: 'Recursion went from 50% to 41%: you missed 2 of 4.' }), evidence())).toEqual([]);
  });

  it('flags invented counts, percentages and durations', () => {
    const errs = checkReflection(card({ headline: '8 of 9 right in 20 minutes', wentWell: 'Two pointers is now at 90%.' }), evidence());
    expect(errs.join('\n')).toMatch(/"8 of 9"/);
    expect(errs.join('\n')).toMatch(/90%/);
    expect(errs.join('\n')).toMatch(/20 minutes/);
  });

  it('accepts combined counts that the answer list supports, and flags those it does not', () => {
    // Right answers without a hint: #1, #3, #4, #6, #7 → 5 of 6 right answers; the one fast answer was wrong.
    expect(checkReflection(card({ wentWell: '5 of your 6 right answers came without a hint.' }), evidence())).toEqual([]);
    expect(checkReflection(card({ wentWell: 'Your 1 fast answer: 0 of 1 right.' }), evidence())).toEqual([]);
    expect(checkReflection(card({ wentWell: 'You got 6 of 7 recursion answers right after hints.' }), evidence())[0]).toMatch(/"6 of 7"/);
  });

  it('checks "in a row" against the actual runs', () => {
    expect(checkReflection(card({ headline: 'Two right in a row on two pointers' }), evidence())).toEqual([]);
    expect(checkReflection(card({ headline: 'Three right in a row to finish' }), evidence())[0]).toMatch(/longest run of right answers was 2/);
    expect(checkReflection(card({ toWorkOn: 'You missed two in a row on recursion.' }), evidence())[0]).toMatch(/longest run of wrong answers was 1/);
  });

  it('ignores forward-looking numbers in nextStep', () => {
    expect(checkReflection(card({ nextStep: 'Do 3 of the recursion warm-ups, about 10 minutes.' }), evidence())).toEqual([]);
  });

  it('flags internal jargon', () => {
    expect(checkReflection(card({ wentWell: 'Your BKT estimate rose on two pointers.' }), evidence())[0]).toMatch(/jargon \("BKT"\)/);
    expect(checkReflection(card({ toWorkOn: 'Your mastery probability on recursion fell.' }), evidence())[0]).toMatch(/jargon/);
  });

  it('requires a calibration note exactly when confidence was off (with enough ratings)', () => {
    const over = evidence({ confidence: { rated: 9, certainWrong: 3, unsureRight: 0, label: 'overconfident' } });
    expect(checkReflection(card(), over)[0]).toMatch(/calibrationNote is required/);
    expect(checkReflection(card({ calibrationNote: 'You were sure on three answers that were wrong.' }), evidence())[0]).toMatch(/must be null/);
    const few = evidence({ confidence: { rated: 2, certainWrong: 1, unsureRight: 0, label: 'overconfident' } });
    expect(checkReflection(card(), few)).toEqual([]);
  });

  it('rejects a memory note that repeats an existing one', () => {
    expect(checkReflection(card({ memoryNote: 'Strong on two pointers but shaky on recursion base cases.' }), evidence())[0]).toMatch(/repeats an existing note/);
    expect(checkReflection(card({ memoryNote: 'Asks for hints quickly on unfamiliar code questions.' }), evidence())).toEqual([]);
  });
});

describe('evidenceMismatches', () => {
  it('accepts an answer list that matches the totals and names what disagrees', () => {
    expect(evidenceMismatches(evidence())).toEqual([]);
    const e = evidence();
    e.answers[1] = { ...e.answers[1]!, fast: false, hints: 0 };
    expect(evidenceMismatches(e)).toEqual(['fast answers: answers give 0, totals say 1', 'Two pointers hints: answers give 0, totals say 1']);
  });
});

describe('fallbackReflection', () => {
  it('passes its own checks and names the weakest concept', () => {
    for (const label of ['well_calibrated', 'overconfident', 'underconfident', 'insufficient_data'] as const) {
      const e = evidence({ confidence: { rated: 9, certainWrong: 2, unsureRight: 2, label } });
      const f = fallbackReflection(e);
      expect(checkReflection(f, e)).toEqual([]);
      expect(f.toWorkOn).toContain('Recursion');
    }
  });
});

describe('coachReflect', () => {
  beforeEach(() => {
    replies.length = 0;
    prompts.length = 0;
  });
  const run = {} as never;

  it('returns a clean first draft as is', async () => {
    replies.push(card());
    const r = await coachReflect(run, evidence());
    expect(r).toMatchObject({ fellBack: false, reflection: card() });
    expect(r.attempts).toHaveLength(1);
    expect(prompts[0]).toBe(coachPrompt(evidence()));
  });

  it('repairs once with the problems listed', async () => {
    replies.push(card({ headline: '8 of 9 right' }), card());
    const r = await coachReflect(run, evidence());
    expect(r.fellBack).toBe(false);
    expect(r.attempts.map((a) => a.errors.length > 0)).toEqual([true, false]);
    expect(prompts[1]).toContain('"8 of 9"');
  });

  it('falls back to the evidence-only card when both drafts fail', async () => {
    replies.push(card({ headline: '8 of 9 right' }), card({ wentWell: 'Elo went up.' }));
    const r = await coachReflect(run, evidence());
    expect(r.fellBack).toBe(true);
    expect(r.reflection).toEqual(fallbackReflection(evidence()));
  });
});
