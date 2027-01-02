// Daily data retention (Step 50), run by /api/cron/retention or
// `npm run retention -w @alp/web`:
// - tutor chats older than CHAT_RETENTION_DAYS are deleted;
// - agent runs that old keep their counts and summary but lose what the model
//   was sent and replied (it can quote the learner);
// - the assistants' and teachers' memory notes older than MEMORY_RETENTION_DAYS
//   are dropped (Phase J); notes the learner wrote themselves stay until they
//   delete them;
// - an under-16's account that nobody approved within PENDING_ACCOUNT_DAYS is
//   deleted with all its data; so is one whose approval was withdrawn (a parent
//   withdrew, or it left the class that approved it) that long ago and not
//   replaced.
// - Phase J housekeeping: rate-limit counts older than a day, used or expired
//   email links after a week, and ended sign-in sessions after 30 days.

import 'server-only';
import { and, eq, gte, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { CHAT_RETENTION_DAYS, MEMORY_RETENTION_DAYS, PENDING_ACCOUNT_DAYS } from './age';
import { consentState } from './state';

const DAY = 86_400_000;

export async function runRetention(now = new Date()) {
  const chatCutoff = new Date(now.getTime() - CHAT_RETENTION_DAYS * DAY);
  const chats = await db.delete(schema.tutorMessages).where(lt(schema.tutorMessages.createdAt, chatCutoff)).returning({ id: schema.tutorMessages.id });
  const runs = await db
    .update(schema.agentRuns)
    .set({ input: null, output: null, toolCalls: [] })
    .where(
      and(
        lt(schema.agentRuns.createdAt, chatCutoff),
        or(isNotNull(schema.agentRuns.input), isNotNull(schema.agentRuns.output), sql`${schema.agentRuns.toolCalls} <> '[]'::jsonb`),
      ),
    )
    .returning({ id: schema.agentRuns.id });

  const memoryCutoff = new Date(now.getTime() - MEMORY_RETENTION_DAYS * DAY).toISOString();
  const stale = sql`(e->>'source') <> 'learner' and (e->>'at')::timestamptz < ${memoryCutoff}::timestamptz`;
  const notes = await db
    .update(schema.learnerProfiles)
    .set({
      memory: sql`(select coalesce(jsonb_agg(e order by (e->>'at')), '[]'::jsonb) from jsonb_array_elements(${schema.learnerProfiles.memory}) e where not (${stale}))`,
    })
    .where(sql`exists (select 1 from jsonb_array_elements(${schema.learnerProfiles.memory}) e where ${stale})`)
    .returning({ userId: schema.learnerProfiles.userId });

  const pendingCutoff = new Date(now.getTime() - PENDING_ACCOUNT_DAYS * DAY);
  const candidates = await db
    .select({ id: schema.users.id, birthYear: schema.users.birthYear, birthMonth: schema.users.birthMonth, role: schema.users.role })
    .from(schema.users)
    .where(and(isNotNull(schema.users.birthYear), lt(schema.users.createdAt, pendingCutoff), eq(schema.users.role, 'learner')));
  const unapproved: string[] = [];
  for (const u of candidates) {
    if ((await consentState(u, now)) === 'ok') continue;
    const [recent] = await db
      .select({ id: schema.consents.id })
      .from(schema.consents)
      .where(and(eq(schema.consents.userId, u.id), eq(schema.consents.status, 'withdrawn'), gte(schema.consents.decidedAt, pendingCutoff)))
      .limit(1);
    if (!recent) unapproved.push(u.id);
  }
  if (unapproved.length) {
    await db.transaction(async (tx) => {
      await tx.delete(schema.jobs).where(sql`${schema.jobs.payload}->>'userId' in ${unapproved}`);
      await tx.delete(schema.users).where(inArray(schema.users.id, unapproved));
    });
  }

  const dayAgo = new Date(now.getTime() - DAY);
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const monthAgo = new Date(now.getTime() - 30 * DAY);
  const rate = await db.delete(schema.rateEvents).where(lt(schema.rateEvents.at, dayAgo)).returning({ id: schema.rateEvents.id });
  // Monitoring data (Phase J observability): step times for 30 days, alerts and resolved errors for 90.
  const quarterAgo = new Date(now.getTime() - 90 * DAY);
  const timings = await db.delete(schema.timings).where(lt(schema.timings.at, monthAgo)).returning({ id: schema.timings.id });
  const oldAlerts = await db.delete(schema.alerts).where(lt(schema.alerts.createdAt, quarterAgo)).returning({ id: schema.alerts.id });
  const oldErrors = await db
    .delete(schema.appErrors)
    .where(and(isNotNull(schema.appErrors.resolvedAt), lt(schema.appErrors.lastSeen, quarterAgo)))
    .returning({ fingerprint: schema.appErrors.fingerprint });
  const links = await db
    .delete(schema.emailTokens)
    .where(or(lt(schema.emailTokens.expiresAt, weekAgo), lt(schema.emailTokens.usedAt, weekAgo)))
    .returning({ id: schema.emailTokens.id });
  const ended = await db
    .delete(schema.authSessions)
    .where(or(lt(schema.authSessions.expiresAt, monthAgo), lt(schema.authSessions.revokedAt, monthAgo), lt(schema.authSessions.lastSeenAt, monthAgo)))
    .returning({ id: schema.authSessions.id });

  return {
    chatsDeleted: chats.length,
    agentRunsStripped: runs.length,
    memoryProfilesTrimmed: notes.length,
    unapprovedAccountsDeleted: unapproved.length,
    rateEventsDeleted: rate.length,
    timingsDeleted: timings.length,
    alertsDeleted: oldAlerts.length,
    errorsDeleted: oldErrors.length,
    emailLinksDeleted: links.length,
    sessionsDeleted: ended.length,
  };
}
