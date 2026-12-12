// ─────────────────────────────────────────────────────────────────────────────
// Review reminders (Step 45): who gets an email right now. Pure: no DB, no clock.
//
// FSRS spaces reviews on the assumption that learners come back when they are
// due. A reminder goes to a learner who opted in, has at least one review due,
// and hasn't practised today, at most once a local day, outside quiet hours.
// After three reminders in a row that the learner didn't come back after, it
// slows to once a week, so an ignored reminder never becomes daily nagging.
// ─────────────────────────────────────────────────────────────────────────────

export const REMINDERS = {
  /** Local hours when reminders may go out: [from, to). Outside this is quiet hours. */
  sendFrom: 9,
  sendUntil: 21,
  /** Minimum gap between two reminders, even across a time-zone change. */
  minGapHours: 20,
  /** Ignored reminders in a row before slowing down. */
  ignoredBeforeBackoff: 3,
  backoffDays: 7,
} as const;

export interface ReminderInput {
  enabled: boolean;
  timezone: string;
  now: Date;
  /** Concepts whose FSRS review is due (engine isDue, as on the dashboard). */
  due: number;
  lastReminderAt: Date | null;
  /** Latest answer on any concept. */
  lastActiveAt: Date | null;
  ignored: number;
}

export type ReminderDecision =
  { send: true } | { send: false; reason: 'off' | 'nothing due' | 'quiet hours' | 'practised today' | 'already reminded' | 'backing off' };

const HOUR = 3_600_000;

/** A valid IANA zone, else UTC. */
export function safeTimeZone(tz: string | null | undefined): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** Local calendar date (YYYY-MM-DD) and hour in a time zone. */
export function localTime(at: Date, tz: string): { date: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: safeTimeZone(tz), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export function planReminder(i: ReminderInput): ReminderDecision {
  if (!i.enabled) return { send: false, reason: 'off' };
  if (i.due < 1) return { send: false, reason: 'nothing due' };
  const local = localTime(i.now, i.timezone);
  if (local.hour < REMINDERS.sendFrom || local.hour >= REMINDERS.sendUntil) return { send: false, reason: 'quiet hours' };
  if (i.lastActiveAt && localTime(i.lastActiveAt, i.timezone).date === local.date) return { send: false, reason: 'practised today' };
  if (i.lastReminderAt) {
    const gap = i.now.getTime() - i.lastReminderAt.getTime();
    if (localTime(i.lastReminderAt, i.timezone).date === local.date || gap < REMINDERS.minGapHours * HOUR) return { send: false, reason: 'already reminded' };
    if (i.ignored >= REMINDERS.ignoredBeforeBackoff && gap < REMINDERS.backoffDays * 24 * HOUR) return { send: false, reason: 'backing off' };
  }
  return { send: true };
}

/** Whether the previous reminder went unanswered: no practice since it was sent. */
export function wasIgnored(lastReminderAt: Date | null, lastActiveAt: Date | null): boolean {
  return !!lastReminderAt && (!lastActiveAt || lastActiveAt < lastReminderAt);
}
