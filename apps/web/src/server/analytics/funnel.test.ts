// The pilot's funnel and return rates (Phase J product analytics).
import { describe, expect, it } from 'vitest';
import { byWeek, funnel, MIN_GROUP, rate, returned, returnRates, weekOf, type LearnerFacts } from './funnel';

const learner = (over: Partial<LearnerFacts> = {}): LearnerFacts => ({
  signedUp: '2027-03-01',
  allowed: true,
  enrolled: true,
  activeDays: ['2027-03-01'],
  firstSessionAnswers: 6,
  today: '2027-06-01',
  ...over,
});

describe('returned', () => {
  it('counts a return inside the window, from the first answer’s day', () => {
    const f = learner({ activeDays: ['2027-03-09', '2027-03-02', '2027-03-10'] }); // first 03-02
    expect(returned(f, { from: 1, to: 1 })).toBe(false);
    expect(returned(f, { from: 7, to: 13 })).toBe(true); // 03-09 is day 7
    expect(returned(f, { from: 30, to: 36 })).toBe(false);
  });

  it('waits until the window has fully passed, and ignores learners who never answered', () => {
    const f = learner({ activeDays: ['2027-03-01'], today: '2027-03-02' });
    expect(returned(f, { from: 1, to: 1 })).toBeNull(); // day 1 is today
    expect(returned({ ...f, today: '2027-03-03' }, { from: 1, to: 1 })).toBe(false);
    expect(returned({ ...f, activeDays: ['2027-03-01', '2027-03-14'], today: '2027-03-15' }, { from: 7, to: 13 })).toBe(true);
    expect(returned({ ...f, activeDays: ['2027-03-01'], today: '2027-03-14' }, { from: 7, to: 13 })).toBeNull();
    expect(returned(learner({ activeDays: [] }), { from: 1, to: 1 })).toBeNull();
  });
});

describe('funnel', () => {
  it('takes each step as a share of the one before, and returns as a share of starters', () => {
    const facts = [
      learner({ activeDays: ['2027-03-01', '2027-03-02', '2027-03-08'] }),
      learner({ activeDays: ['2027-03-01', '2027-03-02'] }),
      learner({ firstSessionAnswers: 2 }),
      learner({ activeDays: ['2027-03-01', '2027-03-31'] }),
      learner({ activeDays: ['2027-03-01'], firstSessionAnswers: 5 }),
      learner({ activeDays: [], firstSessionAnswers: 0 }),
      learner({ enrolled: false, activeDays: [], firstSessionAnswers: 0 }),
      learner({ allowed: false, activeDays: ['2027-03-01'] }), // not counted past "allowed"
    ];
    const steps = Object.fromEntries(funnel(facts).map((s) => [s.key, s.rate]));
    expect(steps.signedUp).toEqual({ of: 8, did: 8, share: 1 });
    expect(steps.allowed).toEqual({ of: 8, did: 7, share: 7 / 8 });
    expect(steps.enrolled).toEqual({ of: 7, did: 6, share: 6 / 7 });
    expect(steps.answered).toEqual({ of: 6, did: 5, share: 5 / 6 });
    expect(steps.realSession).toEqual({ of: 5, did: 4, share: 4 / 5 });
    expect(steps.day1).toEqual({ of: 5, did: 2, share: 2 / 5 });
    expect(steps.day7).toEqual({ of: 5, did: 1, share: 1 / 5 });
    expect(steps.day30).toEqual({ of: 5, did: 1, share: 1 / 5 });
  });

  it('hides shares of fewer than five learners', () => {
    expect(rate(1, MIN_GROUP - 1)).toEqual({ of: 4, did: 1, share: null });
    expect(rate(0, 0).share).toBeNull();
    expect(rate(1, MIN_GROUP).share).toBe(0.2);
    const steps = funnel([learner(), learner()]);
    expect(steps.find((s) => s.key === 'day1')!.rate).toEqual({ of: 2, did: 0, share: null });
  });
});

describe('by week', () => {
  it('groups by the Monday of the sign-up week, newest first', () => {
    expect(weekOf('2027-03-01')).toBe('2027-03-01'); // a Monday
    expect(weekOf('2027-03-07')).toBe('2027-03-01'); // Sunday
    expect(weekOf('2027-03-08')).toBe('2027-03-08');
    const rows = byWeek([
      learner({ signedUp: '2027-03-02' }),
      learner({ signedUp: '2027-03-09', activeDays: [] }),
      learner({ signedUp: '2027-03-03', activeDays: ['2027-03-03', '2027-03-04'] }),
    ]);
    expect(rows.map((r) => [r.week, r.signedUp, r.answered])).toEqual([
      ['2027-03-08', 1, 0],
      ['2027-03-01', 2, 2],
    ]);
    expect(rows[1]!.returns.day1).toEqual({ of: 2, did: 1, share: null });
  });

  it('compares groups by their starters only', () => {
    expect(returnRates([learner({ activeDays: [] }), learner({ activeDays: ['2027-03-01', '2027-03-02'] })]).day1).toEqual({ of: 1, did: 1, share: null });
  });
});
