// Role guards for the portal (Step 49), through the real session cookie and
// role lookup: only next/headers is faked, so getUser reads the role from the
// database exactly as in production.

import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { setRole, listUsers } from '../../src/server/admin/roles';
import { GET as adminUsers } from '../../src/app/api/admin/users/route';
import { PUT as putRole } from '../../src/app/api/admin/users/[id]/role/route';
import { GET as teachCourses } from '../../src/app/api/teach/courses/route';
import AdminPage from '../../src/app/admin/page';
import TeachPage from '../../src/app/teach/page';
import { newUser } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

async function signIn(userId: string | null) {
  jar.clear();
  if (userId) await startUserSession(userId);
}

type Role = 'learner' | 'teacher' | 'admin';
async function userWith(role: Role) {
  const u = await newUser();
  if (role !== 'learner') await db.update(schema.users).set({ role }).where(eq(schema.users.id, u.id));
  return u;
}
async function courseOwnedBy(ownerId: string) {
  const [c] = await db
    .insert(schema.courses)
    .values({ slug: `it-${randomUUID()}`, title: `Course of ${ownerId.slice(0, 6)}`, description: 'd', ownerId, source: 'agent', status: 'ready' })
    .returning();
  return c!;
}

const get = (url = 'http://app.test/api/admin/users') => adminUsers(new Request(url));
const put = (id: string, role: string) =>
  putRole(
    new Request(`http://app.test/api/admin/users/${id}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
      headers: { 'content-type': 'application/json' },
    }),
    {
      params: Promise.resolve({ id }),
    },
  );
const ids = async (res: Response) => ((await res.json()) as Array<{ id: string }>).map((r) => r.id);
/** How a page guard stopped rendering: Next's not-found or redirect signal. */
const stoppedBy = (page: Promise<unknown>) =>
  page.then(
    () => 'rendered',
    (e: { digest?: string }) =>
      e.digest?.includes(';404') ? 'not found' : e.digest?.startsWith('NEXT_REDIRECT') ? `redirect ${e.digest.split(';')[2]}` : `error ${String(e)}`,
  );
const adminPage = () => stoppedBy(AdminPage({ searchParams: Promise.resolve({}) }));
const teachPage = () => stoppedBy(TeachPage());

let learner: { id: string; email: string }, teacherA: { id: string; email: string }, teacherB: { id: string; email: string }, admin: { id: string; email: string };
let courseA: { id: string }, courseB: { id: string };

beforeAll(async () => {
  [learner, teacherA, teacherB, admin] = await Promise.all([userWith('learner'), userWith('teacher'), userWith('teacher'), userWith('admin')]);
  [courseA, courseB] = await Promise.all([courseOwnedBy(teacherA.id), courseOwnedBy(teacherB.id)]);
});

describe('signed out', () => {
  it('gets 401 from portal routes and is sent to sign in from portal pages', async () => {
    await signIn(null);
    expect((await get()).status).toBe(401);
    expect((await teachCourses()).status).toBe(401);
    expect((await put(learner.id, 'teacher')).status).toBe(401);
    expect(await adminPage()).toBe('redirect /login');
    expect(await teachPage()).toBe('redirect /login');
  });
});

describe('a learner', () => {
  it('gets 403 from every portal route and a plain 404 from portal pages', async () => {
    await signIn(learner.id);
    expect((await get()).status).toBe(403);
    expect((await teachCourses()).status).toBe(403);
    const res = await put(learner.id, 'teacher');
    expect(res.status).toBe(403);
    expect((await db.query.users.findFirst({ where: eq(schema.users.id, learner.id) }))!.role).toBe('learner');
    expect(await adminPage()).toBe('not found');
    expect(await teachPage()).toBe('not found');
  });
});

describe('a teacher', () => {
  it('sees only their own courses, and nothing of the admin portal', async () => {
    await signIn(teacherA.id);
    const res = await teachCourses();
    expect(res.status).toBe(200);
    expect(await ids(res)).toEqual([courseA.id]);
    expect(await teachPage()).toBe('rendered');

    expect((await get()).status).toBe(403);
    expect((await put(learner.id, 'teacher')).status).toBe(403);
    expect(await adminPage()).toBe('not found');
  });
});

describe('an admin', () => {
  it('sees every user and every course', async () => {
    await signIn(admin.id);
    // The list pages at 50, and the shared test database has more users than that: search for each.
    for (const u of [learner, teacherA, teacherB, admin]) expect(await ids(await get(`http://app.test/api/admin/users?q=${encodeURIComponent(u.email)}`))).toEqual([u.id]);
    const courses = await ids(await teachCourses());
    expect(courses).toEqual(expect.arrayContaining([courseA.id, courseB.id]));
    expect(await adminPage()).toBe('rendered');
    expect(await teachPage()).toBe('rendered');
  });

  it('promotes a learner to teacher, effective on their next request, and records it', async () => {
    const someone = await userWith('learner');
    await signIn(admin.id);
    const res = await put(someone.id, 'teacher');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: someone.id, role: 'teacher', changed: true });

    await signIn(someone.id); // the same kind of cookie as before the promotion: the role comes from the database
    expect((await teachCourses()).status).toBe(200);

    await signIn(admin.id);
    expect((await put(someone.id, 'learner')).status).toBe(200);
    await signIn(someone.id);
    expect((await teachCourses()).status).toBe(403);

    const log = await db.select().from(schema.roleChanges).where(eq(schema.roleChanges.userId, someone.id)).orderBy(schema.roleChanges.createdAt);
    expect(log.map((r) => [r.fromRole, r.toRole, r.changedBy, r.via])).toEqual([
      ['learner', 'teacher', admin.id, 'portal'],
      ['teacher', 'learner', admin.id, 'portal'],
    ]);
  });

  it('cannot make admins, change an admin, or change their own role from the portal', async () => {
    const otherAdmin = await userWith('admin');
    await signIn(admin.id);
    expect((await put(learner.id, 'admin')).status).toBe(400); // not a role the portal accepts
    expect((await put(otherAdmin.id, 'learner')).status).toBe(403);
    expect((await put(admin.id, 'learner')).status).toBe(403);
    expect((await put(randomUUID(), 'teacher')).status).toBe(404);
    expect((await put('not-a-uuid', 'teacher')).status).toBe(400);
    await expect(setRole(learner.id, 'admin', { via: 'portal', actor: { id: admin.id, email: '', name: '', role: 'admin', birthYear: null, birthMonth: null, consent: 'ok', emailVerified: true } })).rejects.toThrow(/command line/);
    const roles = await db.select({ id: schema.users.id, role: schema.users.role }).from(schema.users);
    expect(roles.find((r) => r.id === otherAdmin.id)!.role).toBe('admin');
    expect(roles.find((r) => r.id === learner.id)!.role).toBe('learner');
  });

  it('lets a former admin in no longer once the command line demotes them', async () => {
    const temp = await userWith('admin');
    await signIn(temp.id);
    expect((await get()).status).toBe(200);
    await setRole(temp.id, 'learner', { via: 'cli' });
    expect((await get()).status).toBe(403);
  });
});

describe('the command line', () => {
  it('makes the first admin and records it without an actor', async () => {
    const first = await userWith('learner');
    expect(await setRole(first.id, 'admin', { via: 'cli' })).toEqual({ id: first.id, role: 'admin', changed: true });
    expect(await setRole(first.id, 'admin', { via: 'cli' })).toMatchObject({ changed: false });
    const log = await db
      .select()
      .from(schema.roleChanges)
      .where(and(eq(schema.roleChanges.userId, first.id), eq(schema.roleChanges.via, 'cli')));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ fromRole: 'learner', toRole: 'admin', changedBy: null });
  });
});

describe('user search', () => {
  it('treats % and _ as plain characters', async () => {
    expect(await listUsers('%')).toEqual([]);
    expect((await listUsers('it-')).length).toBeGreaterThan(0);
  });
});
