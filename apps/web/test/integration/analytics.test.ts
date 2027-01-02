// Product analytics (Phase J): the admin Analytics view worked out from stored
// accounts, consents, enrolments, sessions, answers and reminders. Everything
// here is dated in 2098, so the shared database's other rows (all recent) fall
// outside the range. Local days follow each learner's time zone.

import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { db, schema } from '../../src/server/db';
import { analyticsView } from '../../src/server/admin/analytics';
import { courseId } from './helpers';

const NOW = new Date('2098-03-15T12:00:00Z');
const at = (iso: string) => new Date(iso);
const made: string[] = [];

async function person(o: { tz?: string; birthYear?: number; role?: 'learner' | 'teacher'; remindersOn?: boolean; createdAt?: Date } = {}) {
  const [u] = await db
    .insert(schema.users)
    .values({
      email: `an-${randomUUID()}@test.local`,
      name: 'Analytics learner',
      passwordHash: 'x',
      role: o.role ?? 'learner',
      birthYear: o.birthYear ?? 2070,
      birthMonth: 1,
      createdAt: o.createdAt ?? at('2098-02-01T08:00:00Z'),
    })
    .returning();
  made.push(u!.id);
  await db.insert(schema.learnerProfiles).values({ userId: u!.id, timezone: o.tz ?? 'UTC', remindersEnabled: o.remindersOn ?? false });
  return u!.id;
}

async function session(userId: string, startedAt: Date, answers: Date[]) {
  const [s] = await db.insert(schema.sessions).values({ userId, courseId: courseId(), startedAt }).returning();
  const [item] = await db
    .select()
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .where(eq(schema.concepts.courseId, courseId()))
    .limit(1);
  for (const createdAt of answers)
    await db.insert(schema.attempts).values({
      userId,
      sessionId: s!.id,
      itemId: item!.items.id,
      conceptId: item!.concepts.id,
      response: 'a',
      correct: true,
      latencyMs: 1000,
      createdAt,
    });
}

const enrol = (userId: string, placement: schema.PlacementRecord | null = null) =>
  db.insert(schema.enrollments).values({ userId, courseId: courseId(), placement });

afterAll(async () => {
  if (made.length) await db.delete(schema.users).where(inArray(schema.users.id, made));
});

describe('analytics', () => {
  it('works out the funnel, returns, drop-offs and reminders from stored records', async () => {
    // A: Kolkata. First answers 1 Feb at 15:30 local; back at 00:30 local on 2 Feb (still 1 Feb in UTC), and on 9 Feb (day 8).
    const a = await person({ tz: 'Asia/Kolkata', remindersOn: true });
    await enrol(a);
    await session(
      a,
      at('2098-02-01T10:00:00Z'),
      [1, 2, 3, 4, 5, 6].map((m) => at(`2098-02-01T10:0${m}:00Z`)),
    );
    await session(a, at('2098-02-01T19:00:00Z'), [at('2098-02-01T19:00:00Z')]);
    await session(a, at('2098-02-09T09:00:00Z'), [at('2098-02-09T09:00:00Z')]);
    // B: two answers in the first session.
    // Back once 36 hours after a reminder (day 3): not within 24 hours. Placement finished.
    const b = await person();
    await enrol(b, { status: 'done', belief: null, startedAt: '2098-02-01T09:00:00Z', finishedAt: '2098-02-01T09:10:00Z' });
    await session(b, at('2098-02-01T10:00:00Z'), [at('2098-02-01T10:00:00Z'), at('2098-02-01T10:01:00Z')]);
    await session(b, at('2098-02-04T06:00:00Z'), [at('2098-02-04T06:00:00Z')]);
    // C: 14 in 2098, nobody approved: not allowed to practise.
    // A parent was asked but hasn't answered, and an earlier request was declined.
    const c = await person({ birthYear: 2083 });
    await db.insert(schema.consents).values([
      { userId: c, kind: 'parent', status: 'pending', noticeVersion: 'test' },
      { userId: c, kind: 'parent', status: 'declined', noticeVersion: 'test' },
    ]);
    // D: an unknown time zone (falls back to UTC) and never chose a course.
    const d = await person({ tz: 'Mars/Olympus_Mons' });
    // E: started placement three days ago and opened a session without answering.
    const e = await person();
    await enrol(e, { status: 'active', belief: null, startedAt: '2098-03-12T12:00:00Z' });
    await session(e, at('2098-03-12T12:00:00Z'), []);
    // Not counted: a teacher, and a learner who signed up before the range.
    await person({ role: 'teacher' });
    await person({ createdAt: at('2097-01-01T00:00:00Z') });
    // Reminders: A answers within 24 hours (the 19:00 session), B doesn't.
    await db.insert(schema.reminderLog).values([
      { userId: a, sentAt: at('2098-02-01T18:00:00Z'), dueCount: 3, provider: 'resend', status: 'sent' },
      { userId: b, sentAt: at('2098-02-02T18:00:00Z'), dueCount: 3, provider: 'resend', status: 'sent' },
      { userId: b, sentAt: at('2098-02-03T18:00:00Z'), dueCount: 3, provider: 'resend', status: 'failed' },
    ]);
    void d;

    const v = await analyticsView(90, NOW);
    expect(v.learners).toBe(5);
    const steps = Object.fromEntries(v.funnel.map((s) => [s.key, [s.rate.did, s.rate.of]]));
    expect(steps).toEqual({
      signedUp: [5, 5],
      allowed: [4, 5],
      enrolled: [3, 4],
      answered: [2, 3],
      realSession: [1, 2],
      day1: [1, 2], // only in Kolkata time is A's 19:00 UTC answer the next day
      day7: [1, 2],
      day30: [0, 2],
    });
    expect(v.weeks.map((w) => [w.week, w.signedUp, w.answered])).toEqual([['2098-01-27', 5, 2]]);
    expect(v.dropOffs).toEqual({ sessions: 6, empty: 1, placements: 2, unfinished: 1 });
    expect(v.reminders.followedUp).toMatchObject({ did: 1, of: 2 });
    expect(v.reminders.on.day1).toMatchObject({ did: 1, of: 1 });
    expect(v.reminders.off.day1).toMatchObject({ did: 0, of: 1 });

    // A shorter range leaves them all out.
    expect((await analyticsView(30, NOW)).learners).toBe(0);
  });
});
