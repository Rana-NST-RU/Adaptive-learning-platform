import { describe, expect, it } from 'vitest';
import { formatCode, newJoinCode, normaliseCode } from './codes';

describe('join codes', () => {
  it('are 8 characters without look-alikes', () => {
    const codes = new Set(Array.from({ length: 200 }, newJoinCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it('ignore case, spaces and dashes when typed, and show as two groups of four', () => {
    expect(normaliseCode(' abcd-ef gh ')).toBe('ABCDEFGH');
    expect(formatCode('ABCDEFGH')).toBe('ABCD-EFGH');
  });
});
