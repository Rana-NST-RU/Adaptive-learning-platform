import { describe, expect, it } from 'vitest';
import { matchesByRule, numericValue, sameNumber } from './answers';

describe('numericValue', () => {
  it('reads integers, decimals, fractions, percentages and LaTeX fractions', () => {
    expect(numericValue('42')).toMatchObject({ value: 42, exact: false });
    expect(numericValue('3/8')).toMatchObject({ value: 0.375, exact: true });
    expect(numericValue(' 3 / 8 ')).toMatchObject({ value: 0.375 });
    expect(numericValue('$\\frac{3}{8}$')).toMatchObject({ value: 0.375, exact: true });
    expect(numericValue('\\dfrac{1}{6}')!.value).toBeCloseTo(1 / 6);
    expect(numericValue('37.5%')).toMatchObject({ value: 0.375 });
    expect(numericValue('.25')).toMatchObject({ value: 0.25, significant: 2 });
    expect(numericValue('−0.5')).toMatchObject({ value: -0.5 });
    for (const s of ['', 'abc', '1/0', 'O(n)', '1.2.3', '%', '-']) expect(numericValue(s), s).toBeNull();
  });
});

describe('sameNumber', () => {
  it('accepts the same value written another way, at the precision the learner used', () => {
    expect(sameNumber('1/6', '0.167')).toBe(true);
    expect(sameNumber('1/6', '0.17')).toBe(true);
    expect(sameNumber('1/6', '16.7%')).toBe(true);
    expect(sameNumber('1/6', '2/12')).toBe(true);
    expect(sameNumber('0.375', '3/8')).toBe(true);
    expect(sameNumber('0.5', '50%')).toBe(true);
  });

  it('rejects too coarse, wrongly rounded or different values, and rounded counts', () => {
    expect(sameNumber('1/6', '0.2')).toBe(false); // one significant digit
    expect(sameNumber('1/6', '0.16')).toBe(false); // 1/6 rounds to 0.17
    expect(sameNumber('1/6', '1/5')).toBe(false);
    expect(sameNumber('120', '120.4')).toBe(false); // whole-number answers must be exact
    expect(sameNumber('120', '120')).toBe(true);
    expect(sameNumber('0.3', '0.33')).toBe(false);
  });
});

describe('matchesByRule with numbers', () => {
  it('still matches words, and now numbers in any form', () => {
    const item = { answer: '1/36', acceptable: ['one in thirty-six'] };
    expect(matchesByRule(item, '0.028')).toBe(true);
    expect(matchesByRule(item, '2.8%')).toBe(true);
    expect(matchesByRule(item, 'One in thirty-six')).toBe(true);
    expect(matchesByRule(item, '0.03')).toBe(false);
  });
});
