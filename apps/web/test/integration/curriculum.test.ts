// Course and curriculum editing (Step 54) through the routes: scope, publish
// before classes, reorder with prerequisites, prerequisites without loops,
// split, linking material, the Author re-run guard, the audit trail, and
// (your choice) a learner who leaves a class loses the teacher's course but
// keeps their progress. Real session cookies (only next/headers is faked).

import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { startSession } from '../../src/server/learner/service';
import { GET as viewRoute, POST as courseRoute } from '../../src/app/api/teach/courses/[id]/route';
import { POST as conceptRoute } from '../../src/app/api/teach/concepts/[id]/route';
import { POST as openCohort } from '../../src/app/api/teach/cohorts/route';
import { POST as joinCohort } from '../../src/app/api/cohorts/join/route';
import { DELETE as leaveCohort } from '../../src/app/api/cohorts/[id]/route';
import { GET as courses } from '../../src/app/api/courses/route';
import { courseId as seedCourseId, newUser } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

const MIX = [
  { id: 'm1', description: 'First mix-up' },
  { id: 'm2', description: 'Second mix-up' },
];

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function person(role: 'learner' | 'teacher' | 'admin') {
  const u = await newUser();
  await db.update(schema.users).set({ role, birthYear: 1990, birthMonth: 1 }).where(eq(schema.users.id, u.id));
  return u;
}

/** A teacher's course: A → B → C, a question on each, and three pieces of material (two on A). */
async function teacherCourse() {
  const teacher = await person('teacher');
  const [course] = await db
    .insert(schema.courses)
    .values({ slug: `it-${randomUUID()}`, title: `Course ${randomUUID().slice(0, 6)}`, description: 'x', ownerId: teacher.id, source: 'agent' })
    .returning();
  const concepts = await db
    .insert(schema.concepts)
    .values(
      ['A', 'B', 'C'].map((n, i) => ({
        courseId: course!.id,
        slug: n.toLowerCase(),
        name: `Concept ${n}`,
        summary: `About ${n}.`,
        misconceptions: MIX,
        orderIndex: i,
      })),
    )
    .returning();
  const [a, b, c] = concepts.sort((x, y) => x.orderIndex - y.orderIndex) as [(typeof concepts)[0], (typeof concepts)[0], (typeof concepts)[0]];
  await db.insert(schema.conceptEdges).values([
    { courseId: course!.id, fromConcept: a.id, toConcept: b.id },
    { courseId: course!.id, fromConcept: b.id, toConcept: c.id },
  ]);
  const items = await db
    .insert(schema.items)
    .values(
      [a, b, c].map((x) => ({
        conceptId: x.id,
        format: 'mcq' as const,
        stem: `Which statement about ${x.name} is true?`,
        options: [
          { id: 'a', text: 'Right', misconceptionId: null, feedback: 'Yes.' },
          { id: 'b', text: 'Wrong one', misconceptionId: 'm1', feedback: 'No.' },
          { id: 'c', text: 'Wrong two', misconceptionId: 'm2', feedback: 'No.' },
          { id: 'd', text: 'Wrong three', misconceptionId: null, feedback: 'No.' },
        ],
        answer: 'a',
        explanation: 'Because that is what the concept says.',
        hints: ['Think.', 'Think harder.'],
      })),
    )
    .returning();
  const [doc] = await db.insert(schema.documents).values({ courseId: course!.id, ownerId: teacher.id, title: 'Notes', kind: 'upload' }).returning();
  const chunks = await db
    .insert(schema.chunks)
    .values([
      { documentId: doc!.id, courseId: course!.id, conceptId: a.id, ordinal: 0, content: 'Notes about A, part one.' },
      { documentId: doc!.id, courseId: course!.id, conceptId: a.id, ordinal: 1, content: 'Notes about A, part two.' },
      { documentId: doc!.id, courseId: course!.id, conceptId: null, ordinal: 2, content: 'Loose notes.' },
    ])
    .returning();
  return { teacher, course: course!, a, b, c, items, chunks };
}

const json = (method: string, payload?: unknown) =>
  new Request('http://app.test/', {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const read = async <T = { error?: string }>(res: Response) => ({ status: res.status, body: (await res.json()) as T });
const course = (id: string, payload: unknown) => courseRoute(json('POST', payload), params(id));
const concept = (id: string, payload: unknown) => conceptRoute(json('POST', payload), params(id));
const order = async (courseId: string) =>
  (
    await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId)).orderBy(asc(schema.concepts.orderIndex))
  ).map((r) => r.id);
const edits = async (courseId: string) => (await db.select().from(schema.courseEdits).where(eq(schema.courseEdits.courseId, courseId))).map((e) => e.action);

describe('scope and publishing', () => {
  it('lets only the owner or an admin edit, and keeps a draft out of classes until published', async () => {
    const f = await teacherCourse();
    const other = await person('teacher');
    await signIn(other.id);
    expect((await viewRoute(json('GET'), params(f.course.id))).status).toBe(404);
    expect((await concept(f.a.id, { action: 'rename', name: 'X', summary: 'Y' })).status).toBe(404);
    const learner = await person('learner');
    await signIn(learner.id);
    expect((await viewRoute(json('GET'), params(f.course.id))).status).toBe(403);
    const admin = await person('admin');
    await signIn(admin.id);
    expect((await viewRoute(json('GET'), params(f.course.id))).status).toBe(200);

    await signIn(f.teacher.id);
    const openClass = () => openCohort(json('POST', { name: 'Set 1', courseId: f.course.id }));
    expect((await openClass()).status).toBe(404); // a draft
    expect((await course(f.course.id, { action: 'publish' })).status).toBe(200);
    expect((await openClass()).status).toBe(200);
    await signIn(admin.id);
    expect((await course(seedCourseId(), { action: 'publish' })).status).toBe(409);
    expect(await edits(f.course.id)).toEqual(['publish']);
  });
});

describe('the concept map', () => {
  it('reorders only when every prerequisite still comes first', async () => {
    const f = await teacherCourse();
    await signIn(f.teacher.id);
    const bad = await read(await course(f.course.id, { action: 'reorder', order: [f.b.id, f.a.id, f.c.id] }));
    expect(bad).toEqual({ status: 400, body: { error: '“Concept A” must come before “Concept B”, which needs it' } });
    expect((await course(f.course.id, { action: 'reorder', order: [f.a.id, f.b.id] })).status).toBe(400);
    await course(f.course.id, { action: 'remove_prerequisite', from: f.b.id, to: f.c.id });
    expect((await course(f.course.id, { action: 'reorder', order: [f.a.id, f.c.id, f.b.id] })).status).toBe(200);
    expect(await order(f.course.id)).toEqual([f.a.id, f.c.id, f.b.id]);
    expect(await edits(f.course.id)).toEqual(['remove_edge', 'reorder']);
  });

  it('refuses a prerequisite loop, and moves a new prerequisite ahead of what needs it', async () => {
    const f = await teacherCourse();
    await signIn(f.teacher.id);
    const loop = await read(await course(f.course.id, { action: 'add_prerequisite', from: f.c.id, to: f.a.id }));
    expect(loop).toEqual({ status: 400, body: { error: 'That would make a loop of prerequisites' } });
    expect((await course(f.course.id, { action: 'add_prerequisite', from: f.a.id, to: f.a.id })).status).toBe(400);

    await course(f.course.id, { action: 'remove_prerequisite', from: f.b.id, to: f.c.id });
    await course(f.course.id, { action: 'remove_prerequisite', from: f.a.id, to: f.b.id });
    expect((await course(f.course.id, { action: 'add_prerequisite', from: f.c.id, to: f.b.id })).status).toBe(200);
    const o = await order(f.course.id);
    expect(o.indexOf(f.c.id)).toBeLessThan(o.indexOf(f.b.id));
    expect((await course(f.course.id, { action: 'remove_prerequisite', from: f.a.id, to: f.b.id })).status).toBe(404);
  });

  it('splits a concept: the new one follows it, needs it, and takes the chosen questions and material', async () => {
    const f = await teacherCourse();
    await signIn(f.teacher.id);
    const res = await read<{ id: string }>(
      await concept(f.a.id, {
        action: 'split',
        name: 'Concept A, part two',
        summary: 'The harder half.',
        itemIds: [f.items.find((i) => i.conceptId === f.a.id)!.id],
        chunkIds: [f.chunks[1]!.id],
      }),
    );
    expect(res.status).toBe(200);
    const created = (await db.query.concepts.findFirst({ where: eq(schema.concepts.id, res.body.id) }))!;
    expect(created).toMatchObject({ slug: 'a-2', misconceptions: MIX });
    expect(await order(f.course.id)).toEqual([f.a.id, created.id, f.b.id, f.c.id]);
    const edge = await db.query.conceptEdges.findFirst({
      where: and(eq(schema.conceptEdges.fromConcept, f.a.id), eq(schema.conceptEdges.toConcept, created.id)),
    });
    expect(edge).toBeDefined();
    expect((await db.query.items.findFirst({ where: eq(schema.items.conceptId, created.id) }))?.stem).toContain('Concept A');
    expect((await db.query.chunks.findFirst({ where: eq(schema.chunks.id, f.chunks[1]!.id) }))?.conceptId).toBe(created.id);

    const stray = f.items.find((i) => i.conceptId === f.b.id)!.id;
    expect((await concept(f.a.id, { action: 'split', name: 'X', summary: 'Y', itemIds: [stray], chunkIds: [] })).status).toBe(400);
  });

  it('links and unlinks material, only from this course', async () => {
    const f = await teacherCourse();
    const g = await teacherCourse();
    await signIn(f.teacher.id);
    expect((await read(await concept(f.a.id, { action: 'link_material', chunkIds: [f.chunks[0]!.id, f.chunks[2]!.id] }))).body).toEqual({
      linked: 1,
      unlinked: 1,
    });
    expect((await db.query.chunks.findFirst({ where: eq(schema.chunks.id, f.chunks[1]!.id) }))?.conceptId).toBeNull();
    expect((await concept(f.a.id, { action: 'link_material', chunkIds: [g.chunks[0]!.id] })).status).toBe(400);
  });

  it('renames with an audit trail, and asks the Author only when question writing is on', async () => {
    const f = await teacherCourse();
    await signIn(f.teacher.id);
    expect((await concept(f.a.id, { action: 'rename', name: 'Counting', summary: 'Counting outcomes.' })).status).toBe(200);
    const [row] = await db.select().from(schema.courseEdits).where(eq(schema.courseEdits.courseId, f.course.id));
    expect(row).toMatchObject({ action: 'rename', userId: f.teacher.id, detail: { conceptId: f.a.id, from: { name: 'Concept A' }, to: { name: 'Counting' } } });
    expect((await read(await concept(f.a.id, { action: 'rerun_author' }))).status).toBe(503); // no model keys in tests
  });
});

describe('leaving a class on a teacher’s course', () => {
  it('closes the course to the learner but keeps their progress; rejoining restores it', async () => {
    const f = await teacherCourse();
    await signIn(f.teacher.id);
    await course(f.course.id, { action: 'publish' });
    const cohort = await read<{ id: string; joinCode: string }>(await openCohort(json('POST', { name: 'Set 1', courseId: f.course.id })));
    const learner = await person('learner');
    await signIn(learner.id);
    await joinCohort(json('POST', { code: cohort.body.joinCode, agreed: true }));
    await startSession(learner.id, f.course.id);
    const titles = async () => ((await (await courses()).json()) as Array<{ id: string }>).map((c) => c.id);
    expect(await titles()).toContain(f.course.id);

    await leaveCohort(json('DELETE'), params(cohort.body.id));
    await expect(startSession(learner.id, f.course.id)).rejects.toThrow(/Not enrolled/);
    expect(await titles()).not.toContain(f.course.id);
    expect(
      await db.query.enrollments.findFirst({ where: and(eq(schema.enrollments.userId, learner.id), eq(schema.enrollments.courseId, f.course.id)) }),
    ).toBeDefined();
    expect((await db.select().from(schema.conceptStates).where(eq(schema.conceptStates.userId, learner.id))).length).toBeGreaterThan(0);

    await joinCohort(json('POST', { code: cohort.body.joinCode, agreed: true }));
    await expect(startSession(learner.id, f.course.id)).resolves.toBeDefined();
  });
});
