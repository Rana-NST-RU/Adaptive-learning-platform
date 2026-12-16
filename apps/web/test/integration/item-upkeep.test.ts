// Item-bank upkeep and exposure limits (Phase J) against the database: the
// daily route withdraws broken and extreme questions on first answers only,
// retires or flags depending on who vouched for them, keeps a small bank
// whole, records why, and asks the Author for replacements; a question a
// learner has answered three times gives way to another.

import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { authoredDifficultyToLogit, EXPOSURE } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import type { CurrentUser } from '../../src/server/auth';
import { POST as cron } from '../../src/app/api/cron/upkeep/route';
import { answeredCounts } from '../../src/server/learner/repo';
import { enroll, startSession } from '../../src/server/learner/service';
import { approveItem, itemForReview, reviewQueue } from '../../src/server/review/service';
import { formatUpkeep, runItemUpkeep } from '../../src/server/upkeep/service';
import { MIN_LEARNERS } from '../../src/server/upkeep/rules';
import { useFakeClaude } from './agent-harness';
import { jobsIdle, newUser, untilItem } from './helpers';

const fake = useFakeClaude();
const DAY = 86_400_000;
const options = ['a', 'b', 'c', 'd'].map((id) => ({ id, text: `Option ${id}`, misconceptionId: null, feedback: null }));
const call = (secret: string) => cron(new Request('http://app.test/', { method: 'POST', headers: { authorization: `Bearer ${secret}` } }));

let admin: CurrentUser;
let learners: string[];
beforeEach(async () => {
  process.env.CRON_SECRET = 'upkeep-test';
  admin = { ...(await newUser()), role: 'admin' } as unknown as CurrentUser;
  learners = (
    await db
      .insert(schema.users)
      .values(Array.from({ length: MIN_LEARNERS }, (_, i) => ({ email: `up-${crypto.randomUUID()}@test.local`, name: `L${i}`, passwordHash: 'x' })))
      .returning({ id: schema.users.id })
  ).map((u) => u.id);
});

/** A course of its own with one concept and `n` healthy seed questions. */
async function bank(n: number) {
  const [course] = await db
    .insert(schema.courses)
    .values({ title: 'Upkeep', slug: `up-${crypto.randomUUID()}`, description: '', status: 'ready' } as never)
    .returning();
  const [concept] = await db
    .insert(schema.concepts)
    .values({ courseId: course!.id, slug: 'c', name: 'Upkeep concept', summary: 'A concept.', orderIndex: 0 } as never)
    .returning();
  const add = async (o: Partial<typeof schema.items.$inferInsert> = {}) =>
    (
      await db
        .insert(schema.items)
        .values({
          conceptId: concept!.id,
          format: 'mcq',
          stem: `Question ${crypto.randomUUID()}`,
          options,
          answer: 'a',
          explanation: 'Because.',
          timesServed: 40,
          ...o,
        })
        .returning()
    )[0]!;
  for (let i = 0; i < n; i++) await add();
  return { courseId: course!.id, conceptId: concept!.id, add };
}

/** One answer per learner: everyone picks `response`. */
async function answered(item: { id: string; conceptId: string }, response: string, o: { at?: Date; by?: string[] } = {}) {
  await db.insert(schema.attempts).values(
    (o.by ?? learners).map((userId, i) => ({
      userId,
      itemId: item.id,
      conceptId: item.conceptId,
      response,
      correct: response === 'a',
      latencyMs: 5000,
      pKnownBefore: 0.4 + (i % 5) * 0.1,
      createdAt: o.at ?? new Date(),
    })),
  );
}
const row = async (id: string) => (await db.query.items.findFirst({ where: eq(schema.items.id, id) }))!;

describe('daily upkeep', () => {
  it('reports without writing in a dry run, then withdraws, records why and refills', async () => {
    const { courseId, conceptId, add } = await bank(4);
    const byAgent = await add({ source: 'agent', authoredLevel: 4 });
    const bySeed = await add({ authoredLevel: 2 });
    const easy = await add({ difficulty: -3.5, authoredLevel: 3 });
    await answered(byAgent, 'b');
    await answered(bySeed, 'b');
    await answered(easy, 'a');

    const dry = await runItemUpkeep({ apply: false, courseId });
    expect(dry).toMatchObject({ applied: false, checked: 3, kept: 0, refills: 0 });
    expect(dry.withdrawn).toHaveLength(3);
    expect(formatUpkeep(dry)).toContain('Dry run: nothing written');
    expect((await row(byAgent.id)).status).toBe('active');

    let listed = '';
    fake.on('author', (r) => {
      listed += JSON.stringify(r.toolResults);
      return r.turn === 0 ? { toolUse: [{ name: 'list_existing_items', input: {} }] } : { text: 'Nothing to add.' };
    });
    expect((await call('wrong')).status).toBe(401);
    const res = await call('upkeep-test');
    expect(res.status).toBe(200);
    const report = (await res.json()) as Awaited<ReturnType<typeof runItemUpkeep>>;
    const mine = report.withdrawn.filter((w) => w.conceptId === conceptId);
    expect(mine.map((w) => [w.itemId, w.fault, w.action]).sort()).toEqual(
      [
        [byAgent.id, 'wrong_key', 'retire'],
        [bySeed.id, 'wrong_key', 'flag'],
        [easy.id, 'too_easy', 'flag'],
      ].sort(),
    );
    expect((await row(byAgent.id)).status).toBe('retired');
    expect((await row(bySeed.id)).status).toBe('flagged');
    const audit = await db.select().from(schema.itemReviews).where(eq(schema.itemReviews.itemId, bySeed.id));
    expect(audit).toEqual([expect.objectContaining({ userId: null, action: 'flag', before: expect.objectContaining({ status: 'active' }) })]);

    // The reviewer sees why, in the queue and in the history.
    const queued = (await reviewQueue(admin)).find((q) => q.id === bySeed.id)!;
    expect(queued.reasons[0]).toMatch(/^Taken out of use: the key may be wrong/);
    expect((await itemForReview(admin, bySeed.id)).history[0]).toMatchObject({ action: 'flag', by: null, why: expect.stringContaining('key may be wrong') });

    await jobsIdle();
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.dedupeKey, `author:${conceptId}`));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: 'done', payload: { count: 3, idealDifficulty: authoredDifficultyToLogit(3) } });
    expect(listed).toContain(byAgent.stem); // told not to write the withdrawn question again

    // Nothing left to do, and a person's approval stands until new answers come in.
    expect((await runItemUpkeep({ apply: true, courseId })).withdrawn).toEqual([]);
    await approveItem(admin, bySeed.id);
    await approveItem(admin, easy.id);
    expect((await runItemUpkeep({ apply: true, courseId })).withdrawn).toEqual([]);
    await answered(bySeed, 'b', { at: new Date(Date.now() + DAY) });
    await answered(easy, 'a', { at: new Date(Date.now() + DAY) });
    expect((await runItemUpkeep({ apply: false, courseId })).withdrawn.map((w) => w.itemId)).toEqual([bySeed.id]);
  });

  it('keeps a too-easy question when the concept has few, but never a broken one', async () => {
    const { courseId, add } = await bank(2);
    const easy = await add({ difficulty: -3.5 });
    const broken = await add();
    await answered(easy, 'a');
    await answered(broken, 'b');
    const r = await runItemUpkeep({ apply: false, courseId });
    expect(r).toMatchObject({ kept: 1 });
    expect(r.withdrawn.map((w) => w.itemId)).toEqual([broken.id]);
  });

  it('counts each learner once, by their first answer', async () => {
    const { courseId, add } = await bank(4);
    const few = await add();
    await answered(few, 'b', { by: learners.slice(0, 10) });
    for (let k = 1; k <= 4; k++) await answered(few, 'b', { by: learners.slice(0, 10), at: new Date(Date.now() + k * 1000) });
    const learned = await add(); // everyone right at first; wrong later
    await answered(learned, 'a');
    for (let k = 1; k <= 2; k++) await answered(learned, 'b', { at: new Date(Date.now() + k * 1000) });
    expect(await runItemUpkeep({ apply: false, courseId })).toMatchObject({ checked: 1, withdrawn: [] });
  });
});

it('counts a learner’s answers per question for the exposure limit', async () => {
  const { conceptId, add } = await bank(1);
  const it1 = await add();
  const me = learners[0]!;
  for (let k = 0; k < EXPOSURE.maxPerLearner; k++) await answered(it1, 'a', { by: [me] });
  await answered(it1, 'a', { by: [learners[1]!] });
  expect(await answeredCounts(me, conceptId)).toEqual(new Map([[it1.id, EXPOSURE.maxPerLearner]]));
});

it('stops serving a learner a question they have answered three times, however little others have seen it', async () => {
  const { courseId, add } = await bank(5);
  const worn = await add({ timesServed: 0 }); // the least shown of six equals: first choice without the limit
  const { id: userId } = await newUser();
  const serve = async () => {
    const step = await startSession(userId, courseId);
    return (await untilItem(userId, step)).item.id;
  };
  await enroll(userId, courseId);
  expect(await serve()).toBe(worn.id);
  const ago = (days: number) => new Date(Date.now() - days * DAY);
  for (let k = 0; k < EXPOSURE.maxPerLearner; k++) await answered(worn, 'b', { by: [userId], at: ago(30 - k) });
  // Forty newer answers elsewhere, so it is no longer a "recent" question.
  const other = await (await bank(0)).add();
  for (let k = 0; k < 40; k++) await answered(other, 'a', { by: [userId], at: ago(5) });
  expect(await serve()).not.toBe(worn.id);
});
