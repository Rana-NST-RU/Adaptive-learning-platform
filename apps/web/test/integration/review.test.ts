// Question review and teacher-written questions (Step 53) through the routes:
// the queue's scope and reasons, approve (with a difficulty drift), edit (the
// Author's checks, option ids kept), retire, write a question, the dead
// distractor statistic counted from the last review, and the audit trail.
// Real session cookies (only next/headers is faked).

import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { GET as queueRoute } from '../../src/app/api/teach/review/route';
import { POST as createRoute } from '../../src/app/api/teach/items/route';
import { GET as itemRoute, POST as actRoute, PUT as editRoute } from '../../src/app/api/teach/items/[id]/route';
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

const MIX = [
  { id: 'off-by-one', description: 'Counts one too many' },
  { id: 'adds-instead', description: 'Adds where it should multiply' },
];
const options = [
  { id: 'a', text: 'Twelve outcomes', misconceptionId: null, feedback: 'Yes: 6 × 2.' },
  { id: 'b', text: 'Eight outcomes', misconceptionId: 'adds-instead', feedback: 'That adds 6 and 2.' },
  { id: 'c', text: 'Thirteen outcomes', misconceptionId: 'off-by-one', feedback: 'One too many.' },
  { id: 'd', text: 'Six outcomes', misconceptionId: null, feedback: 'That ignores the coin.' },
];

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function person(role: 'learner' | 'teacher' | 'admin') {
  const u = await newUser();
  await db.update(schema.users).set({ role }).where(eq(schema.users.id, u.id));
  return u;
}
/** A teacher with their own one-concept course and an Author-written question in it. */
async function teacherWithCourse() {
  const t = await person('teacher');
  const [course] = await db
    .insert(schema.courses)
    .values({ slug: `it-${randomUUID()}`, title: `Counting ${randomUUID().slice(0, 6)}`, description: 'x', ownerId: t.id, source: 'agent' })
    .returning();
  const [concept] = await db
    .insert(schema.concepts)
    .values({ courseId: course!.id, slug: 'products', name: 'Product rule', summary: 'Multiply the choices.', misconceptions: MIX })
    .returning();
  const [item] = await db
    .insert(schema.items)
    .values({
      conceptId: concept!.id,
      format: 'mcq',
      stem: 'A die is rolled and a coin is tossed. How many outcomes are there?',
      options,
      answer: 'a',
      explanation: 'Each of the 6 die faces pairs with each of the 2 coin faces: 6 × 2 = 12.',
      hints: ['How many faces has each?', 'Pair every die face with every coin face.'],
      source: 'agent',
      verifierNotes: 'ACCEPTED: blind solve matched key; audit passed',
    })
    .returning();
  return { teacher: t, course: course!, concept: concept!, item: item! };
}
const req = (method: string, payload?: unknown) =>
  new Request('http://app.test/', {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const read = async <T>(res: Response) => ({ status: res.status, body: (await res.json()) as T });
const queue = async () => (await read<Array<{ id: string; reasons: string[] }>>(await queueRoute())).body;
const itemRow = async (id: string) => (await db.query.items.findFirst({ where: eq(schema.items.id, id) }))!;
const audit = (id: string) => db.select().from(schema.itemReviews).where(eq(schema.itemReviews.itemId, id)).orderBy(asc(schema.itemReviews.createdAt));
const choiceEdit = (over: Partial<{ options: typeof options; explanation: string }> = {}) => ({
  kind: 'choice',
  stem: 'A die is rolled and a coin is tossed. How many outcomes are there?',
  code: null,
  options: (over.options ?? options).map((o) => ({ text: o.text, correct: o.id === 'a', misconceptionId: o.misconceptionId, feedback: o.feedback })),
  explanation: over.explanation ?? 'Each of the 6 die faces pairs with each of the 2 coin faces: 6 × 2 = 12 outcomes.',
  hints: ['How many faces has each?', 'Pair every die face with every coin face.'],
});

describe('the review queue', () => {
  it('shows a teacher the Author’s unreviewed questions in their own courses only', async () => {
    const a = await teacherWithCourse();
    const b = await teacherWithCourse();
    await signIn(a.teacher.id);
    const mine = await queue();
    expect(mine.find((q) => q.id === a.item.id)?.reasons).toEqual(['Written by the Author, not yet reviewed']);
    expect(mine.some((q) => q.id === b.item.id)).toBe(false);
    expect((await itemRoute(req('GET'), params(b.item.id))).status).toBe(404);
    expect((await actRoute(req('POST', { action: 'retire' }), params(b.item.id))).status).toBe(404);

    const admin = await person('admin');
    await signIn(admin.id);
    expect((await queue()).map((q) => q.id)).toEqual(expect.arrayContaining([a.item.id, b.item.id]));

    const learner = await person('learner');
    await signIn(learner.id);
    expect((await queueRoute()).status).toBe(403);
  });

  it('approving takes a question off the queue and is audited', async () => {
    const { teacher, item } = await teacherWithCourse();
    await signIn(teacher.id);
    expect((await read(await actRoute(req('POST', { action: 'approve' }), params(item.id)))).body).toEqual({ status: 'active' });
    expect((await queue()).some((q) => q.id === item.id)).toBe(false);
    expect(await itemRow(item.id)).toMatchObject({ reviewedBy: teacher.id });
    expect((await audit(item.id)).map((r) => [r.action, r.userId])).toEqual([['approve', teacher.id]]);
  });

  it('accepting a difficulty drift moves the written level to how the question plays', async () => {
    const { teacher, item } = await teacherWithCourse();
    await db.update(schema.items).set({ difficulty: -1.8, timesServed: 40, reviewedAt: new Date() }).where(eq(schema.items.id, item.id));
    await signIn(teacher.id);
    expect((await queue()).find((q) => q.id === item.id)?.reasons).toEqual(['Written as level 3, plays like level 1']);
    await actRoute(req('POST', { action: 'approve' }), params(item.id));
    expect((await itemRow(item.id)).authoredLevel).toBe(1);
    expect((await queue()).some((q) => q.id === item.id)).toBe(false);
  });

  it('flags a wrong option nobody picks, counting only answers since the last review', async () => {
    const { teacher, item, concept } = await teacherWithCourse();
    await db
      .update(schema.items)
      .set({ reviewedAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.items.id, item.id));
    const learner = await newUser();
    const picks = [...Array(20).fill('a'), ...Array(6).fill('b'), ...Array(4).fill('c')] as string[];
    await db
      .insert(schema.attempts)
      .values(picks.map((response) => ({ userId: learner.id, itemId: item.id, conceptId: concept.id, response, correct: response === 'a', latencyMs: 9_000 })));
    await signIn(teacher.id);
    expect((await queue()).find((q) => q.id === item.id)?.reasons).toEqual(['Nobody picks “Six outcomes”']);
    await actRoute(req('POST', { action: 'approve' }), params(item.id));
    expect((await queue()).some((q) => q.id === item.id)).toBe(false); // the count starts again from the review
  });

  it('retiring stops learners getting it', async () => {
    const { teacher, item } = await teacherWithCourse();
    await signIn(teacher.id);
    await actRoute(req('POST', { action: 'retire' }), params(item.id));
    expect((await itemRow(item.id)).status).toBe('retired');
    expect((await actRoute(req('POST', { action: 'approve' }), params(item.id))).status).toBe(409);
  });
});

describe('editing', () => {
  it('saves a corrected question as reviewed, keeping option ids, and records before and after', async () => {
    const { teacher, item } = await teacherWithCourse();
    await signIn(teacher.id);
    const fixed = options.map((o) => (o.id === 'd' ? { ...o, misconceptionId: 'adds-instead', feedback: 'That ignores the coin entirely.' } : o));
    const res = await editRoute(req('PUT', choiceEdit({ options: fixed })), params(item.id));
    expect(res.status).toBe(200);
    const after = await itemRow(item.id);
    expect(after.options.map((o) => o.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(after.options[3]).toMatchObject({ misconceptionId: 'adds-instead', feedback: 'That ignores the coin entirely.' });
    expect(after).toMatchObject({ answer: 'a', status: 'active', reviewedBy: teacher.id });
    const [row] = await audit(item.id);
    expect(row).toMatchObject({ action: 'edit', userId: teacher.id });
    expect((row!.before as { options: Array<{ feedback: string }> }).options[3]!.feedback).toBe('That ignores the coin.');
  });

  it('refuses an edit that fails the Author’s checks, and changes nothing', async () => {
    const { teacher, item } = await teacherWithCourse();
    await signIn(teacher.id);
    const untagged = options.map((o) => ({ ...o, misconceptionId: null }));
    const bad = await read<{ error: string }>(await editRoute(req('PUT', choiceEdit({ options: untagged })), params(item.id)));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/At least two distractors must be tagged/);
    const three = await editRoute(req('PUT', choiceEdit({ options: options.slice(0, 3) })), params(item.id));
    expect(three.status).toBe(400);
    expect(await itemRow(item.id)).toMatchObject({ options, reviewedAt: null });
    expect(await audit(item.id)).toEqual([]);
  });
});

describe('writing a question', () => {
  const draft = {
    kind: 'choice',
    stem: 'Two dice are rolled. How many ordered outcomes are there in total?',
    code: null,
    options: [
      { text: 'Thirty-six', correct: true, misconceptionId: null, feedback: '6 × 6 ordered pairs.' },
      { text: 'Twelve', correct: false, misconceptionId: 'adds-instead', feedback: 'That adds the faces.' },
      { text: 'Thirty-seven', correct: false, misconceptionId: 'off-by-one', feedback: 'One too many.' },
      { text: 'Twenty-one', correct: false, misconceptionId: null, feedback: 'That counts unordered pairs.' },
    ],
    explanation: 'Each of the 6 faces of the first die pairs with each of the 6 faces of the second: 36.',
    hints: ['Think of a 6 by 6 grid.', 'Count the cells in the grid.'],
  };

  it('adds a checked, shuffled teacher question that goes live at once', async () => {
    const { teacher, concept } = await teacherWithCourse();
    await signIn(teacher.id);
    const res = await read<{ id: string }>(
      await createRoute(
        new Request('http://app.test/', {
          method: 'POST',
          body: JSON.stringify({ conceptId: concept.id, question: draft, level: 2, bloom: 'apply' }),
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const row = await itemRow(res.body.id);
    expect(row).toMatchObject({ source: 'teacher', status: 'active', format: 'mcq', authoredLevel: 2, createdBy: teacher.id });
    expect(row.options.find((o) => o.id === row.answer)!.text).toBe('Thirty-six');
    expect((await audit(row.id)).map((r) => r.action)).toEqual(['create']);
    expect((await queue()).some((q) => q.id === row.id)).toBe(false);

    const short = {
      kind: 'short',
      stem: 'How many outcomes when three coins are tossed?',
      code: null,
      answer: '8',
      acceptable: ['eight'],
      explanation: 'Each coin doubles the outcomes: 2 × 2 × 2 = 8.',
      hints: ['Start with one coin.', 'Each new coin doubles the count.'],
    };
    const s = await read<{ id: string }>(
      await createRoute(
        new Request('http://app.test/', {
          method: 'POST',
          body: JSON.stringify({ conceptId: concept.id, question: short, level: 1, bloom: 'apply' }),
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    expect(await itemRow(s.body.id)).toMatchObject({ format: 'short_answer', answer: '8', acceptable: ['eight'] });
  });

  it('refuses a near-duplicate, and concepts outside the teacher’s courses', async () => {
    const { teacher, concept } = await teacherWithCourse();
    await signIn(teacher.id);
    const post = (conceptId: string, question: unknown) =>
      createRoute(
        new Request('http://app.test/', {
          method: 'POST',
          body: JSON.stringify({ conceptId, question, level: 2, bloom: 'apply' }),
          headers: { 'content-type': 'application/json' },
        }),
      );
    const dup = await read<{ error: string }>(await post(concept.id, { ...draft, stem: 'A die is rolled and a coin is tossed. How many outcomes are there?' }));
    expect(dup.status).toBe(400);
    expect(dup.body.error).toMatch(/Too similar/);
    const seedConcept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.courseId, courseId()) }))!;
    expect((await post(seedConcept.id, draft)).status).toBe(404);
  });
});
