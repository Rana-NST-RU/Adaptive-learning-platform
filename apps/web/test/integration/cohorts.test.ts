// Classes (Step 51) end to end through the routes: a teacher opens a class, an
// adult joins at once, an under-13 waits until the teacher confirms them (which
// records the school's consent), leaving or closing withdraws it, retention
// waits 30 days after that, and teachers see only their own classes.
// Real session cookies (only next/headers is faked).

import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { consentState } from '../../src/server/privacy/state';
import { runRetention } from '../../src/server/privacy/retention';
import { GET as listCohorts, POST as openCohort } from '../../src/app/api/teach/cohorts/route';
import { GET as cohortDetail, DELETE as closeCohort } from '../../src/app/api/teach/cohorts/[id]/route';
import { POST as confirmMember, DELETE as removeMember } from '../../src/app/api/teach/cohorts/[id]/members/[userId]/route';
import { GET as myCohorts } from '../../src/app/api/cohorts/route';
import { POST as joinCohort } from '../../src/app/api/cohorts/join/route';
import { DELETE as leaveCohort } from '../../src/app/api/cohorts/[id]/route';
import { GET as courses } from '../../src/app/api/courses/route';
import { courseId, newUser } from './helpers';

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
const now = new Date();
const bornAged = (n: number) =>
  now.getUTCMonth() === 0 ? { birthYear: now.getUTCFullYear() - n - 1, birthMonth: 12 } : { birthYear: now.getUTCFullYear() - n, birthMonth: 1 };

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function person(role: 'learner' | 'teacher' | 'admin', age = 30, name = 'Class member') {
  const u = await newUser();
  await db
    .update(schema.users)
    .set({ role, name, ...bornAged(age) })
    .where(eq(schema.users.id, u.id));
  return u;
}
const req = (url: string, method: string, payload?: unknown) =>
  new Request(`http://app.test${url}`, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const read = async <T>(res: Response) => ({ status: res.status, body: (await res.json()) as T });

type Opened = { id: string; joinCode: string };
async function openClass(teacherId: string, course = courseId(), name = 'Year 9 set 2') {
  await signIn(teacherId);
  const r = await read<Opened>(await openCohort(req('/api/teach/cohorts', 'POST', { name, courseId: course })));
  expect(r.status).toBe(200);
  return r.body;
}
const join = async (userId: string, code: string, agreed = true) => {
  await signIn(userId);
  return read<{ status: string; error?: string }>(await joinCohort(req('/api/cohorts/join', 'POST', { code, agreed })));
};
const userRow = async (id: string) => (await db.query.users.findFirst({ where: eq(schema.users.id, id) }))!;
const enrolled = async (userId: string, course: string) =>
  !!(await db.query.enrollments.findFirst({ where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, course)) }));

describe('opening a class', () => {
  it('is for teachers, on a ready-made course or their own, with a readable code', async () => {
    const teacher = await person('teacher');
    const c = await openClass(teacher.id);
    expect(c.joinCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const learner = await person('learner');
    await signIn(learner.id);
    expect((await openCohort(req('/api/teach/cohorts', 'POST', { name: 'Mine', courseId: courseId() }))).status).toBe(403);

    const other = await person('teacher');
    const [theirs] = await db
      .insert(schema.courses)
      .values({ slug: `it-${randomUUID()}`, title: 'Their course', description: 'x', ownerId: other.id, source: 'teacher' })
      .returning();
    await signIn(teacher.id);
    expect((await openCohort(req('/api/teach/cohorts', 'POST', { name: 'Not mine', courseId: theirs!.id }))).status).toBe(404);
  });
});

describe('joining', () => {
  it('lets a 16-and-over in at once and enrols them, whatever the code’s case or dashes', async () => {
    const teacher = await person('teacher');
    const c = await openClass(teacher.id);
    const adult = await person('learner', 20);
    expect((await join(adult.id, c.joinCode, false)).status).toBe(400);
    expect((await join(adult.id, 'ZZZZ-ZZZZ')).status).toBe(404);
    const r = await join(adult.id, c.joinCode.toLowerCase().replace('-', ' '));
    expect(r.body.status).toBe('active');
    expect(await enrolled(adult.id, courseId())).toBe(true);
    expect((await join(adult.id, c.joinCode)).body.status).toBe('active'); // joining twice changes nothing

    const mine = await read<Array<{ id: string; status: string; consentFromClass: boolean }>>(await myCohorts());
    expect(mine.body).toEqual([expect.objectContaining({ id: c.id, status: 'active', consentFromClass: false })]);
  });

  it('keeps an under-13 waiting until their teacher confirms them, which is the school’s consent', async () => {
    const teacher = await person('teacher', 40, 'Ms Teacher');
    const c = await openClass(teacher.id);
    const child = await person('learner', 11, 'Sam Child');
    expect(await consentState(await userRow(child.id))).toBe('school');

    await signIn(child.id);
    expect((await courses()).status).toBe(403); // still blocked before joining
    expect((await join(child.id, c.joinCode)).body.status).toBe('pending'); // joining is open to waiting accounts
    expect(await consentState(await userRow(child.id))).toBe('school');
    expect(await enrolled(child.id, courseId())).toBe(false);

    // Another teacher can't see or confirm the class.
    const stranger = await person('teacher');
    await signIn(stranger.id);
    expect((await cohortDetail(req('', 'GET'), params({ id: c.id }))).status).toBe(404);
    expect((await confirmMember(req('', 'POST'), params({ id: c.id, userId: child.id }))).status).toBe(404);
    // A learner can't either.
    await signIn(child.id);
    expect((await confirmMember(req('', 'POST'), params({ id: c.id, userId: child.id }))).status).toBe(403);

    // The teacher sees the name only, and confirms.
    await signIn(teacher.id);
    const detail = await read<{ members: Array<Record<string, unknown>> }>(await cohortDetail(req('', 'GET'), params({ id: c.id })));
    expect(detail.body.members).toEqual([expect.objectContaining({ userId: child.id, name: 'Sam Child', status: 'pending' })]);
    expect(JSON.stringify(detail.body)).not.toContain('@test.local');
    expect((await confirmMember(req('', 'POST'), params({ id: c.id, userId: child.id }))).status).toBe(200);

    expect(await consentState(await userRow(child.id))).toBe('ok');
    expect(await enrolled(child.id, courseId())).toBe(true);
    const consent = await db.query.consents.findFirst({ where: eq(schema.consents.userId, child.id) });
    expect(consent).toMatchObject({ kind: 'school', status: 'granted', grantedBy: teacher.id });
    await signIn(child.id);
    expect((await courses()).status).toBe(200);
  });

  it('asks a 13–15-year-old with a parent’s approval to wait for the teacher too', async () => {
    const teacher = await person('teacher');
    const c = await openClass(teacher.id);
    const teen = await person('learner', 14);
    await db.insert(schema.consents).values({ userId: teen.id, kind: 'parent', status: 'granted', noticeVersion: 'test', decidedAt: now });
    expect((await join(teen.id, c.joinCode)).body.status).toBe('pending');
  });
});

describe('leaving, removal and closing', () => {
  it('withdraws the class’s approval when an under-13 leaves; retention waits 30 days after that', async () => {
    const teacher = await person('teacher');
    const c = await openClass(teacher.id);
    const child = await person('learner', 10);
    await db
      .update(schema.users)
      .set({ createdAt: new Date(now.getTime() - 60 * DAY) })
      .where(eq(schema.users.id, child.id));
    await join(child.id, c.joinCode);
    await signIn(teacher.id);
    await confirmMember(req('', 'POST'), params({ id: c.id, userId: child.id }));

    await signIn(child.id);
    expect((await leaveCohort(req('', 'DELETE'), params({ id: c.id }))).status).toBe(200);
    expect((await leaveCohort(req('', 'DELETE'), params({ id: c.id }))).status).toBe(404);
    expect(await consentState(await userRow(child.id))).toBe('school');
    expect(await db.query.consents.findFirst({ where: eq(schema.consents.userId, child.id) })).toMatchObject({ status: 'withdrawn' });

    await runRetention(now);
    expect(await db.query.users.findFirst({ where: eq(schema.users.id, child.id) })).toBeDefined(); // the account was 60 days old, but lost approval today

    await db
      .update(schema.consents)
      .set({ decidedAt: new Date(now.getTime() - 31 * DAY) })
      .where(eq(schema.consents.userId, child.id));
    await runRetention(now);
    expect(await db.query.users.findFirst({ where: eq(schema.users.id, child.id) })).toBeUndefined();
  });

  it('lets the teacher decline a waiting learner and remove a member', async () => {
    const teacher = await person('teacher');
    const c = await openClass(teacher.id);
    const child = await person('learner', 12);
    const adult = await person('learner', 30);
    await join(child.id, c.joinCode);
    await join(adult.id, c.joinCode);
    await signIn(teacher.id);
    expect((await removeMember(req('', 'DELETE'), params({ id: c.id, userId: child.id }))).status).toBe(200);
    expect((await removeMember(req('', 'DELETE'), params({ id: c.id, userId: adult.id }))).status).toBe(200);
    const detail = await read<{ members: unknown[] }>(await cohortDetail(req('', 'GET'), params({ id: c.id })));
    expect(detail.body.members).toEqual([]);
    expect(await db.query.consents.findFirst({ where: eq(schema.consents.userId, child.id) })).toBeUndefined(); // never confirmed, so no consent
  });

  it('closing a class removes everyone, withdraws its consents, refuses new joins and hides a teacher’s own course', async () => {
    const teacher = await person('teacher');
    const [own] = await db
      .insert(schema.courses)
      .values({ slug: `it-${randomUUID()}`, title: `Class course ${randomUUID()}`, description: 'x', ownerId: teacher.id, source: 'teacher', publishedAt: new Date() })
      .returning();
    const c = await openClass(teacher.id, own!.id);
    const adult = await person('learner', 25);
    const child = await person('learner', 11);

    await signIn(adult.id);
    const titles = async () => ((await (await courses()).json()) as Array<{ title: string }>).map((x) => x.title);
    expect(await titles()).not.toContain(own!.title);
    await join(adult.id, c.joinCode);
    await signIn(adult.id);
    expect(await titles()).toContain(own!.title); // a member sees the class's course

    await join(child.id, c.joinCode);
    await signIn(teacher.id);
    await confirmMember(req('', 'POST'), params({ id: c.id, userId: child.id }));
    expect(await consentState(await userRow(child.id))).toBe('ok');

    expect(await read(await closeCohort(req('', 'DELETE'), params({ id: c.id })))).toEqual({ status: 200, body: { removed: 2 } });
    expect(await consentState(await userRow(child.id))).toBe('school');
    expect(await consentState(await userRow(adult.id))).toBe('ok'); // adults keep their accounts
    await signIn(adult.id);
    expect(await titles()).not.toContain(own!.title);
    expect((await join(adult.id, c.joinCode)).status).toBe(404);
  });
});

describe('teacher scope', () => {
  it('shows a teacher only their own classes and an admin all of them', async () => {
    const a = await person('teacher');
    const b = await person('teacher');
    const admin = await person('admin');
    const ca = await openClass(a.id);
    const cb = await openClass(b.id);
    const ids = async (userId: string) => {
      await signIn(userId);
      return ((await (await listCohorts()).json()) as Array<{ id: string }>).map((x) => x.id);
    };
    expect(await ids(a.id)).toContain(ca.id);
    expect(await ids(a.id)).not.toContain(cb.id);
    expect(await ids(admin.id)).toEqual(expect.arrayContaining([ca.id, cb.id]));
    await signIn(a.id);
    expect((await closeCohort(req('', 'DELETE'), params({ id: cb.id }))).status).toBe(404);
  });
});
