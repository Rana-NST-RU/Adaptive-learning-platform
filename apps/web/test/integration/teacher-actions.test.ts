// Teacher actions on learners (Step 55) through the routes: a focus for the
// class or one learner (checked, replaced, cleared, expired, merged), what a
// learner's focus is, restarting placement, and a teacher's note in the
// learner's memory. Real session cookies (only next/headers is faked).

import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { newJoinCode } from '../../src/server/cohorts/codes';
import { teacherFocusFor } from '../../src/server/cohorts/actions';
import { appendMemory, readMemory } from '../../src/server/learner/memory';
import { GET as goalsRoute, POST as setGoalRoute } from '../../src/app/api/teach/cohorts/[id]/goals/route';
import { DELETE as clearGoalRoute } from '../../src/app/api/teach/cohorts/[id]/goals/[goalId]/route';
import { POST as learnerAction } from '../../src/app/api/teach/cohorts/[id]/learners/[userId]/route';
import { GET as progressRoute } from '../../src/app/api/teach/cohorts/[id]/progress/route';
import { courseId, newLearner, newUser, probCourseId } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

const DAY = 86_400_000;
const date = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function teacher() {
  const t = await newUser();
  await db.update(schema.users).set({ role: 'teacher' }).where(eq(schema.users.id, t.id));
  return t;
}
async function classWith(teacherId: string, members: string[], course = courseId()) {
  const [c] = await db.insert(schema.cohorts).values({ teacherId, courseId: course, name: 'Set 1', joinCode: newJoinCode() }).returning();
  for (const userId of members) await db.insert(schema.cohortMembers).values({ cohortId: c!.id, userId, status: 'active', agreedNotice: 'test' });
  return c!;
}
const concepts = async (course = courseId()) =>
  db
    .select({ id: schema.concepts.id, name: schema.concepts.name })
    .from(schema.concepts)
    .where(eq(schema.concepts.courseId, course))
    .orderBy(schema.concepts.orderIndex);
const req = (method: string, payload?: unknown) =>
  new Request('http://app.test/', {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });
const read = async <T = { error?: string }>(res: Response) => ({ status: res.status, body: (await res.json()) as T });
const setGoal = (cohortId: string, payload: unknown) => setGoalRoute(req('POST', payload), { params: Promise.resolve({ id: cohortId }) });
const act = (cohortId: string, userId: string, payload: unknown) => learnerAction(req('POST', payload), { params: Promise.resolve({ id: cohortId, userId }) });

describe('a focus', () => {
  it('applies to the class’s members on its course, is replaced, cleared and expires', async () => {
    const t = await teacher();
    const { userId } = await newLearner();
    const c = await classWith(t.id, [userId]);
    const [a, b] = await concepts();
    await signIn(t.id);

    const first = await read<{ id: string }>(await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: date(7) }));
    expect(first.status).toBe(200);
    expect(await teacherFocusFor(userId, courseId())).toEqual({ conceptIds: [a!.id], deadline: date(7) });
    expect(await teacherFocusFor(userId, probCourseId())).toBeNull(); // another course

    const second = await read<{ id: string }>(await setGoal(c.id, { userId: null, conceptIds: [b!.id], deadline: null }));
    expect(await teacherFocusFor(userId, courseId())).toEqual({ conceptIds: [b!.id], deadline: null }); // the class focus was replaced
    const listed = await read<Array<{ id: string; concepts: string[]; learner: string | null }>>(
      await goalsRoute(req('GET'), { params: Promise.resolve({ id: c.id }) }),
    );
    expect(listed.body).toEqual([expect.objectContaining({ id: second.body.id, concepts: [b!.name], learner: null })]);

    expect((await clearGoalRoute(req('DELETE'), { params: Promise.resolve({ id: c.id, goalId: second.body.id }) })).status).toBe(200);
    expect(await teacherFocusFor(userId, courseId())).toBeNull();

    await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: date(1) });
    await db
      .update(schema.teacherGoals)
      .set({ deadline: date(-1) })
      .where(eq(schema.teacherGoals.cohortId, c.id));
    expect(await teacherFocusFor(userId, courseId())).toBeNull(); // past its last day
  });

  it('merges a learner’s own focus with the class’s, keeping the earliest deadline', async () => {
    const t = await teacher();
    const one = await newLearner();
    const two = await newLearner();
    const c = await classWith(t.id, [one.userId, two.userId]);
    const [a, b] = await concepts();
    await signIn(t.id);
    await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: date(10) });
    await setGoal(c.id, { userId: one.userId, conceptIds: [b!.id], deadline: date(3) });
    expect(await teacherFocusFor(one.userId, courseId())).toEqual({ conceptIds: expect.arrayContaining([a!.id, b!.id]), deadline: date(3) });
    expect(await teacherFocusFor(two.userId, courseId())).toEqual({ conceptIds: [a!.id], deadline: date(10) });

    await db.delete(schema.cohortMembers).where(eq(schema.cohortMembers.userId, one.userId)); // left the class
    expect(await teacherFocusFor(one.userId, courseId())).toBeNull();
  });

  it('is checked: the class’s concepts, a future date, a member, the teacher’s own class', async () => {
    const t = await teacher();
    const { userId } = await newLearner();
    const c = await classWith(t.id, [userId]);
    const [a] = await concepts();
    const [other] = await concepts(probCourseId());
    await signIn(t.id);
    expect((await read(await setGoal(c.id, { userId: null, conceptIds: [other!.id], deadline: null }))).body.error).toMatch(/aren’t in this class’s course/);
    expect((await setGoal(c.id, { userId: null, conceptIds: [], deadline: null })).status).toBe(400);
    expect((await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: date(-1) })).status).toBe(400);
    const outsider = await newUser();
    expect((await setGoal(c.id, { userId: outsider.id, conceptIds: [a!.id], deadline: null })).status).toBe(404);

    const stranger = await teacher();
    await signIn(stranger.id);
    expect((await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: null })).status).toBe(404);
    expect((await act(c.id, userId, { action: 'note', note: 'Hello' })).status).toBe(404);
    await signIn(userId);
    expect((await setGoal(c.id, { userId: null, conceptIds: [a!.id], deadline: null })).status).toBe(403);
  });
});

describe('restarting placement', () => {
  it('starts placement again for an enrolled member, and is recorded', async () => {
    const t = await teacher();
    const { userId } = await newLearner(); // placement skipped by the fixture
    const c = await classWith(t.id, [userId]);
    await signIn(t.id);
    expect((await act(c.id, userId, { action: 'reset_placement' })).status).toBe(200);
    const e = await db.query.enrollments.findFirst({ where: eq(schema.enrollments.userId, userId) });
    expect(e?.placement?.status).toBe('active');
    const log = await db.select().from(schema.teacherActions).where(eq(schema.teacherActions.userId, userId));
    expect(log.map((l) => [l.action, l.teacherId])).toEqual([['reset_placement', t.id]]);

    const notStarted = await newUser();
    await db.insert(schema.cohortMembers).values({ cohortId: c.id, userId: notStarted.id, status: 'active', agreedNotice: 'test' });
    expect((await read(await act(c.id, notStarted.id, { action: 'reset_placement' }))).body.error).toMatch(/hasn’t started/);
  });
});

describe('a teacher’s note', () => {
  it('goes into the learner’s memory as the teacher’s, and the class view still shows no memory', async () => {
    const t = await teacher();
    const { userId } = await newLearner();
    const c = await classWith(t.id, [userId]);
    await signIn(t.id);
    expect((await act(c.id, userId, { action: 'note', note: '  Missed two weeks; rebuild confidence first.  ' })).status).toBe(200);
    expect((await readMemory(userId)).at(-1)).toMatchObject({ source: 'teacher', note: 'Missed two weeks; rebuild confidence first.' });
    expect((await act(c.id, userId, { action: 'note', note: 'x'.repeat(501) })).status).toBe(400);
    expect((await act(c.id, userId, { action: 'note', note: '   ' })).status).toBe(400);

    await appendMemory(userId, 'coach', 'A private coach note.');
    const progress = await progressRoute(req('GET'), { params: Promise.resolve({ id: c.id }) });
    expect(JSON.stringify(await progress.json())).not.toMatch(/private coach note|Missed two weeks/);
  });
});
