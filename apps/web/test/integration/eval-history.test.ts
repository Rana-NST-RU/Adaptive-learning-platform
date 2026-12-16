// Eval history (Phase J): CI's token-guarded report upload, storing each run
// once, judging it against comparable runs only, emailing admins once per new
// alert, and accepting a new level. Mail is captured; nothing leaves the process.

import { eq, like } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as upload } from '../../src/app/api/evals/reports/route';
import { POST as accept } from '../../src/app/api/admin/evals/[id]/route';
import { startUserSession } from '../../src/server/auth';
import { db, schema } from '../../src/server/db';
import type { EvalReport } from '../../src/server/evals/drift';
import { evalHistory, latestEvalRuns, recordEvalReports } from '../../src/server/evals/history';
import type { Email } from '../../src/server/reminders/email';
import { newUser } from './helpers';

const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
}));
const { outbox } = vi.hoisted(() => ({ outbox: [] as Array<{ to: string; email: unknown }> }));
vi.mock('../../src/server/reminders/mail', async (original) => ({
  ...(await original<typeof import('../../src/server/reminders/mail')>()),
  sendMail: async (to: string, email: unknown) => {
    outbox.push({ to, email });
    return { provider: 'log', ok: true };
  },
}));
process.env.AUTH_SECRET = 'integration-test-secret-not-for-production';

const TOKEN = 'eval-history-test-token';
let suite = '';
let clock = 0;
const start = Date.now() - 3_600_000;
beforeEach(() => {
  suite = `it-${crypto.randomUUID().slice(0, 8)}`;
  clock = 0;
  outbox.length = 0;
  process.env.EVAL_HISTORY_TOKEN = TOKEN;
});
afterEach(async () => {
  delete process.env.EVAL_HISTORY_TOKEN;
  await db.delete(schema.evalRuns).where(like(schema.evalRuns.suite, 'it-%'));
});

type Run = NonNullable<EvalReport['run']>;
/** A report a minute after the last one. */
function report(value: number | null, o: { run?: Partial<Run>; config?: Record<string, unknown>; at?: number; gate?: number } = {}): EvalReport {
  const at = new Date(o.at ?? start + 60_000 * clock++).toISOString();
  const gate = o.gate ?? 0.5;
  return {
    suite,
    startedAt: at,
    finishedAt: at,
    run: { commit: 'a'.repeat(40), branch: 'main', dirty: false, engine: '1.test', models: ['openai/gpt-oss-120b'], partial: null, ci: true, ...o.run },
    config: { cases: 100, model: 'openai/gpt-oss-120b', ...o.config },
    metrics: [{ name: 'caught', value, threshold: ['>=', gate], format: 'pct', pass: value !== null && value >= gate }],
    notes: ['note'],
  };
}
const post = (payload: unknown, auth: string | null = `Bearer ${TOKEN}`) =>
  upload(
    new Request('http://app.test/api/evals/reports', {
      method: 'POST',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    }),
  );
async function admin(o: { verified?: boolean } = {}) {
  const u = await newUser();
  await db
    .update(schema.users)
    .set({ role: 'admin', ...(o.verified === false ? { emailVerifiedAt: null } : {}) })
    .where(eq(schema.users.id, u.id));
  return { ...u, role: 'admin' as const };
}
const mailsTo = (email: string) => outbox.filter((m) => m.to === email).map((m) => m.email as Email);
const acceptRun = (id: string) => accept(new Request('http://app.test/', { method: 'POST' }), { params: Promise.resolve({ id }) });

describe('eval history', () => {
  it('takes reports only with its own token', async () => {
    const payload = { reports: [report(0.9)] };
    process.env.CRON_SECRET = 'cron-secret-for-this-test';
    try {
      expect((await post(payload, null)).status).toBe(401);
      expect((await post(payload, 'Bearer cron-secret-for-this-test')).status).toBe(401);
      delete process.env.EVAL_HISTORY_TOKEN;
      expect((await post(payload)).status).toBe(503);
    } finally {
      delete process.env.CRON_SECRET;
    }
    expect(await evalHistory(suite)).toEqual([]);
  });

  it('refuses malformed and oversized uploads', async () => {
    expect((await post('{ nope')).status).toBe(400);
    expect((await post({ reports: [] })).status).toBe(400);
    expect((await post({ reports: [{ ...report(0.9), suite: '../x' }] })).status).toBe(400);
    expect((await post('x'.repeat(4_000_001))).status).toBe(413);
  });

  it('stores each run once, with what produced it', async () => {
    const r = report(0.9);
    const first = (await (await post({ reports: [r] })).json()) as { runs: Array<{ status: string }> };
    const again = (await (await post({ reports: [r] })).json()) as typeof first;
    expect([first.runs[0]!.status, again.runs[0]!.status]).toEqual(['stored', 'already stored']);
    const [row, ...rest] = await evalHistory(suite);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ commit: 'a'.repeat(40), engine: '1.test', models: ['openai/gpt-oss-120b'], ci: true, alerts: [], metrics: r.metrics });
  });

  it('takes reports written before runs were stamped', async () => {
    const { run: _run, ...old } = report(0.9);
    await recordEvalReports([old]);
    expect((await evalHistory(suite))[0]).toMatchObject({ commit: null, engine: null, models: ['openai/gpt-oss-120b'], partial: null });
  });

  it('emails verified admins once about a drift, and names the likely cause', async () => {
    const a = await admin();
    const unverified = await admin({ verified: false });
    const teacher = await newUser();
    await recordEvalReports([report(0.95), report(0.95), report(0.95)]);
    expect(outbox).toEqual([]);

    // One low run of a suite that calls a model may be chance: nothing to act on yet.
    const first = await recordEvalReports([report(0.7)]);
    expect(first.runs[0]!.alerts.map((x) => x.kind)).toEqual(['watch']);
    expect(outbox).toEqual([]);
    expect((await latestEvalRuns()).find((r) => r.suite === suite)!.open).toEqual([]);

    const { runs } = await recordEvalReports([report(0.7)]);
    expect(runs[0]!.alerts.map((x) => x.kind)).toEqual(['drift']);
    const [mail, ...more] = mailsTo(a.email);
    expect(more).toEqual([]);
    expect(mail!.subject).toBe(`1 new eval alert: ${suite}`);
    expect(mail!.text).toContain('caught: 70.0%, usually 95.0%');
    expect(mail!.text).toContain('provider’s side');
    expect(mailsTo(unverified.email)).toEqual([]);
    expect(mailsTo(teacher.email)).toEqual([]);

    // Still low the next night: the alert stays, without another email.
    const next = await recordEvalReports([report(0.7)]);
    expect(next.runs[0]!.alerts).toHaveLength(1);
    expect(next.emailed).toBe(0);
    expect(mailsTo(a.email)).toHaveLength(1);
    expect((await latestEvalRuns()).find((r) => r.suite === suite)).toMatchObject({ gates: 1, passed: 1, open: [{ kind: 'drift' }] });
  });

  it('alerts at once on a suite without a model', async () => {
    const plain = { run: { models: [] } };
    const { runs } = await recordEvalReports([report(0.95, plain), report(0.95, plain), report(0.95, plain), report(0.7, plain)]);
    expect(runs[3]!.newAlerts.map((x) => x.kind)).toEqual(['drift']);
  });

  it('blames the change made before the first bad run, not the one before the latest', async () => {
    const after = { run: { commit: 'b'.repeat(40) } };
    const { runs } = await recordEvalReports([report(0.95), report(0.95), report(0.95), report(0.7, after), report(0.7, after)]);
    expect(runs[4]!.context).toBe('Changed since the last normal run: the code (aaaaaaa → bbbbbbb).');
  });

  it('does not email about old reports imported later', async () => {
    const a = await admin();
    const { runs } = await recordEvalReports([report(0.2, { at: Date.now() - 72 * 3_600_000 })]);
    expect(runs[0]!.newAlerts).toHaveLength(1);
    expect(mailsTo(a.email)).toEqual([]);
  });

  it('never judges partial runs, or compares with them or with another setup', async () => {
    const part = { run: { partial: 'EVAL_ONLY set' } };
    await recordEvalReports([report(0.95, part), report(0.95, part), report(0.95, part)]);
    expect((await recordEvalReports([report(0.6)])).runs[0]!.alerts).toEqual([]);
    await db.delete(schema.evalRuns).where(eq(schema.evalRuns.suite, suite));
    await recordEvalReports([report(0.95), report(0.95), report(0.95)]);
    expect((await recordEvalReports([report(0.1, part)])).runs[0]).toMatchObject({ partial: 'EVAL_ONLY set', alerts: [] });
    expect((await recordEvalReports([report(0.6, { config: { cases: 5 } })])).runs[0]!.alerts).toEqual([]);
    expect((await recordEvalReports([report(0.95)])).runs[0]!.alerts).toEqual([]);
    // The console's list shows the latest complete run, not a later partial one.
    await recordEvalReports([report(0.1, part)]);
    expect((await latestEvalRuns()).find((r) => r.suite === suite)).toMatchObject({ partial: null, open: [] });
  });

  it('lets an admin accept the latest drifted level, once, on the record', async () => {
    await recordEvalReports([report(0.95), report(0.95), report(0.95), report(0.7), report(0.7), report(0.7)]);
    const [latest, earlier, , normal] = await evalHistory(suite);
    const learner = await newUser();
    jar.clear();
    await startUserSession(learner.id);
    expect((await acceptRun(latest!.id)).status).toBe(403);

    const a = await admin();
    jar.clear();
    await startUserSession(a.id);
    expect((await acceptRun(earlier!.id)).status).toBe(409);
    expect((await acceptRun(normal!.id)).status).toBe(409);
    expect((await acceptRun(crypto.randomUUID())).status).toBe(404);
    expect((await acceptRun(latest!.id)).status).toBe(200);
    expect((await acceptRun(latest!.id)).status).toBe(409);

    const log = await db.select().from(schema.adminActions).where(eq(schema.adminActions.adminId, a.id));
    expect(log.map((l) => [l.action, l.target, l.detail])).toEqual([['accept_eval', latest!.id, { suite, metrics: ['caught'] }]]);
    expect((await latestEvalRuns()).find((r) => r.suite === suite)!.open).toEqual([]);
    expect((await recordEvalReports([report(0.7)])).runs[0]!.alerts).toEqual([]);
    expect((await recordEvalReports([report(0.55)])).runs[0]!.alerts).toMatchObject([{ kind: 'watch', baseline: 0.7 }]);
  });

  it('won’t accept away a missed gate', async () => {
    await recordEvalReports([report(0.3)]);
    const a = await admin();
    jar.clear();
    await startUserSession(a.id);
    expect((await acceptRun((await evalHistory(suite))[0]!.id)).status).toBe(409);
  });
});
