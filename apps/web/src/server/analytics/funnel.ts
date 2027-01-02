// Product analytics for the pilot (Phase J), as pure functions over facts the
// app already keeps (accounts, consents, enrolments, answers, reminders): no
// extra tracking, no per-person output. Days are the learner's local calendar
// days. server/admin/analytics.ts gathers the facts.

export interface LearnerFacts {
  /** Local date of sign-up, YYYY-MM-DD. */
  signedUp: string;
  /** May practise now: no consent needed, or it was given. */
  allowed: boolean;
  /** Chose a course (finished onboarding). */
  enrolled: boolean;
  /** Distinct local dates with at least one answer (placement included), any order. */
  activeDays: string[];
  /** Answers in the learner's first session that had any. */
  firstSessionAnswers: number;
  /** The learner's local date today. */
  today: string;
}

/** Answers in a first session that count as really trying the app. */
export const REAL_SESSION_ANSWERS = 5;

/** Return windows, in days after the first answer's day: next day, the second week, and the week from day 30. */
export const RETURN_WINDOWS = [
  { key: 'day1', label: 'Came back the next day', from: 1, to: 1 },
  { key: 'day7', label: 'Came back around day 7 (days 7–13)', from: 7, to: 13 },
  { key: 'day30', label: 'Came back around day 30 (days 30–36)', from: 30, to: 36 },
] as const;
export type ReturnKey = (typeof RETURN_WINDOWS)[number]['key'];

/** Below this many learners a share is not shown: too few to say. */
export const MIN_GROUP = 5;

const dayNo = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

export interface Rate {
  /** Learners for whom the step could have happened yet. */
  of: number;
  /** Of those, how many did it. */
  did: number;
  /** did / of, or null when `of` is under MIN_GROUP. */
  share: number | null;
}

export const rate = (did: number, of: number): Rate => ({ of, did, share: of >= MIN_GROUP ? did / of : null });

/** Whether a learner came back in a window, or null when the window hasn't fully passed (or they never started). */
export function returned(f: LearnerFacts, w: { from: number; to: number }): boolean | null {
  if (f.activeDays.length === 0) return null;
  const days = f.activeDays.map(dayNo);
  const first = Math.min(...days);
  if (dayNo(f.today) <= first + w.to) return null;
  return days.some((d) => d >= first + w.from && d <= first + w.to);
}

export interface FunnelStep {
  key: 'signedUp' | 'allowed' | 'enrolled' | 'answered' | 'realSession' | ReturnKey;
  label: string;
  /** Against the step before for the first five, against learners who started for the return windows. */
  rate: Rate;
}

export function funnel(facts: LearnerFacts[]): FunnelStep[] {
  const n = facts.length;
  const allowed = facts.filter((f) => f.allowed);
  const enrolled = allowed.filter((f) => f.enrolled);
  const answered = enrolled.filter((f) => f.activeDays.length > 0);
  const real = answered.filter((f) => f.firstSessionAnswers >= REAL_SESSION_ANSWERS);
  const steps: FunnelStep[] = [
    { key: 'signedUp', label: 'Signed up', rate: rate(n, n) },
    { key: 'allowed', label: 'Allowed to practise (approved, if under 16)', rate: rate(allowed.length, n) },
    { key: 'enrolled', label: 'Chose a course', rate: rate(enrolled.length, allowed.length) },
    { key: 'answered', label: 'Answered a first question', rate: rate(answered.length, enrolled.length) },
    { key: 'realSession', label: `Answered ${REAL_SESSION_ANSWERS}+ in their first session`, rate: rate(real.length, answered.length) },
  ];
  for (const w of RETURN_WINDOWS) {
    const seen = answered.map((f) => returned(f, w)).filter((r): r is boolean => r !== null);
    steps.push({ key: w.key, label: w.label, rate: rate(seen.filter(Boolean).length, seen.length) });
  }
  return steps;
}

/** The ISO week's Monday for a local date, as YYYY-MM-DD. */
export function weekOf(d: string): string {
  const n = dayNo(d);
  const weekday = (new Date(n * 86_400_000).getUTCDay() + 6) % 7; // Monday 0
  return new Date((n - weekday) * 86_400_000).toISOString().slice(0, 10);
}

export interface WeekRow {
  week: string;
  signedUp: number;
  answered: number;
  returns: Record<ReturnKey, Rate>;
}

/** Return rates by sign-up week, newest first. */
export function byWeek(facts: LearnerFacts[]): WeekRow[] {
  const groups = new Map<string, LearnerFacts[]>();
  for (const f of facts) {
    const w = weekOf(f.signedUp);
    groups.set(w, [...(groups.get(w) ?? []), f]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([week, fs]) => {
      return { week, signedUp: fs.length, answered: fs.filter((f) => f.activeDays.length > 0).length, returns: returnRates(fs) };
    });
}

/** Return rates of the learners who started, for comparing groups (reminders on against off). */
export function returnRates(facts: LearnerFacts[]): Record<ReturnKey, Rate> {
  const started = facts.filter((f) => f.activeDays.length > 0);
  return Object.fromEntries(
    RETURN_WINDOWS.map((w) => {
      const seen = started.map((f) => returned(f, w)).filter((r): r is boolean => r !== null);
      return [w.key, rate(seen.filter(Boolean).length, seen.length)];
    }),
  ) as Record<ReturnKey, Rate>;
}
