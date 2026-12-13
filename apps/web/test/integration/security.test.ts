// Phase J security review, through the routes: courses read by id only when
// visible, wrong class codes limited, uploads capped before reading, a
// cross-site request refused, and user-supplied URLs kept off the private
// network. Real session cookies (only next/headers is faked).

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { newJoinCode } from '../../src/server/cohorts/codes';
import { parseUrl } from '../../src/server/rag/parse';
import { GET as courseGet } from '../../src/app/api/courses/[id]/route';
import { GET as overviewGet } from '../../src/app/api/learner/overview/route';
import { POST as joinPost } from '../../src/app/api/cohorts/join/route';
import { POST as buildPost } from '../../src/app/api/courses/build/route';
import { PUT as profilePut } from '../../src/app/api/profile/route';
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
const savedKey = process.env.ANTHROPIC_API_KEY;
afterEach(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (url: string, method: string, payload: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://app.test${url}`, {
    method,
    body: JSON.stringify(payload),
    headers: { 'content-type': 'application/json', host: 'app.test', ...headers },
  });

/** Someone else's ready course with one concept: a teacher's draft, or a learner's own agent-built course. */
async function othersCourse(source: 'teacher' | 'agent') {
  const owner = await newUser();
  const [c] = await db
    .insert(schema.courses)
    .values({ slug: `sec-${randomUUID()}`, title: 'Private course', description: 'x', ownerId: owner.id, source, status: 'ready' })
    .returning();
  await db.insert(schema.concepts).values({ courseId: c!.id, slug: 'secret', name: 'Secret concept', summary: 'x' });
  return { owner, course: c! };
}

describe('courses by id', () => {
  it('are readable only when the learner may see them', async () => {
    const me = await newUser();
    await signIn(me.id);
    for (const source of ['teacher', 'agent'] as const) {
      const { course } = await othersCourse(source);
      expect((await courseGet(new Request('http://app.test/'), params(course.id))).status).toBe(404);
      expect((await overviewGet(new Request(`http://app.test/?courseId=${course.id}`))).status).toBe(404);
    }
    expect((await courseGet(new Request('http://app.test/'), params(courseId()))).status).toBe(200);
    expect((await overviewGet(new Request(`http://app.test/?courseId=${courseId()}`))).status).toBe(200);

    const [mine] = await db
      .insert(schema.courses)
      .values({ slug: `sec-${randomUUID()}`, title: 'Mine', description: 'x', ownerId: me.id, source: 'agent', status: 'building' })
      .returning();
    expect((await courseGet(new Request('http://app.test/'), params(mine!.id))).status).toBe(200); // the owner watches it build
  });
});

describe('class codes', () => {
  it('stop being tried after 10 wrong ones in an hour', async () => {
    const teacher = await newUser();
    const code = newJoinCode();
    await db.insert(schema.cohorts).values({ teacherId: teacher.id, courseId: courseId(), name: 'Real class', joinCode: code });
    const me = await newUser();
    await signIn(me.id);
    const join = (c: string) => joinPost(json('/api/cohorts/join', 'POST', { code: c, agreed: true }));
    for (let i = 0; i < 10; i++) expect((await join('ZZZZ-ZZZZ')).status).toBe(404);
    expect((await join(code)).status).toBe(429);
    await db.delete(schema.rateEvents).where(eq(schema.rateEvents.key, me.id));
    expect((await join(code)).status).toBe(200);
  });
});

describe('uploads', () => {
  it('are refused before reading when too large or of unknown size', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests'; // past the agents-off check
    const me = await newUser();
    await signIn(me.id);
    const form = (headers: Record<string, string>) =>
      new Request('http://app.test/api/courses/build', { method: 'POST', headers: { host: 'app.test', ...headers }, body: 'x' });
    expect((await buildPost(form({ 'content-length': String(50 * 1024 * 1024) }))).status).toBe(413);
    const unknown = new Request('http://app.test/api/courses/build', {
      method: 'POST',
      headers: { host: 'app.test' },
      body: new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('x')), c.close()) }),
      duplex: 'half',
    } as RequestInit);
    expect((await buildPost(unknown)).status).toBe(411);
  });
});

describe('cross-site requests', () => {
  it('are refused before anything changes', async () => {
    const me = await newUser();
    await signIn(me.id);
    const evil = await profilePut(json('/api/profile', 'PUT', { goal: 'pwned' }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }));
    expect(evil.status).toBe(403);
    expect((await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, me.id) }))?.goal ?? null).not.toBe('pwned');
    const ok = await profilePut(json('/api/profile', 'PUT', { goal: 'learn graphs' }, { origin: 'http://app.test', 'sec-fetch-site': 'same-origin' }));
    expect(ok.status).toBe(200);
  });
});

describe('course-builder links', () => {
  it.each(['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://localhost/', 'file:///etc/passwd'])(
    'refuse %s',
    async (url) => {
      await expect(parseUrl(url)).rejects.toThrow(/not allowed|Only http/);
    },
  );
});
