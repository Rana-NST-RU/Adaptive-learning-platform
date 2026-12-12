import { describe, expect, it } from 'vitest';
import { addDays, dailyProgress, HABITS, minutesByDay, streak, suggestGoal } from './plan';

const TODAY = '2030-01-15';
const ago = (n: number) => addDays(TODAY, -n);
const week = (minutes: number[]) => new Map(minutes.map((m, i) => [ago(7 - i), m] as const).filter(([, m]) => m > 0));

describe('minutesByDay', () => {
  it('caps each answer at 3 minutes and groups by local date', () => {
    const days = minutesByDay(
      [
        { at: new Date('2030-01-15T10:00:00Z'), latencyMs: 60_000 },
        { at: new Date('2030-01-15T10:05:00Z'), latencyMs: 30 * 60_000 }, // tab left open: counts 3 min
        { at: new Date('2030-01-16T03:00:00Z'), latencyMs: 120_000 }, // 2030-01-15 evening in New York
      ],
      'America/New_York',
    );
    expect(days.get('2030-01-15')).toBe(6);
    expect(days.size).toBe(1);
  });

  it('lets a coding exercise count for up to 15 minutes', () => {
    const at = new Date('2030-01-15T10:00:00Z');
    const days = minutesByDay(
      [
        { at, latencyMs: 9 * 60_000, format: 'code_exercise' },
        { at, latencyMs: 60 * 60_000, format: 'code_exercise' },
      ],
      'UTC',
    );
    expect(days.get('2030-01-15')).toBe(24);
  });
});

describe('streak', () => {
  it('counts practised days back from today', () => {
    expect(streak([TODAY, ago(1), ago(2)], TODAY)).toEqual({ current: 3, best: 3, practisedToday: true, keepItToday: false });
  });

  it('does not break while today is still open', () => {
    expect(streak([ago(1), ago(2)], TODAY)).toMatchObject({ current: 2, practisedToday: false, keepItToday: false });
  });

  it('forgives one missed day, and says practising today keeps it', () => {
    expect(streak([TODAY, ago(2), ago(3)], TODAY).current).toBe(3);
    expect(streak([ago(2), ago(3)], TODAY)).toMatchObject({ current: 2, keepItToday: true });
  });

  it('ends after two missed days in a row, but keeps the best', () => {
    expect(streak([TODAY, ago(3), ago(4), ago(5)], TODAY)).toMatchObject({ current: 1, best: 3 });
    expect(streak([ago(3), ago(4)], TODAY)).toMatchObject({ current: 0, best: 2, keepItToday: false });
  });

  it('is zero with no practice, and ignores future dates', () => {
    expect(streak([], TODAY)).toEqual({ current: 0, best: 0, practisedToday: false, keepItToday: false });
    expect(streak([addDays(TODAY, 1)], TODAY).current).toBe(0);
  });
});

describe('dailyProgress', () => {
  it('shows whole minutes and caps the bar at full', () => {
    expect(dailyProgress(12.7, 20)).toEqual({ minutes: 12, goal: 20, share: 12.7 / 20, met: false });
    expect(dailyProgress(25, 20)).toMatchObject({ share: 1, met: true });
  });
});

describe('suggestGoal', () => {
  it('suggests one step up after meeting the goal on 5 of the last 7 days', () => {
    const s = suggestGoal({ goal: 20, days: week([25, 22, 0, 20, 30, 0, 21]), today: TODAY, reviewedOn: null });
    expect(s).toMatchObject({ minutes: 30, direction: 'up' });
    expect(s!.reason).toContain('5 of the last 7 days');
  });

  it('suggests a smaller goal the learner usually reaches when the goal is rarely met', () => {
    expect(suggestGoal({ goal: 45, days: week([12, 0, 15, 0, 11, 0, 50]), today: TODAY, reviewedOn: null })).toMatchObject({ minutes: 10, direction: 'down' });
    expect(suggestGoal({ goal: 45, days: week([25, 0, 22, 0, 24, 0, 0]), today: TODAY, reviewedOn: null })).toMatchObject({ minutes: 20 });
  });

  it('stays quiet in between, at the top option, and when close to the goal', () => {
    expect(suggestGoal({ goal: 20, days: week([25, 22, 0, 0, 30, 0, 10]), today: TODAY, reviewedOn: null })).toBeNull();
    expect(suggestGoal({ goal: 60, days: week([60, 60, 60, 60, 60, 60, 60]), today: TODAY, reviewedOn: null })).toBeNull();
    expect(suggestGoal({ goal: 30, days: week([25, 25, 25, 25, 25, 25, 25]), today: TODAY, reviewedOn: null })).toBeNull();
  });

  it('waits a full week after the first practice and after the goal was last reviewed', () => {
    const met = new Map([...week([25, 25, 25, 25, 25, 25, 25])].slice(1)); // first practice 6 days ago
    expect(suggestGoal({ goal: 20, days: met, today: TODAY, reviewedOn: null })).toBeNull();
    const full = week([25, 25, 25, 25, 25, 25, 25]);
    expect(suggestGoal({ goal: 20, days: full, today: TODAY, reviewedOn: ago(3) })).toBeNull();
    expect(suggestGoal({ goal: 20, days: full, today: TODAY, reviewedOn: ago(HABITS.windowDays) })).not.toBeNull();
  });

  it('never counts today, which is still open', () => {
    const days = week([20, 20, 20, 20, 0, 0, 0]);
    days.set(TODAY, 60);
    expect(suggestGoal({ goal: 20, days, today: TODAY, reviewedOn: null })).toBeNull();
  });
});
