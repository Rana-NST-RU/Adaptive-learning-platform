// Observability (Phase J): learner-step times, error tracking (API routes,
// pages and the browser), resolving errors in the admin console, the hourly
// monitor's alerts and webhook, and pruning. Real session cookies (only
// next/headers is faked); the webhook is a fake fetch; no LLM calls.

import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { db, schema } from '../../src/server/db';
import { HttpError, startUserSession } from '../../src/server/auth';
import { handler } from '../../src/server/http';
import { submitAnswer } from '../../src/server/learner/service';
import { recordError } from '../../src/server/obs/errors';
import { runMonitor } from '../../src/server/obs/monitor';
import { errorGroups, monitoringView } from '../../src/server/admin/monitoring';
import { runRetention } from '../../src/server/privacy/retention';
import { onRequestError } from '../../src/instrumentation';
import { POST as clientErrorPost } from '../../src/app/api/errors/route';
import { PUT as resolvePut } from '../../src/app/api/admin/errors/[fingerprint]/route';
import { GET as monitorGet } from '../../src/app/api/cron/monitor/route';
import { answer, itemRow, newLearner, newUser, waitFor } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

async function withRole(role: 'admin' | 'teacher') {
  const u = await newUser();
  await db.update(schema.users).set({ role }).where(eq(schema.users.id, u.id));
  jar.clear();
  await startUserSession(u.id);
  return u;
}
const json = (method: string, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method, body: JSON.stringify(payload), headers: { 'content-type': 'application/json', ...headers } });
const UUID = () => crypto.randomUUID();

const ENV = ['ALP_ALERT_WEBHOOK', 'ALP_GLOBAL_DAILY_TOKEN_BUDGET', 'ALP_MONTHLY_USD_BUDGET', 'CRON_SECRET', 'NEXT_RUNTIME'] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const clear = async () => {
  await db.delete(schema.appErrors);
  await db.delete(schema.alerts);
  await db.delete(schema.timings);
};
beforeEach(clear);
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});
afterAll(clear);

describe('learner-step times', () => {
  it('records choosing a question and taking an answer, by how it was graded', async () => {
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    await submitAnswer(userId, sessionId, answer(item.id, item.answer));
    const rows = await waitFor(async () => {
      const r = await db.select().from(schema.timings);
      return r.some((t) => t.op === 'answer:rule') && r.some((t) => t.op === 'next') && r;
    }, 'step timings');
    for (const r of rows) expect(r.ms).toBeGreaterThanOrEqual(0);
    expect(new Set(rows.map((r) => r.op))).toEqual(new Set(['next', 'answer:rule']));
  });

  it('records nothing for a refused answer', async () => {
    const { userId, sessionId } = await newLearner();
    await waitFor(async () => (await db.select().from(schema.timings)).length > 0, 'the first step timing');
    await db.delete(schema.timings);
    await expect(submitAnswer(userId, sessionId, answer(UUID(), 'a'))).rejects.toThrow('no longer active');
    await new Promise((r) => setTimeout(r, 200));
    expect(await db.select().from(schema.timings)).toEqual([]);
  });
});

describe('error tracking', () => {
  it('records an unexpected API error once per kind, scrubbed, without telling the caller', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const route = handler(async (_req: Request) => {
      throw new Error(`Lookup failed for ana@school.example.in with key sk-ant-api03-abcdefghijklmn on item ${UUID()}`);
    });
    const first = await route(json('POST', `http://app.test/api/items/${UUID()}/check`, {}));
    await route(json('POST', `http://app.test/api/items/${UUID()}/check`, {}));
    expect(first.status).toBe(500);
    expect(await first.json()).toEqual({ error: 'Something went wrong' });

    const rows = await db.select().from(schema.appErrors);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'server', name: 'Error', route: '/api/items/:id/check', count: 2, release: 'dev', resolvedAt: null });
    expect(rows[0]!.message).toMatch(/^Lookup failed for \[email\] with key \[key\] on item /);
    expect(JSON.stringify(rows[0])).not.toMatch(/ana@|sk-ant/);
  });

  it('leaves expected refusals alone', async () => {
    const route = handler(async (req: Request) => {
      if (req.method === 'GET') throw new HttpError(404, 'No such thing');
      return z.object({ n: z.number() }).parse({ n: 'x' });
    });
    expect((await route(new Request('http://app.test/api/x'))).status).toBe(404);
    expect((await route(json('POST', 'http://app.test/api/x', {}))).status).toBe(400);
    expect(await db.select().from(schema.appErrors)).toEqual([]);
  });

  it('records page errors with the code the learner sees', async () => {
    const err = Object.assign(new TypeError('Cannot read properties of undefined'), { digest: '1234567890' });
    process.env.NEXT_RUNTIME = 'edge';
    await onRequestError(err, { path: '/learn' }, {});
    expect(await db.select().from(schema.appErrors)).toEqual([]); // the edge runtime has no database
    process.env.NEXT_RUNTIME = 'nodejs';
    await onRequestError(err, { path: `/teach/classes/${UUID()}` }, {});
    await onRequestError(err, { path: '/learn' }, { routePath: '/learn/[courseId]' });
    const rows = await db.select().from(schema.appErrors);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'TypeError', digest: '1234567890', route: '/learn/[courseId]', count: 2 });
  });

  it('takes browser reports from this site only, limited per address', async () => {
    const report = (
      ip: string,
      headers: Record<string, string> = {},
      payload: unknown = {
        name: 'TypeError',
        message: 'x is not a function',
        stack: 'TypeError: x\n    at onClick (http://app.test/_next/static/chunks/page-abc123def.js:1:2)',
        path: '/learn?token=secret',
      },
    ) => clientErrorPost(json('POST', 'http://app.test/api/errors', payload, { 'x-forwarded-for': ip, ...headers }));

    expect((await report('203.0.113.7')).status).toBe(200);
    const [row] = await db.select().from(schema.appErrors);
    expect(row).toMatchObject({ source: 'client', name: 'TypeError', message: 'x is not a function', route: '/learn', count: 1 });

    expect((await report('203.0.113.8', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await report('203.0.113.8', {}, { message: 'x'.repeat(2001) })).status).toBe(400);
    expect((await db.select().from(schema.appErrors))[0]!.count).toBe(1);

    const ip = `198.51.100.${Math.floor(Math.random() * 250)}`;
    for (let i = 0; i < 30; i++) expect((await report(ip)).status).toBe(200);
    expect((await report(ip)).status).toBe(429);
  });

  it('never fails the request when recording fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await recordError({ source: 'server', name: 'Error', message: 'x', route: 'y'.repeat(10) }, new Date('invalid'))).toBeNull();
  });
});

describe('resolving errors', () => {
  it('is for admins, recorded, and reopens when the error comes back', async () => {
    const fp = (await recordError({ source: 'server', name: 'Error', message: 'flaky thing' }))!;
    const put = (resolved: boolean, id = fp) =>
      resolvePut(json('PUT', `http://app.test/api/admin/errors/${id}`, { resolved }), { params: Promise.resolve({ fingerprint: id }) });

    await withRole('teacher');
    expect((await put(true)).status).toBe(403);

    const admin = await withRole('admin');
    expect((await put(true, 'not-a-fingerprint')).status).toBe(400);
    expect((await put(true, '0123456789abcdef')).status).toBe(404);
    expect((await put(true)).status).toBe(200);
    expect(await errorGroups('open')).toEqual([]);
    expect((await errorGroups('resolved')).map((e) => e.resolvedBy)).toEqual([admin.id]);
    const [action] = await db.select().from(schema.adminActions).where(eq(schema.adminActions.target, fp));
    expect(action).toMatchObject({ adminId: admin.id, action: 'resolve_error', detail: { resolved: true, name: 'Error', count: 1 } });

    await recordError({ source: 'server', name: 'Error', message: 'flaky thing' });
    const [back] = await errorGroups('open');
    expect(back).toMatchObject({ fingerprint: fp, count: 2, resolvedAt: null, resolvedBy: null });
    expect(back!.reopenedAt).not.toBeNull();
  });
});

describe('the hourly monitor', () => {
  // A time far ahead, so only rows made here fall in its windows.
  const now = new Date('2099-06-15T12:00:00Z');
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const made: { runs: string[]; jobs: string[] } = { runs: [], jobs: [] };
  afterEach(async () => {
    if (made.runs.length) await db.delete(schema.agentRuns).where(inArray(schema.agentRuns.id, made.runs));
    if (made.jobs.length) await db.delete(schema.jobs).where(inArray(schema.jobs.id, made.jobs));
    made.runs = [];
    made.jobs = [];
  });

  async function trouble() {
    await recordError({ source: 'server', name: 'TypeError', message: 'boom', route: '/api/x' }, minutesAgo(30));
    const runs = await db
      .insert(schema.agentRuns)
      .values(
        ['failed', 'failed', 'failed', 'succeeded', 'skipped'].map((status) => ({
          agent: 'tutor',
          trigger: 'test',
          status: status as 'failed' | 'succeeded' | 'skipped',
          model: 'openai/gpt-oss-120b',
          inputTokens: 1_000_000,
          outputTokens: 0,
          createdAt: minutesAgo(10),
        })),
      )
      .returning({ id: schema.agentRuns.id });
    made.runs.push(...runs.map((r) => r.id));
    await db.insert(schema.timings).values(Array.from({ length: 25 }, (_, i) => ({ op: 'next', ms: 2000 + i, at: minutesAgo(5) })));
    const [job] = await db
      .insert(schema.jobs)
      .values({ kind: 'test-monitor', payload: {}, status: 'running', runAfter: minutesAgo(90) })
      .returning({ id: schema.jobs.id });
    made.jobs.push(job!.id);
  }

  it('raises each problem once and sends them in one webhook message', async () => {
    await trouble();
    process.env.ALP_ALERT_WEBHOOK = 'https://hooks.example.org/alerts';
    process.env.ALP_MONTHLY_USD_BUDGET = '1'; // 5M input tokens at $0.33 per million = $1.65
    const posts: string[] = [];
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      posts.push(JSON.parse(String(init!.body)).text);
      return new Response('ok');
    }) as unknown as typeof fetch;

    const first = await runMonitor(now, fetcher);
    expect(first.sent).toBe(true);
    expect(first.alerts.map((a) => a.key.split(':')[0]).sort()).toEqual(['agent-failures', 'budget-usd', 'error', 'jobs-stale', 'slow-steps']);
    expect(first.alerts.find((a) => a.key.startsWith('agent-failures'))!.message).toBe('tutor: 3 of 4 runs failed in the last hour (75%)');
    expect(first.alerts.find((a) => a.key.startsWith('budget-usd'))!.key).toBe('budget-usd:100:2099-06');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatch(/^Adaptive Learning: 5 alerts\n/);
    expect(posts[0]).toContain("🔴 165% of this month's AI spend limit used ($1.65 of $1.00)");
    const stored = await db.select().from(schema.alerts);
    expect(stored).toHaveLength(5);
    expect(stored.every((a) => a.sent)).toBe(true);

    const again = await runMonitor(new Date(now.getTime() + 60 * 60_000), fetcher);
    expect(again.raised).toBe(0);
    expect(posts).toHaveLength(1);
  });

  it('keeps alerts in the console when there is no webhook or it fails', async () => {
    await trouble();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const quiet = await runMonitor(now);
    expect(quiet).toMatchObject({ raised: 4, sent: false });
    await db.delete(schema.alerts);
    process.env.ALP_ALERT_WEBHOOK = 'https://hooks.example.org/alerts';
    const failed = await runMonitor(now, (async () => new Response('gone', { status: 410 })) as unknown as typeof fetch);
    expect(failed.sent).toBe(false);
    expect((await db.select().from(schema.alerts)).every((a) => !a.sent)).toBe(true);

    const view = await monitoringView('open', now);
    expect(view.webhook).toBe(true);
    expect(view.alerts).toHaveLength(4);
    expect(view.steps).toEqual([{ op: 'next', n: 25, p50Ms: 2012, p95Ms: 2023, maxMs: 2024 }]);
    expect(view.errors.map((e) => e.name)).toEqual(['TypeError']);
  });

  it('raises the daily token budget from real usage', async () => {
    process.env.ALP_GLOBAL_DAILY_TOKEN_BUDGET = '1';
    const [run] = await db
      .insert(schema.agentRuns)
      .values({ agent: 'tutor', trigger: 'test', status: 'succeeded', inputTokens: 5 })
      .returning({ id: schema.agentRuns.id });
    made.runs.push(run!.id);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { alerts } = await runMonitor();
    expect(alerts.map((a) => a.key)).toContain(`budget-tokens:100:${new Date().toISOString().slice(0, 10)}`);
  });

  it('runs from cron with the secret only', async () => {
    process.env.CRON_SECRET = 'c'.repeat(32);
    expect((await monitorGet(new Request('http://app.test/api/cron/monitor'))).status).toBe(401);
    const res = await monitorGet(new Request('http://app.test/api/cron/monitor', { headers: { authorization: `Bearer ${'c'.repeat(32)}` } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ raised: expect.any(Number), sent: false });
  });
});

describe('pruning', () => {
  it('drops old step times, old alerts and long-resolved errors, and keeps the rest', async () => {
    const now = new Date();
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
    await db.insert(schema.timings).values([
      { op: 'next', ms: 1, at: daysAgo(31) },
      { op: 'next', ms: 2, at: daysAgo(29) },
    ]);
    await db.insert(schema.alerts).values([
      { key: 'old', severity: 'warning', message: 'old', createdAt: daysAgo(91) },
      { key: 'new', severity: 'warning', message: 'new', createdAt: daysAgo(89) },
    ]);
    const old = (await recordError({ source: 'server', name: 'Error', message: 'old and resolved' }, daysAgo(100)))!;
    await db
      .update(schema.appErrors)
      .set({ resolvedAt: daysAgo(95) })
      .where(eq(schema.appErrors.fingerprint, old));
    await recordError({ source: 'server', name: 'Error', message: 'old but open' }, daysAgo(100));

    const report = await runRetention(now);
    expect(report).toMatchObject({ timingsDeleted: 1, alertsDeleted: 1, errorsDeleted: 1 });
    expect((await db.select().from(schema.timings)).map((t) => t.ms)).toEqual([2]);
    expect((await db.select().from(schema.alerts)).map((a) => a.key)).toEqual(['new']);
    expect((await db.select().from(schema.appErrors)).map((e) => e.message)).toEqual(['old but open']);
  });
});
