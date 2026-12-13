// Review reminders (Step 45): the DB side. Run hourly by the cron route
// (app/api/cron/reminders) or `npm run reminders -w @alp/web`.
//
// For every opted-in learner: count FSRS reviews due (engine isDue, the same
// count the dashboard shows), plan with planReminder, claim the send with a
// conditional update so two overlapping runs can't both email, send, log.

import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { isDue } from '@alp/engine';
import { db, schema } from '../db';
import { currentFlags } from '../flags';
import { visibleCourses } from '../learner/visibility';
import { reminderEmail } from './email';
import { sendMail } from './mail';
import { planReminder, REMINDERS, wasIgnored, type ReminderDecision } from './plan';

export function newUnsubscribeToken() {
  return randomBytes(24).toString('base64url');
}

export function appUrl() {
  return process.env.APP_URL ?? 'http://localhost:3000';
}

export interface ReminderRun {
  considered: number;
  sent: number;
  failed: number;
  skipped: Partial<Record<Extract<ReminderDecision, { send: false }>['reason'] | 'claimed elsewhere', number>>;
  /** Set when an admin switched reminder emails off (Step 56); nothing was sent. */
  switchedOff?: boolean;
}

export async function sendDueReminders(now: Date = new Date()): Promise<ReminderRun> {
  const run: ReminderRun = { considered: 0, sent: 0, failed: 0, skipped: {} };
  const skip = (reason: keyof ReminderRun['skipped']) => (run.skipped[reason] = (run.skipped[reason] ?? 0) + 1);
  if ((await currentFlags()).reminders === 'off') return { ...run, switchedOff: true }; // Step 56: admin switch

  const learners = await db
    .select({ profile: schema.learnerProfiles, email: schema.users.email, name: schema.users.name })
    .from(schema.learnerProfiles)
    .innerJoin(schema.users, eq(schema.users.id, schema.learnerProfiles.userId))
    // Phase J: never email an address its owner hasn't confirmed.
    .where(and(eq(schema.learnerProfiles.remindersEnabled, true), isNotNull(schema.learnerProfiles.unsubscribeToken), isNotNull(schema.users.emailVerifiedAt)));

  for (const { profile: p, email, name } of learners) {
    run.considered++;
    const states = await db
      .select({ memory: schema.conceptStates.memory, lastSeenAt: schema.conceptStates.lastSeenAt, concept: schema.concepts.name, course: schema.courses.title })
      .from(schema.conceptStates)
      .innerJoin(schema.concepts, eq(schema.concepts.id, schema.conceptStates.conceptId))
      .innerJoin(schema.courses, and(eq(schema.courses.id, schema.concepts.courseId), visibleCourses(p.userId)))
      .innerJoin(schema.enrollments, and(eq(schema.enrollments.userId, schema.conceptStates.userId), eq(schema.enrollments.courseId, schema.concepts.courseId)))
      .where(eq(schema.conceptStates.userId, p.userId));
    const due = states.filter((s) => isDue(s.memory, now)).sort((a, b) => new Date(a.memory!.due).getTime() - new Date(b.memory!.due).getTime());
    const lastActiveAt = states.reduce<Date | null>((m, s) => (s.lastSeenAt && (!m || s.lastSeenAt > m) ? s.lastSeenAt : m), null);

    const decision = planReminder({
      enabled: p.remindersEnabled,
      timezone: p.timezone,
      now,
      due: due.length,
      lastReminderAt: p.lastReminderAt,
      lastActiveAt,
      ignored: p.remindersIgnored,
    });
    if (!decision.send) {
      skip(decision.reason);
      continue;
    }

    // Claim: only a run that finds the last reminder at least minGapHours old may send, so overlapping runs can't both email.
    const ignored = wasIgnored(p.lastReminderAt, lastActiveAt) ? p.remindersIgnored + 1 : 0;
    const claimed = await db
      .update(schema.learnerProfiles)
      .set({ lastReminderAt: now, remindersIgnored: ignored })
      .where(
        and(
          eq(schema.learnerProfiles.userId, p.userId),
          or(
            isNull(schema.learnerProfiles.lastReminderAt),
            lte(schema.learnerProfiles.lastReminderAt, new Date(now.getTime() - REMINDERS.minGapHours * 3_600_000)),
          ),
        ),
      )
      .returning({ userId: schema.learnerProfiles.userId });
    if (!claimed.length) {
      skip('claimed elsewhere');
      continue;
    }

    const mail = reminderEmail({
      name,
      due: due.map((d) => ({ concept: d.concept, course: d.course })),
      appUrl: appUrl(),
      unsubscribeToken: p.unsubscribeToken!,
    });
    const res = await sendMail(email, mail);
    await db
      .insert(schema.reminderLog)
      .values({ userId: p.userId, sentAt: now, dueCount: due.length, provider: res.provider, status: res.ok ? 'sent' : 'failed', error: res.error ?? null });
    if (res.ok) run.sent++;
    else {
      run.failed++;
      // Let the next hourly run try again.
      await db
        .update(schema.learnerProfiles)
        .set({ lastReminderAt: p.lastReminderAt, remindersIgnored: p.remindersIgnored })
        .where(eq(schema.learnerProfiles.userId, p.userId));
    }
  }
  return run;
}

/** One-click unsubscribe: turns reminders off for the token's learner. True if the token matched. */
export async function unsubscribe(token: string): Promise<boolean> {
  if (!token || token.length > 100) return false;
  const rows = await db
    .update(schema.learnerProfiles)
    .set({ remindersEnabled: false, updatedAt: new Date() })
    .where(eq(schema.learnerProfiles.unsubscribeToken, token))
    .returning({ userId: schema.learnerProfiles.userId });
  return rows.length > 0;
}

/** The learner's reminder settings, for the dashboard toggle. */
export async function reminderSettings(userId: string) {
  const p = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) });
  return { enabled: p?.remindersEnabled ?? false, timezone: p?.timezone ?? 'UTC' };
}
