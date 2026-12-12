// ─────────────────────────────────────────────────────────────────────────────
// Daily goal, streaks and goal suggestions (Step 46). Pure: no DB, no clock.
//
// Practice time is the time spent answering: each answer's latency, capped at
// 3 minutes (15 for a coding exercise) so a tab left open doesn't count as study. Days are the learner's
// local calendar days.
//
// Streaks forgive: one missed day doesn't end a streak, two in a row do, and a
// day that hasn't ended yet is never a miss. The streak counts practised days
// only. Nothing here is phrased as a loss; a broken streak just isn't shown.
//
// The Coach's goal suggestion is a rule, not a model call, so it can't invent
// numbers: raise the goal one step after meeting it on 5 of the last 7 days,
// lower it after meeting it on at most 1 of 7 when the learner's usual day is
// well short of it. Only one suggestion a week: a goal change or a "keep it"
// restarts the 7-day window.
// ─────────────────────────────────────────────────────────────────────────────

import { localTime } from '../reminders/plan';

export const HABITS = {
  /** An answer counts for at most this long towards practice time... */
  answerCapMs: 3 * 60_000,
  /** ...except a coding exercise (Step 47), which takes minutes to write. */
  exerciseCapMs: 15 * 60_000,
  /** Goal choices, in minutes (onboarding offers the first four). */
  goalOptions: [10, 20, 30, 45, 60] as const,
  /** Days looked at for a goal suggestion, and the wait between suggestions. */
  windowDays: 7,
  /** Days meeting the goal in the window before suggesting a bigger one. */
  raiseAfterMet: 5,
  /** At most this many goal days in the window before suggesting a smaller one... */
  lowerAtMostMet: 1,
  /** ...and only when the learner's typical practice day is below this share of the goal. */
  lowerBelowShare: 0.6,
} as const;

export interface Answer {
  at: Date;
  latencyMs: number;
  format?: string;
}

/** Practice minutes per local date (YYYY-MM-DD). */
export function minutesByDay(answers: Answer[], tz: string): Map<string, number> {
  const days = new Map<string, number>();
  for (const a of answers) {
    const d = localTime(a.at, tz).date;
    const cap = a.format === 'code_exercise' ? HABITS.exerciseCapMs : HABITS.answerCapMs;
    days.set(d, (days.get(d) ?? 0) + Math.min(Math.max(a.latencyMs, 0), cap) / 60_000);
  }
  return days;
}

/** The date n days after (or before, for negative n) a YYYY-MM-DD date. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface Streak {
  /** Practised days in the current streak (0 when there is none). */
  current: number;
  best: number;
  practisedToday: boolean;
  /** Yesterday was the one forgiven miss: practising today keeps the streak. */
  keepItToday: boolean;
}

export function streak(practised: Iterable<string>, today: string): Streak {
  const days = new Set([...practised].filter((d) => d <= today));
  const practisedToday = days.has(today);

  // Current: walk back from today (or yesterday, while today is still open).
  let current = 0;
  let misses = 0;
  for (let d = practisedToday ? today : addDays(today, -1); days.size > 0; d = addDays(d, -1)) {
    if (days.has(d)) {
      current++;
      misses = 0;
    } else if (++misses >= 2) break;
    if (current === days.size) break;
  }

  // Best: the same rule over the whole history.
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...days].sort()) {
    run = prev && d <= addDays(prev, 2) ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }

  const keepItToday = current > 0 && !practisedToday && !days.has(addDays(today, -1));
  return { current, best: Math.max(best, current), practisedToday, keepItToday };
}

export interface DailyProgress {
  minutes: number;
  goal: number;
  /** 0–1, for the progress bar. */
  share: number;
  met: boolean;
}

export function dailyProgress(minutesToday: number, goal: number): DailyProgress {
  const minutes = Math.floor(minutesToday);
  return { minutes, goal, share: goal > 0 ? Math.min(minutesToday / goal, 1) : 1, met: minutesToday >= goal };
}

export interface GoalSuggestion {
  minutes: number;
  direction: 'up' | 'down';
  reason: string;
}

export interface GoalInput {
  goal: number;
  /** Practice minutes per local date. */
  days: Map<string, number>;
  today: string;
  /** When the goal was last set or a suggestion was declined; null if never. */
  reviewedOn: string | null;
}

/**
 * Looks at the last 7 finished days (today is still open). Needs a full week
 * since the goal was last reviewed and since the first practice day.
 */
export function suggestGoal({ goal, days, today, reviewedOn }: GoalInput): GoalSuggestion | null {
  const first = [...days.keys()].sort()[0];
  if (!first) return null;
  const windowStart = addDays(today, -HABITS.windowDays);
  if (first > windowStart || (reviewedOn && reviewedOn > windowStart)) return null;

  const week = Array.from({ length: HABITS.windowDays }, (_, i) => days.get(addDays(windowStart, i)) ?? 0);
  const met = week.filter((m) => m >= goal).length;
  const options: readonly number[] = HABITS.goalOptions;

  if (met >= HABITS.raiseAfterMet) {
    const up = options.find((o) => o > goal);
    if (!up) return null;
    return { minutes: up, direction: 'up', reason: `You met your ${goal}-minute goal on ${met} of the last 7 days. Ready for ${up}?` };
  }

  const practisedDays = week.filter((m) => m > 0).sort((a, b) => a - b);
  const typical = practisedDays.length ? practisedDays[Math.floor((practisedDays.length - 1) / 2)]! : 0;
  if (met <= HABITS.lowerAtMostMet && typical < goal * HABITS.lowerBelowShare) {
    const down = [...options].reverse().find((o) => o < goal && o <= Math.max(typical, options[0]!)) ?? options.find((o) => o < goal);
    if (!down) return null;
    return {
      minutes: down,
      direction: 'down',
      reason: `A goal you can meet most days builds the habit faster. How about ${down} minutes a day for now?`,
    };
  }
  return null;
}
