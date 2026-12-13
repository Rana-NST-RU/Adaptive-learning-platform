// Per-user cost limits (Phase J): no one user may use more than their share of
// the server-wide budget, course builds are limited (one at a time, 3 a day,
// none past the budget, checked before the upload is read), tutor messages have
// a burst limit, and the allowance drives the dashboard message. No LLM calls:
// run bodies never reach a provider, and builds are refused before starting.

import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession } from '../../src/server/auth';
import { aiAllowance, BudgetExceededError, tokensUsedToday, userDailyBudget, withAgentRun } from '../../src/server/agents/runtime';
import { POST as buildPost } from '../../src/app/api/courses/build/route';
import { POST as tutorPost } from '../../src/app/api/sessions/[id]/tutor/route';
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

const ENV = ['ANTHROPIC_API_KEY', 'ALP_DAILY_TOKEN_BUDGET', 'ALP_GLOBAL_DAILY_TOKEN_BUDGET', 'ALP_USER_BUDGET_SHARE'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
const spend = (userId: string, tokens: number) =>
  db.insert(schema.agentRuns).values({ userId, agent: 'tutor', trigger: 'test', status: 'succeeded', inputTokens: tokens, outputTokens: 0 });
const run = (userId: string) => withAgentRun({ agent: 'tutor', trigger: 'cost-test', userId, input: {} }, async () => ({ output: 'ok' }));
/** A server-wide budget with room left: what's been used today plus `room`, and a share that gives each user `perUser`. */
async function globalWithRoom(room: number, perUser: number) {
  delete process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET;
  const total = (await tokensUsedToday()) + room;
  process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET = String(total);
  process.env.ALP_USER_BUDGET_SHARE = String((perUser + 0.5) / total);
}

describe('budgets', () => {
  it('cap each user at their share of the server-wide budget', async () => {
    process.env.ALP_DAILY_TOKEN_BUDGET = '400000';
    delete process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET;
    expect(userDailyBudget()).toBe(400_000);
    process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET = '1000000';
    expect(userDailyBudget()).toBe(250_000); // a quarter by default
    process.env.ALP_USER_BUDGET_SHARE = '0.1';
    expect(userDailyBudget()).toBe(100_000);
    process.env.ALP_USER_BUDGET_SHARE = '0.9';
    expect(userDailyBudget()).toBe(400_000); // the per-user setting still applies
  });

  it('stop a heavy user at their share while others carry on', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
    const heavy = await newUser();
    const light = await newUser();
    await globalWithRoom(10_000, 1000);
    expect(userDailyBudget()).toBe(1000);
    await spend(heavy.id, 1500);
    expect(await aiAllowance(heavy.id)).toMatchObject({ used: 1500, budget: 1000, exhausted: 'user' });
    await expect(run(heavy.id)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(await run(light.id)).toBe('ok');
    expect((await aiAllowance(light.id)).exhausted).toBeNull();

    await spend(light.id, 9000); // now the whole server is at its limit
    expect((await aiAllowance(light.id)).exhausted).toBe('global');
    expect((await aiAllowance(heavy.id)).exhausted).toBe('global');
  });
});

describe('course builds', () => {
  const build = (headers: Record<string, string> = {}) =>
    buildPost(
      new Request('http://app.test/api/courses/build', {
        method: 'POST',
        headers: { host: 'app.test', 'content-length': '10', ...headers },
        body: 'x'.repeat(10),
      }),
    );
  const builds = (userId: string) =>
    db
      .select()
      .from(schema.rateEvents)
      .where(and(eq(schema.rateEvents.bucket, 'build_day'), eq(schema.rateEvents.key, userId)));

  it('run one at a time, 3 a day, and not past the budget', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
    const me = await newUser();
    await signIn(me.id);

    const [mine] = await db
      .insert(schema.courses)
      .values({ slug: `cost-${randomUUID()}`, title: 'Fractions', description: 'x', ownerId: me.id, source: 'agent', status: 'building' })
      .returning();
    const busy = await build();
    expect(busy.status).toBe(409);
    expect(((await busy.json()) as { error: string }).error).toContain('“Fractions” is still being built');
    await db.update(schema.courses).set({ status: 'ready' }).where(eq(schema.courses.id, mine!.id));

    expect((await build({ 'content-length': String(60 * 1024 * 1024) })).status).toBe(413);
    expect(await builds(me.id)).toEqual([]); // a refused upload doesn't use up a build

    await db.insert(schema.rateEvents).values([1, 2, 3].map(() => ({ bucket: 'build_day', key: me.id })));
    const fourth = await build();
    expect(fourth.status).toBe(429);
    expect(((await fourth.json()) as { error: string }).error).toBe('You can build 3 courses a day. Try again tomorrow.');

    await db.delete(schema.rateEvents).where(eq(schema.rateEvents.key, me.id));
    await globalWithRoom(1_000_000, 100);
    await spend(me.id, 200);
    const over = await build();
    expect(over.status).toBe(429);
    expect(((await over.json()) as { error: string }).error).toContain('You’ve used today’s AI allowance');
  });
});

describe('tutor messages', () => {
  it('have a burst limit with a friendly message', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
    const me = await newUser();
    await signIn(me.id);
    await db.insert(schema.rateEvents).values(Array.from({ length: 15 }, () => ({ bucket: 'tutor_burst', key: me.id })));
    const res = await tutorPost(
      new Request('http://app.test/', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: 'app.test' },
        body: JSON.stringify({ itemId: randomUUID(), message: 'help?' }),
      }),
      { params: Promise.resolve({ id: randomUUID() }) },
    );
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toContain('You’re asking quickly');
  });
});
