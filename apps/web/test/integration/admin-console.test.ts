// The admin console (Step 56): admin-only routes, a metadata-only run log with
// audited trace openings, usage and cost against budgets, the global budget,
// feature flags that narrow what agents, web search and reminders may do, the
// job queue's re-queueing, and eval reports. Real session cookies (only
// next/headers is faked); no LLM calls (run bodies never reach a provider).

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../../src/server/db';
import { startUserSession, type CurrentUser } from '../../src/server/auth';
import { agentsOn, BudgetExceededError, withAgentRun } from '../../src/server/agents/runtime';
import { webSearchFor } from '../../src/server/agents/websearch';
import { courseBuilds, evalReports, requeueJob, reviewPrecision, usage } from '../../src/server/admin/console';
import { clearFlagCache } from '../../src/server/flags';
import { sendDueReminders } from '../../src/server/reminders/send';
import { GET as flagsGet, PUT as flagsPut } from '../../src/app/api/admin/flags/route';
import { GET as runsGet } from '../../src/app/api/admin/runs/route';
import { GET as traceGet } from '../../src/app/api/admin/runs/[id]/route';
import { POST as requeuePost } from '../../src/app/api/admin/jobs/[id]/route';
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

async function signIn(userId: string) {
  jar.clear();
  await startUserSession(userId);
}
async function withRole(role: 'admin' | 'teacher') {
  const u = await newUser();
  await db.update(schema.users).set({ role }).where(eq(schema.users.id, u.id));
  return { ...u, role };
}
const req = (method: string, payload?: unknown, url = 'http://app.test/') =>
  new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload), headers: { 'content-type': 'application/json' } });
const read = async <T = { error?: string }>(res: Response) => ({ status: res.status, body: (await res.json()) as T, text: '' });
const setFlag = (key: string, value: string) => flagsPut(req('PUT', { key, value }));
const uniq = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

const ENV = ['ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'ALP_GLOBAL_DAILY_TOKEN_BUDGET', 'TAVILY_API_KEY'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterEach(async () => {
  await db.delete(schema.featureFlags);
  clearFlagCache();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('admin console', () => {
  it('is for admins only', async () => {
    const teacher = await withRole('teacher');
    await signIn(teacher.id);
    expect((await flagsGet()).status).toBe(403);
    expect((await runsGet(req('GET'))).status).toBe(403);
    expect((await setFlag('agents', 'off')).status).toBe(403);
    expect((await requeuePost(req('POST', {}), { params: Promise.resolve({ id: crypto.randomUUID() }) })).status).toBe(403);
    expect((await traceGet(req('GET'), { params: Promise.resolve({ id: crypto.randomUUID() }) })).status).toBe(403);
    expect(await db.select().from(schema.featureFlags)).toEqual([]);
  });

  it('lists runs without their content, and records each trace opened', async () => {
    const admin = await withRole('admin');
    const learner = await newUser();
    const agent = uniq('test-agent');
    const secret = `learner said ${uniq('secret')}`;
    const [run] = await db
      .insert(schema.agentRuns)
      .values({
        userId: learner.id,
        agent,
        trigger: 'test',
        status: 'failed',
        model: 'openai/gpt-oss-120b',
        input: { message: secret },
        output: { reply: secret },
        summary: secret,
        error: 'boom',
        toolCalls: [{ name: 'search_material', input: { q: secret }, ok: false }],
        inputTokens: 100,
        outputTokens: 50,
      })
      .returning();
    await signIn(admin.id);

    const res = await runsGet(req('GET', undefined, `http://app.test/api/admin/runs?agent=${agent}`));
    const raw = await res.text();
    expect(res.status).toBe(200);
    expect(raw).not.toContain(secret);
    const rows = JSON.parse(raw) as Array<{ id: string; tools: unknown; error: string; user: string; status: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: run!.id, tools: [{ name: 'search_material', ok: false }], error: 'boom', user: learner.name, status: 'failed' });

    const filtered = await read<unknown[]>(await runsGet(req('GET', undefined, `http://app.test/api/admin/runs?agent=${agent}&status=succeeded`)));
    expect(filtered.body).toEqual([]);

    const trace = await read<{ input: unknown; toolCalls: unknown[] }>(await traceGet(req('GET'), { params: Promise.resolve({ id: run!.id }) }));
    expect(trace.status).toBe(200);
    expect(trace.body.input).toEqual({ message: secret });
    const audit = await db
      .select()
      .from(schema.adminActions)
      .where(and(eq(schema.adminActions.target, run!.id), eq(schema.adminActions.action, 'view_trace')));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ adminId: admin.id, detail: { agent } });

    expect((await traceGet(req('GET'), { params: Promise.resolve({ id: crypto.randomUUID() }) })).status).toBe(404);
  });

  it('sums tokens and estimated cost by agent, provider and user', async () => {
    const learner = await newUser();
    const agent = uniq('usage-agent');
    const base = { userId: learner.id, agent, trigger: 'test', status: 'succeeded' as const };
    await db.insert(schema.agentRuns).values([
      { ...base, model: 'openai/gpt-oss-120b', inputTokens: 1_000_000, outputTokens: 1_000_000 }, // $0.33 + $0.71
      { ...base, model: 'claude-opus-5-5', inputTokens: 1_000_000, outputTokens: 100_000 }, // $4 + $2
      { ...base, model: 'mystery-model', inputTokens: 500, outputTokens: 500 }, // unpriced
    ]);
    const u = await usage(14);
    const mine = u.agents.find((a) => a.agent === agent)!;
    expect(mine.runs).toBe(3);
    expect(mine.tokens).toBe(3_101_000);
    expect(mine.usd).toBeCloseTo(7.04, 6);
    expect(mine.unpriced).toBe(1000);
    const today = new Date().toISOString().slice(0, 10);
    expect(u.daily.filter((d) => d.day === today).map((d) => d.provider)).toEqual(expect.arrayContaining(['anthropic', 'groq']));
    const top = u.topUsers.find((t) => t.userId === learner.id)!;
    expect(top.tokens).toBe(3_101_000);
    expect(top.share).toBeCloseTo(3_101_000 / u.userBudget, 6);
    expect(u.today.tokens).toBeGreaterThanOrEqual(3_101_000);
  });

  it('flags and the global budget gate agent runs; the gate falls back like a spent budget', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
    delete process.env.GROQ_API_KEY;
    const admin = await withRole('admin');
    await signIn(admin.id);
    const learner = await newUser();
    const body = vi.fn(async () => ({ output: 'ok' }));
    const run = () => withAgentRun({ agent: 'verifier', trigger: uniq('gate'), userId: learner.id, input: {} }, body);

    expect(await run()).toBe('ok');
    expect(await agentsOn()).toBe(true);

    expect((await setFlag('agents', 'off')).status).toBe(200);
    expect(await agentsOn()).toBe(false);
    await expect(run()).rejects.toBeInstanceOf(BudgetExceededError);
    expect(body).toHaveBeenCalledTimes(1);

    await setFlag('agents', 'on');
    await setFlag('provider', 'groq'); // narrowing to a provider without a key turns agents off
    expect(await agentsOn()).toBe(false);
    await expect(run()).rejects.toBeInstanceOf(BudgetExceededError);
    await setFlag('provider', 'anthropic');
    expect(await run()).toBe('ok');
    expect(body).toHaveBeenCalledTimes(2);

    process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET = '1';
    await db.insert(schema.agentRuns).values({ agent: 'verifier', trigger: 'test', status: 'succeeded', inputTokens: 5, outputTokens: 5 });
    await expect(run()).rejects.toBeInstanceOf(BudgetExceededError);
    expect(body).toHaveBeenCalledTimes(2);
    const skipped = await db
      .select()
      .from(schema.agentRuns)
      .where(and(eq(schema.agentRuns.userId, learner.id), eq(schema.agentRuns.status, 'skipped')));
    expect(skipped).toHaveLength(3);
    delete process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET;

    process.env.TAVILY_API_KEY = 'fake-tavily';
    const plans: string[] = [];
    const search = vi.fn(async (ctx: Parameters<Parameters<typeof withAgentRun>[1]>[0]) => {
      plans.push(webSearchFor(ctx).kind);
      return { output: null };
    });
    await withAgentRun({ agent: 'architect', trigger: 'test', input: {} }, search);
    await setFlag('web_search', 'off');
    await withAgentRun({ agent: 'architect', trigger: 'test', input: {} }, search);
    expect(plans).toEqual(['tool', 'none']);
  });

  it('validates and records flag changes, without showing keys', async () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
    const admin = await withRole('admin');
    await signIn(admin.id);
    expect((await setFlag('agents', 'maybe')).status).toBe(400);
    expect((await setFlag('budget', 'off')).status).toBe(400);
    const res = await setFlag('reminders', 'off');
    const raw = await res.text();
    expect(res.status).toBe(200);
    expect(raw).not.toContain('fake-key-for-tests');
    expect(JSON.parse(raw)).toMatchObject({ flags: { reminders: 'off', agents: 'on' }, env: { providers: expect.arrayContaining(['anthropic']) } });
    const [audit] = await db
      .select()
      .from(schema.adminActions)
      .where(and(eq(schema.adminActions.adminId, admin.id), eq(schema.adminActions.action, 'set_flag')));
    expect(audit).toMatchObject({ target: 'reminders', detail: { from: 'on', to: 'off' } });

    expect(await sendDueReminders()).toMatchObject({ switchedOff: true, sent: 0, considered: 0 });
  });

  it('re-queues only failed jobs, and not over a live job for the same slot', async () => {
    const admin = await withRole('admin');
    await signIn(admin.id);
    const key = uniq('admin-test');
    const [failed, other] = await db
      .insert(schema.jobs)
      .values([
        { kind: 'admin_test', payload: {}, dedupeKey: key, status: 'failed', attempts: 3, error: 'it broke' },
        { kind: 'admin_test', payload: {}, dedupeKey: uniq('admin-test'), status: 'done' },
      ])
      .returning();
    const requeue = (id: string) => requeuePost(req('POST', {}), { params: Promise.resolve({ id }) });
    try {
      expect(await read(await requeue(other!.id))).toMatchObject({ status: 409, body: { error: 'Only failed jobs can be re-queued (this one is done)' } });
      expect((await requeue(crypto.randomUUID())).status).toBe(404);

      const [live] = await db.insert(schema.jobs).values({ kind: 'admin_test', payload: {}, dedupeKey: key, status: 'running' }).returning();
      const clash = await read(await requeue(failed!.id));
      expect(clash).toMatchObject({ status: 409, body: { error: 'The same job is already queued or running' } });
      await db.delete(schema.jobs).where(eq(schema.jobs.id, live!.id));

      await requeueJob({ ...admin, consent: 'ok', emailVerified: true } as CurrentUser, failed!.id); // the route also wakes the queue; the service alone leaves it queued
      const row = await db.query.jobs.findFirst({ where: eq(schema.jobs.id, failed!.id) });
      expect(row).toMatchObject({ status: 'queued', attempts: 0, error: null });
      const [audit] = await db
        .select()
        .from(schema.adminActions)
        .where(and(eq(schema.adminActions.target, failed!.id), eq(schema.adminActions.action, 'requeue_job')));
      expect(audit).toMatchObject({ adminId: admin.id, detail: { kind: 'admin_test', attempts: 3, error: 'it broke' } });
    } finally {
      await db.delete(schema.jobs).where(eq(schema.jobs.kind, 'admin_test'));
    }
  });

  it('measures review-queue precision from first decisions on Author and seed questions', async () => {
    const reviewer = await newUser();
    const [concept] = await db.select({ id: schema.concepts.id }).from(schema.concepts).where(eq(schema.concepts.courseId, courseId())).limit(1);
    const item = async (source: 'agent' | 'seed' | 'teacher') =>
      (
        await db
          .insert(schema.items)
          .values({
            conceptId: concept!.id,
            format: 'true_false',
            stem: uniq('Review metric'),
            options: [],
            answer: 'true',
            explanation: 'x',
            source,
            status: 'retired',
          })
          .returning()
      )[0]!;
    const decide = (itemId: string, action: 'create' | 'approve' | 'edit' | 'retire', daysAgo = 0) =>
      db.insert(schema.itemReviews).values({ itemId, userId: reviewer.id, action, after: {}, createdAt: new Date(Date.now() - daysAgo * 86_400_000 - 1000) });
    const before = await reviewPrecision(90);
    const ids: string[] = [];
    try {
      const [approvedThenEdited, edited, retired, untouched, teachers, old] = await Promise.all([
        item('agent'),
        item('seed'),
        item('agent'),
        item('agent'),
        item('teacher'),
        item('agent'),
      ]);
      ids.push(...[approvedThenEdited, edited, retired, untouched, teachers, old].map((i) => i.id));
      await decide(approvedThenEdited.id, 'approve', 1);
      await decide(approvedThenEdited.id, 'edit'); // only the first decision counts
      await decide(edited.id, 'edit');
      await decide(retired.id, 'retire');
      await decide(untouched.id, 'create');
      await decide(teachers.id, 'retire'); // a teacher's own question isn't the queue's doing
      await decide(old.id, 'edit', 120); // outside the window
      const after = await reviewPrecision(90);
      expect({
        decided: after.decided - before.decided,
        edited: after.edited - before.edited,
        retired: after.retired - before.retired,
        approved: after.approved - before.approved,
      }).toEqual({
        decided: 3,
        edited: 1,
        retired: 1,
        approved: 1,
      });
      expect(after.precision).toBeCloseTo((after.edited + after.retired) / after.decided, 9);
    } finally {
      await db.delete(schema.items).where(inArray(schema.items.id, ids));
    }
  });

  it('shows course builds and the latest eval reports', async () => {
    const courses = await courseBuilds();
    const seed = courses.find((c) => c.id === courseId())!;
    expect(seed).toMatchObject({ source: 'seed', status: 'ready' });
    expect(seed.concepts).toBeGreaterThan(0);
    expect(seed.questions).toBeGreaterThan(0);

    const dir = await mkdtemp(path.join(tmpdir(), 'alp-evals-'));
    const metric = (name: string, pass: boolean | null) => ({ name, value: 1, pass });
    await writeFile(
      path.join(dir, 'guards.json'),
      JSON.stringify({ suite: 'guards', finishedAt: '2026-12-13T10:00:00Z', metrics: [metric('a', true), metric('b', true), metric('info', null)] }),
    );
    await writeFile(
      path.join(dir, 'tutor.json'),
      JSON.stringify({ suite: 'tutor', startedAt: '2026-12-12T10:00:00Z', metrics: [metric('leaks', false), metric('tone', true)] }),
    );
    await writeFile(path.join(dir, 'broken.json'), '{ not json');
    await writeFile(path.join(dir, 'notes.md'), '# not a report');
    expect(await evalReports(dir)).toEqual([
      { suite: 'broken', file: 'broken.json', finishedAt: null, gates: 0, passed: 0, failing: ['unreadable report'] },
      { suite: 'guards', file: 'guards.json', finishedAt: '2026-12-13T10:00:00Z', gates: 2, passed: 2, failing: [] },
      { suite: 'tutor', file: 'tutor.json', finishedAt: '2026-12-12T10:00:00Z', gates: 2, passed: 1, failing: ['leaks'] },
    ]);
    expect(await evalReports(path.join(dir, 'missing'))).toEqual([]);
  });
});
