import { describe, expect, it } from 'vitest';
import { sameValue, scoreRun, type CodeTest } from './compare';

describe('sameValue', () => {
  it('compares JSON deeply, with a float tolerance', () => {
    expect(sameValue(0.1 + 0.2, 0.3)).toBe(true);
    expect(sameValue([1, [2, { a: 3 }]], [1, [2, { a: 3 }]])).toBe(true);
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue(1, '1')).toBe(false);
    expect(sameValue(null, 0)).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameValue([], {})).toBe(false);
    expect(sameValue(1e12, 1e12 + 1)).toBe(false);
  });
});

describe('scoreRun', () => {
  const tests: CodeTest[] = [
    { args: [[3, 1, 2]], expected: [1, 2, 3], visible: true },
    { args: [[]], expected: [] },
    { args: [[2, 2, 1]], expected: [1, 2, 2] },
  ];

  it('gives credit per test and counts as correct only when all pass', () => {
    const all = scoreRun(tests, [
      { ok: true, value: [1, 2, 3] },
      { ok: true, value: [] },
      { ok: true, value: [1, 2, 2] },
    ]);
    expect(all).toMatchObject({ passed: 3, total: 3, credit: 1, correct: true });

    const some = scoreRun(tests, [
      { ok: true, value: [1, 2, 3] },
      { ok: false, error: 'IndexError: list index out of range' },
    ]);
    expect(some).toMatchObject({ passed: 1, total: 3, correct: false });
    expect(some.credit).toBeCloseTo(1 / 3);
  });

  it('shows details only for visible tests, and marks unfinished ones', () => {
    const r = scoreRun(tests, [
      { ok: true, value: [3, 2, 1] },
      { ok: false, error: 'boom' },
    ]);
    expect(r.results[0]).toEqual({ passed: false, args: [[3, 1, 2]], expected: [1, 2, 3], got: [3, 2, 1] });
    expect(r.results[1]).toEqual({ passed: false });
    expect(r.results[2]).toEqual({ passed: false });
    expect(scoreRun([{ args: [], expected: 1, visible: true }], []).results[0]).toMatchObject({
      passed: false,
      error: expect.stringContaining('Did not finish'),
    });
  });

  it('gives no credit for an exercise without tests', () => {
    expect(scoreRun([], [])).toMatchObject({ credit: 0, correct: false });
  });
});
