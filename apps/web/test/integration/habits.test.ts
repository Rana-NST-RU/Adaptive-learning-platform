// Step 46: daily goal, streaks, reviews due across courses and the Coach's
// goal suggestion, against a real database. Practice time comes from the
// learner's answers (latency, capped), in their local time zone.

import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { MemoryCard } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import { enroll } from '../../src/server/learner/service';
import { habitOverview } from '../../src/server/habits/service';
import { courseId, newUser } from './helpers';

const signedIn = vi.hoisted(() => ({ id: '' }));
vi.mock('../../src/server/auth', async (load) => ({
  ...(await load<object>()),
  requireUser: async () => ({ id: signedIn.id, email: 'x@test.local', name: 'X', role: 'learner' }),
}));
const { PUT: putProfile } = await import('../../src/app/api/profile/route');

// 2030-01-15 12:00 UTC is 07:00 in New York.
const NOW = new Date('2030-01-15T12:00:00Z');
const daysAgo = (n: number, hourUtc = 15) => new Date(Date.UTC(2030, 0, 15 - n, hourUtc));

async function learner({ goal = 20, timezone = 'America/New_York', reviewedAt = null as Date | null } = {}) {
  const user = await newUser();
  await enroll(user.id, courseId());
  await db.insert(schema.learnerProfiles).values({ userId: user.id, dailyGoalMinutes: goal, timezone, goalReviewedAt: reviewedAt });
  return user.id;
}

/** Answers worth `minutes` (one 2-minute answer per 2 minutes) at the given time. */
async function practise(userId: string, at: Date, minutes: number) {
  const item = (
    await db
      .select({ id: schema.items.id, conceptId: schema.items.conceptId })
      .from(schema.items)
      .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
      .where(eq(schema.concepts.courseId, courseId()))
      .limit(1)
  )[0]!;
  const rows = Array.from({ length: Math.ceil(minutes / 2) }, (_, i) => ({
    userId,
    itemId: item.id,
    conceptId: item.conceptId,
    response: 'a',
    correct: true,
    latencyMs: 120_000,
    createdAt: new Date(at.getTime() + i * 1000),
  }));
  await db.insert(schema.attempts).values(rows);
}

const card = (due: Date): MemoryCard => ({
  due: due.toISOString(),
  stability: 3,
  difficulty: 5,
  scheduled_days: 3,
  learning_steps: 0,
  reps: 2,
  lapses: 0,
  state: 2,
  last_review: daysAgo(4).toISOString(),
});

describe('daily goal and streaks', () => {
  it('counts today in the learner’s time zone, with a forgiving streak', async () => {
    const userId = await learner();
    await practise(userId, daysAgo(0, 11), 8); // 06:00 today in New York
    await practise(userId, daysAgo(0, 4), 6); // 23:00 yesterday in New York, so yesterday, not today
    await practise(userId, daysAgo(3), 10); // two days ago was missed: forgiven
    await practise(userId, daysAgo(4), 10);

    const h = await habitOverview(userId, NOW);
    expect(h.today).toMatchObject({ minutes: 8, goal: 20, met: false });
    expect(h.streak).toMatchObject({ current: 4, practisedToday: true });
  });

  it('caps an answer left open at 3 minutes', async () => {
    const userId = await learner({ timezone: 'UTC' });
    await practise(userId, daysAgo(0, 9), 2);
    await db
      .update(schema.attempts)
      .set({ latencyMs: 45 * 60_000 })
      .where(eq(schema.attempts.userId, userId));
    expect((await habitOverview(userId, NOW)).today.minutes).toBe(3);
  });

  it('counts reviews due across enrolled courses', async () => {
    const userId = await learner();
    const concepts = await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId())).limit(2);
    for (const c of concepts) {
      await db
        .update(schema.conceptStates)
        .set({ memory: card(daysAgo(1)) })
        .where(and(eq(schema.conceptStates.userId, userId), eq(schema.conceptStates.conceptId, c.id)));
    }
    const h = await habitOverview(userId, NOW);
    expect(h.due).toEqual([{ courseId: courseId(), title: expect.any(String), due: 2 }]);
  });
});

describe('the Coach’s goal suggestion', () => {
  it('suggests a bigger goal after a strong week; keeping the goal or changing it waits another week', async () => {
    const userId = await learner({ reviewedAt: daysAgo(10) });
    for (const n of [1, 2, 3, 5, 7]) await practise(userId, daysAgo(n), 24);
    expect((await habitOverview(userId, NOW)).suggestion).toMatchObject({ minutes: 30, direction: 'up' });

    signedIn.id = userId;
    const put = (input: object) => putProfile(new Request('http://x/api/profile', { method: 'PUT', body: JSON.stringify(input) }));
    const profile = async () => (await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) }))!;
    vi.useFakeTimers({ toFake: ['Date'] }); // the route stamps the clock; only Date is faked, so the database driver's timers still run
    try {
      vi.setSystemTime(NOW);
      expect((await put({ keepGoal: true })).status).toBe(200);
      expect(await profile()).toMatchObject({ dailyGoalMinutes: 20, goalReviewedAt: NOW });
      expect((await habitOverview(userId, NOW)).suggestion).toBeNull();

      vi.setSystemTime(daysAgo(-1));
      await put({ dailyGoalMinutes: 30 });
      expect(await profile()).toMatchObject({ dailyGoalMinutes: 30, goalReviewedAt: daysAgo(-1) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('suggests nothing in the first week', async () => {
    const userId = await learner();
    for (const n of [1, 2, 3, 4, 5]) await practise(userId, daysAgo(n), 30);
    expect((await habitOverview(userId, NOW)).suggestion).toBeNull();
  });
});
