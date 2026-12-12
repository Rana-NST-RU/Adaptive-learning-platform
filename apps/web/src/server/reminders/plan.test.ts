import { describe, expect, it } from 'vitest';
import { localTime, planReminder, safeTimeZone, wasIgnored, type ReminderInput } from './plan';

const at = (iso: string) => new Date(iso);
const base: ReminderInput = {
  enabled: true,
  timezone: 'UTC',
  now: at('2030-01-15T12:00:00Z'),
  due: 2,
  lastReminderAt: null,
  lastActiveAt: at('2030-01-12T12:00:00Z'),
  ignored: 0,
};
const plan = (o: Partial<ReminderInput>) => planReminder({ ...base, ...o });

describe('planReminder', () => {
  it('sends to an opted-in learner with a review due, in the daytime, not yet practised or reminded today', () => {
    expect(plan({})).toEqual({ send: true });
  });

  it('never sends when off or nothing is due', () => {
    expect(plan({ enabled: false })).toEqual({ send: false, reason: 'off' });
    expect(plan({ due: 0 })).toEqual({ send: false, reason: 'nothing due' });
  });

  it('keeps quiet hours in the learner’s own time zone', () => {
    expect(plan({ now: at('2030-01-15T08:59:00Z') })).toEqual({ send: false, reason: 'quiet hours' });
    expect(plan({ now: at('2030-01-15T21:00:00Z') })).toEqual({ send: false, reason: 'quiet hours' });
    // 12:00 UTC is 17:30 in Kolkata (send), 22:00 UTC is 03:30 there (quiet).
    expect(plan({ timezone: 'Asia/Kolkata' })).toEqual({ send: true });
    expect(plan({ timezone: 'Asia/Kolkata', now: at('2030-01-15T22:00:00Z') })).toEqual({ send: false, reason: 'quiet hours' });
  });

  it('skips a learner who already practised today, by their local date', () => {
    // 03:00 UTC on the 15th is still the 14th in New York, so today (the 15th, 11:00 local) has no practice yet.
    const ny = { timezone: 'America/New_York', now: at('2030-01-15T16:00:00Z'), lastActiveAt: at('2030-01-15T03:00:00Z') };
    expect(plan(ny)).toEqual({ send: true });
    expect(plan({ ...ny, timezone: 'UTC' })).toEqual({ send: false, reason: 'practised today' });
  });

  it('sends at most one a day, with a 20-hour minimum gap', () => {
    expect(plan({ lastReminderAt: at('2030-01-15T09:30:00Z') })).toEqual({ send: false, reason: 'already reminded' });
    expect(plan({ lastReminderAt: at('2030-01-14T20:00:00Z') })).toEqual({ send: false, reason: 'already reminded' });
    expect(plan({ lastReminderAt: at('2030-01-14T12:00:00Z') })).toEqual({ send: true });
  });

  it('slows to weekly after three ignored reminders in a row', () => {
    expect(plan({ ignored: 3, lastReminderAt: at('2030-01-14T12:00:00Z') })).toEqual({ send: false, reason: 'backing off' });
    expect(plan({ ignored: 3, lastReminderAt: at('2030-01-08T11:00:00Z') })).toEqual({ send: true });
    expect(plan({ ignored: 2, lastReminderAt: at('2030-01-14T12:00:00Z') })).toEqual({ send: true });
  });

  it('falls back to UTC for an unknown time zone', () => {
    expect(safeTimeZone('Not/AZone')).toBe('UTC');
    expect(safeTimeZone(undefined)).toBe('UTC');
    expect(localTime(at('2030-01-15T12:00:00Z'), 'Not/AZone')).toEqual({ date: '2030-01-15', hour: 12 });
  });
});

describe('wasIgnored', () => {
  it('is true only when there was a reminder and no practice since', () => {
    expect(wasIgnored(null, null)).toBe(false);
    expect(wasIgnored(at('2030-01-14T12:00:00Z'), null)).toBe(true);
    expect(wasIgnored(at('2030-01-14T12:00:00Z'), at('2030-01-13T12:00:00Z'))).toBe(true);
    expect(wasIgnored(at('2030-01-14T12:00:00Z'), at('2030-01-14T18:00:00Z'))).toBe(false);
  });
});
