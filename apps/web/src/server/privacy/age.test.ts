import { describe, expect, it } from 'vitest';
import { ageAt, consentCovers, consentNeeded } from './age';

const on = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('ageAt', () => {
  it('counts completed years, assuming the birthday hasn’t come yet in the birth month', () => {
    expect(ageAt({ birthYear: 2010, birthMonth: 6 }, on('2026-05-31'))).toBe(15);
    expect(ageAt({ birthYear: 2010, birthMonth: 6 }, on('2026-06-30'))).toBe(15);
    expect(ageAt({ birthYear: 2010, birthMonth: 6 }, on('2026-07-01'))).toBe(16);
    expect(ageAt({ birthYear: 2010, birthMonth: 12 }, on('2027-01-01'))).toBe(16);
  });

  it('is unknown for accounts that were never asked', () => {
    expect(ageAt({ birthYear: null, birthMonth: null }, on('2026-12-13'))).toBeNull();
    expect(consentNeeded({ birthYear: null, birthMonth: null }, on('2026-12-13'))).toBeNull();
  });
});

describe('consentNeeded', () => {
  const now = on('2026-12-13');
  it.each([
    [2000, 1, null],
    [2010, 11, null], // 16 since November
    [2010, 12, 'parent'], // turns 16 this month: not yet
    [2013, 11, 'parent'], // 13
    [2013, 12, 'school'], // 12
    [2020, 1, 'school'],
  ] as const)('born %i-%i → %s', (birthYear, birthMonth, want) => {
    expect(consentNeeded({ birthYear, birthMonth }, now)).toBe(want);
  });

  it('lets a school consent for anyone, a parent only for 13–15', () => {
    expect(consentCovers('school', 'school')).toBe(true);
    expect(consentCovers('school', 'parent')).toBe(true);
    expect(consentCovers('parent', 'parent')).toBe(true);
    expect(consentCovers('parent', 'school')).toBe(false);
  });
});
