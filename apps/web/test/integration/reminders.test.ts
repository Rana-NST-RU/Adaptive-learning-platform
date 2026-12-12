// Step 45: review reminders against a real database: who gets one, at most
// once a day even when runs overlap, the unsubscribe link and the cron route's
// guard. No mail provider is configured in tests, so sends are only logged.

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { MemoryCard } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import { enroll } from '../../src/server/learner/service';
import { newUnsubscribeToken, sendDueReminders } from '../../src/server/reminders/send';
import { GET as cron } from '../../src/app/api/cron/reminders/route';
import { GET as unsubscribeGet, POST as unsubscribePost } from '../../src/app/api/reminders/unsubscribe/route';
import { courseId, newUser } from './helpers';

const NOON = new Date('2030-01-15T12:00:00Z');
const day = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

const card = (due: Date): MemoryCard => ({
  due: due.toISOString(),
  stability: 3,
  difficulty: 5,
  scheduled_days: 3,
  learning_steps: 0,
  reps: 2,
  lapses: 0,
  state: 2,
  last_review: day(due, -3).toISOString(),
});

/** An enrolled learner with `dueCount` concepts due before NOON (last practised three days earlier), reminders on or off. */
async function learner({ enabled = true, dueCount = 2 } = {}) {
  const user = await newUser();
  await enroll(user.id, courseId());
  const concepts = await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId())).limit(3);
  const seen = day(NOON, -3);
  // enroll() may already have created the states, so write each one's memory card explicitly.
  for (const [i, c] of concepts.entries()) {
    const memory = card(i < dueCount ? day(NOON, -1) : day(NOON, 5));
    await db
      .insert(schema.conceptStates)
      .values({ userId: user.id, conceptId: c.id, pKnown: 0.8, ability: 1, attempts: 4, correct: 3, memory, lastSeenAt: seen })
      .onConflictDoUpdate({ target: [schema.conceptStates.userId, schema.conceptStates.conceptId], set: { memory, lastSeenAt: seen } });
  }
  const token = newUnsubscribeToken();
  await db
    .insert(schema.learnerProfiles)
    .values({ userId: user.id, remindersEnabled: enabled, timezone: 'UTC', unsubscribeToken: token })
    .onConflictDoUpdate({ target: schema.learnerProfiles.userId, set: { remindersEnabled: enabled, timezone: 'UTC', unsubscribeToken: token } });
  return { userId: user.id, token };
}

const logFor = (userId: string) => db.select().from(schema.reminderLog).where(eq(schema.reminderLog.userId, userId));
const profile = async (userId: string) => (await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) }))!;

describe('review reminders', () => {
  it('reminds an opted-in learner with reviews due, once a day, and not a learner who opted out', async () => {
    const on = await learner();
    const off = await learner({ enabled: false });
    const nothingDue = await learner({ dueCount: 0 });

    await sendDueReminders(NOON);
    const [row, ...rest] = await logFor(on.userId);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ dueCount: 2, provider: 'log', status: 'sent' });
    expect((await profile(on.userId)).lastReminderAt).toEqual(NOON);
    expect(await logFor(off.userId)).toEqual([]);
    expect(await logFor(nothingDue.userId)).toEqual([]);

    // Later the same day: nothing new.
    await sendDueReminders(new Date(NOON.getTime() + 3 * 3_600_000));
    expect(await logFor(on.userId)).toHaveLength(1);
  });

  it('sends once when two runs overlap', async () => {
    const { userId } = await learner();
    await Promise.all([sendDueReminders(NOON), sendDueReminders(NOON), sendDueReminders(NOON)]);
    expect(await logFor(userId)).toHaveLength(1);
  });

  it('counts an unanswered reminder, and resets the count once the learner comes back', async () => {
    const { userId } = await learner();
    await sendDueReminders(NOON);
    await sendDueReminders(day(NOON, 1));
    expect((await profile(userId)).remindersIgnored).toBe(1);

    await db
      .update(schema.conceptStates)
      .set({ lastSeenAt: new Date(day(NOON, 1).getTime() + 3_600_000) })
      .where(eq(schema.conceptStates.userId, userId));
    await sendDueReminders(day(NOON, 2));
    const p = await profile(userId);
    expect(p.remindersIgnored).toBe(0);
    expect(await logFor(userId)).toHaveLength(3);
  });

  it('unsubscribes from the email link (GET or one-click POST) without revealing whether a token exists', async () => {
    const a = await learner();
    const b = await learner();
    const res = await unsubscribeGet(new Request(`http://app.test/api/reminders/unsubscribe?token=${a.token}`));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Review reminders are off');
    expect((await profile(a.userId)).remindersEnabled).toBe(false);

    await unsubscribePost(new Request(`http://app.test/api/reminders/unsubscribe?token=${b.token}`, { method: 'POST' }));
    expect((await profile(b.userId)).remindersEnabled).toBe(false);

    const bogus = await unsubscribeGet(new Request('http://app.test/api/reminders/unsubscribe?token=nope'));
    expect(bogus.status).toBe(200);

    await sendDueReminders(NOON);
    expect(await logFor(a.userId)).toEqual([]);
  });

  it('guards the cron route with CRON_SECRET', async () => {
    const req = (auth?: string) => new Request('http://app.test/api/cron/reminders', { headers: auth ? { authorization: auth } : {} });
    delete process.env.CRON_SECRET;
    expect((await cron(req('Bearer anything'))).status).toBe(503);
    process.env.CRON_SECRET = 'test-cron-secret';
    try {
      expect((await cron(req())).status).toBe(401);
      expect((await cron(req('Bearer wrong'))).status).toBe(401);
      const ok = await cron(req('Bearer test-cron-secret'));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ considered: expect.any(Number), sent: expect.any(Number) });
    } finally {
      delete process.env.CRON_SECRET;
    }
  });
});
