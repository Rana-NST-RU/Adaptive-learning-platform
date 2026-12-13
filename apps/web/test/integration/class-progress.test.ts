// The teacher's class progress (Step 52): the grid shows the same numbers as
// the learner's own insights, looking writes nothing, only the class's course
// and active members count, who looks stuck, the common mix-ups, and the
// drill-down's scope. Real session cookies (only next/headers is faked).

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { learnerOverview, submitAnswer } from '../../src/server/learner/service';
import { newJoinCode } from '../../src/server/cohorts/codes';
import type { LearnerRow } from '../../src/server/cohorts/progress';
import { GET as progressRoute } from '../../src/app/api/teach/cohorts/[id]/progress/route';
import { GET as learnerRoute } from '../../src/app/api/teach/cohorts/[id]/learners/[userId]/route';
import { answer, choiceItemsOnly, courseId, itemRow, newLearner, newUser, probCourseId } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';
choiceItemsOnly();

const DAY = 86_400_000;
type Progress = {
  concepts: Array<{ id: string; name: string }>;
  learners: LearnerRow[];
  misconceptions: Array<{ concept: string; description: string; learners: number }>;
};

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function teacher() {
  const t = await newUser();
  await db.update(schema.users).set({ role: 'teacher' }).where(eq(schema.users.id, t.id));
  return t;
}
async function classOf(teacherId: string, course = courseId()) {
  const [c] = await db.insert(schema.cohorts).values({ teacherId, courseId: course, name: 'Set 1', joinCode: newJoinCode() }).returning();
  return c!;
}
const addMember = (cohortId: string, userId: string, status: 'active' | 'pending' = 'active') =>
  db.insert(schema.cohortMembers).values({ cohortId, userId, status, agreedNotice: 'test' });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const get = new Request('http://app.test/', { method: 'GET' });
async function progressAs(userId: string, cohortId: string) {
  await signIn(userId);
  const res = await progressRoute(get, params({ id: cohortId }));
  return { status: res.status, body: (await res.json()) as Progress };
}
const conceptStateCount = async (userId: string) => (await db.select().from(schema.conceptStates).where(eq(schema.conceptStates.userId, userId))).length;

describe('class progress', () => {
  it('shows the same mastery as the learner’s own insights, and only active members', async () => {
    const t = await teacher();
    const c = await classOf(t.id);
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    await submitAnswer(userId, sessionId, answer(item.id, item.answer));
    await db.update(schema.users).set({ name: 'Ada Active' }).where(eq(schema.users.id, userId));
    await addMember(c.id, userId);
    const waiting = await newUser();
    await addMember(c.id, waiting.id, 'pending');

    const { status, body } = await progressAs(t.id, c.id);
    expect(status).toBe(200);
    expect(body.learners.map((l) => l.userId)).toEqual([userId]); // the waiting learner isn't shown
    const own = await learnerOverview(userId, courseId());
    for (const concept of own.concepts) expect(body.learners[0]!.cells[concept.id]).toEqual({ mastery: concept.mastery, status: concept.status });
    expect(body.learners[0]).toMatchObject({ name: 'Ada Active', placement: 'skipped', streak: 1 });
    expect(body.learners[0]!.lastPractised).not.toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/@test\.local|birth/i);
  });

  it('writes nothing when a teacher looks at a learner who hasn’t started', async () => {
    const t = await teacher();
    const c = await classOf(t.id);
    const fresh = await newUser();
    await addMember(c.id, fresh.id);
    const { body } = await progressAs(t.id, c.id);
    expect(body.learners[0]!.stuck).toEqual(['hasn’t started']);
    expect(body.learners[0]!.placement).toBe('none');
    expect(await conceptStateCount(fresh.id)).toBe(0);
  });

  it('counts only answers on the class’s course', async () => {
    const t = await teacher();
    const c = await classOf(t.id, probCourseId());
    const { userId, sessionId, step } = await newLearner(); // practises DSA, not probability
    await submitAnswer(userId, sessionId, answer(step.item.id, (await itemRow(step.item.id)).answer));
    expect((await db.select().from(schema.attempts).where(eq(schema.attempts.userId, userId))).length).toBe(1);
    await db
      .update(schema.attempts)
      .set({ createdAt: new Date(Date.now() - 3 * DAY) })
      .where(eq(schema.attempts.userId, userId));
    await addMember(c.id, userId);
    const { body } = await progressAs(t.id, c.id);
    expect(body.learners[0]).toMatchObject({ lastPractised: null, minutesLast7Days: 0, streak: 0, stuck: ['hasn’t started'] });
  });

  it('flags repeated mix-ups and idle learners, and lists the class’s common mix-ups', async () => {
    const t = await teacher();
    const c = await classOf(t.id);
    const concept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.courseId, courseId()) }))!;
    const mis = concept.misconceptions[0]!;
    const a = await newUser();
    const b = await newUser();
    for (const [u, n] of [
      [a.id, 3],
      [b.id, 1],
    ] as const) {
      await db.insert(schema.conceptStates).values({ userId: u, conceptId: concept.id, pKnown: 0.2, ability: 0, misconceptions: { [mis.id]: n } });
      await addMember(c.id, u);
    }
    // b practised 10 days ago, then stopped.
    const item = (await db.query.items.findFirst({ where: eq(schema.items.conceptId, concept.id) }))!;
    await db
      .insert(schema.attempts)
      .values({
        userId: b.id,
        itemId: item.id,
        conceptId: concept.id,
        response: 'x',
        correct: false,
        latencyMs: 9_000,
        createdAt: new Date(Date.now() - 10 * DAY),
      });

    const { body } = await progressAs(t.id, c.id);
    const row = (id: string) => body.learners.find((l) => l.userId === id)!;
    expect(row(a.id).repeatedMisconceptions).toEqual([mis.description]);
    expect(row(a.id).stuck).toContain('repeats a mix-up');
    expect(row(b.id).repeatedMisconceptions).toEqual([]);
    expect(row(b.id).stuck).toEqual(['no practice for 10 days']);
    expect(body.misconceptions[0]).toEqual({ concept: concept.name, description: mis.description, learners: 2 });
  });

  it('is only for the class’s own teacher (or an admin)', async () => {
    const t = await teacher();
    const c = await classOf(t.id);
    const other = await teacher();
    expect((await progressAs(other.id, c.id)).status).toBe(404);
    const learner = await newUser();
    expect((await progressAs(learner.id, c.id)).status).toBe(403);
    const admin = await newUser();
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, admin.id));
    expect((await progressAs(admin.id, c.id)).status).toBe(200);
  });
});

describe('one learner', () => {
  it('shows the insights table for members only, on the class’s course', async () => {
    const t = await teacher();
    const c = await classOf(t.id);
    const { userId } = await newLearner();
    await addMember(c.id, userId);
    const pending = await newUser();
    await addMember(c.id, pending.id, 'pending');
    const outsider = await newUser();

    await signIn(t.id);
    const res = await learnerRoute(get, params({ id: c.id, userId }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { concepts: Array<{ id: string; mastery: number }> };
    const own = await learnerOverview(userId, courseId());
    expect(body.concepts.map((x) => [x.id, x.mastery])).toEqual(own.concepts.map((x) => [x.id, x.mastery]));
    for (const id of [pending.id, outsider.id]) expect((await learnerRoute(get, params({ id: c.id, userId: id }))).status).toBe(404);

    const other = await teacher();
    await signIn(other.id);
    expect((await learnerRoute(get, params({ id: c.id, userId }))).status).toBe(404);
    const stray = randomUUID();
    await signIn(t.id);
    expect((await learnerRoute(get, params({ id: stray, userId }))).status).toBe(404);
  });
});
