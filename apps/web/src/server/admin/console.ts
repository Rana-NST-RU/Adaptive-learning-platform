// The admin console's data (Step 56): course builds, the agent-run log, token
// use and cost against budgets, the job queue, feature flags and eval reports.
// Only admin routes and pages import this (access.test.ts). Reading a run's
// full input and output, re-queueing a job and changing a flag are recorded in
// admin_actions.

import 'server-only';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { availableProviders } from '../agents/llm';
import { estimateUsd, providerOfModel } from '../agents/prices';
import { globalDailyBudget, tokensUsedToday, userDailyBudget } from '../agents/runtime';
import { tavilyKey } from '../agents/websearch';
import { mailProvider } from '../reminders/mail';
import { clearFlagCache, currentFlags, FLAG_OPTIONS, isFlagValue, type FlagKey } from '../flags';

function assertAdmin(user: CurrentUser) {
  if (user.role !== 'admin') throw new HttpError(403, 'Admins only');
}

async function record(admin: CurrentUser, action: 'view_trace' | 'requeue_job' | 'set_flag', target: string, detail: Record<string, unknown> = {}) {
  await db.insert(schema.adminActions).values({ adminId: admin.id, action, target, detail });
}

// ── Courses ──────────────────────────────────────────────────────────────────

/** Every course with its build status, size and the latest build job. */
export async function courseBuilds() {
  return db
    .select({
      id: schema.courses.id,
      title: schema.courses.title,
      source: schema.courses.source,
      status: schema.courses.status,
      publishedAt: schema.courses.publishedAt,
      createdAt: schema.courses.createdAt,
      owner: schema.users.name,
      concepts: sql<number>`(select count(*)::int from concepts c where c.course_id = ${schema.courses.id})`,
      questions: sql<number>`(select count(*)::int from items i join concepts c on c.id = i.concept_id where c.course_id = ${schema.courses.id} and i.status = 'active')`,
      job: sql<{ status: string; attempts: number; error: string | null } | null>`(
        select json_build_object('status', j.status, 'attempts', j.attempts, 'error', j.error) from jobs j
        where j.dedupe_key = 'course:' || ${schema.courses.id} order by j.created_at desc limit 1)`,
    })
    .from(schema.courses)
    .leftJoin(schema.users, eq(schema.users.id, schema.courses.ownerId))
    .orderBy(desc(schema.courses.createdAt));
}

// ── Agent runs ───────────────────────────────────────────────────────────────

export const RUN_STATUSES = ['running', 'succeeded', 'failed', 'skipped'] as const;

/**
 * The run log: metadata only (no input, output, summary or tool inputs; those
 * are in `runTrace`, which is audited). Newest first, `limit` at a time.
 */
export async function runLog(filter: { agent?: string; status?: string; before?: Date; limit?: number } = {}) {
  const status = RUN_STATUSES.find((s) => s === filter.status);
  const rows = await db
    .select({
      id: schema.agentRuns.id,
      at: schema.agentRuns.createdAt,
      agent: schema.agentRuns.agent,
      trigger: schema.agentRuns.trigger,
      status: schema.agentRuns.status,
      model: schema.agentRuns.model,
      inputTokens: schema.agentRuns.inputTokens,
      outputTokens: schema.agentRuns.outputTokens,
      latencyMs: schema.agentRuns.latencyMs,
      error: sql<string | null>`left(${schema.agentRuns.error}, 300)`,
      tools: sql<
        Array<{ name: string; ok: boolean }>
      >`(select coalesce(json_agg(json_build_object('name', t->>'name', 'ok', (t->>'ok')::boolean)), '[]') from jsonb_array_elements(${schema.agentRuns.toolCalls}) t)`,
      user: schema.users.name,
    })
    .from(schema.agentRuns)
    .leftJoin(schema.users, eq(schema.users.id, schema.agentRuns.userId))
    .where(
      and(
        filter.agent ? eq(schema.agentRuns.agent, filter.agent) : undefined,
        status ? eq(schema.agentRuns.status, status) : undefined,
        filter.before ? lt(schema.agentRuns.createdAt, filter.before) : undefined,
      ),
    )
    .orderBy(desc(schema.agentRuns.createdAt))
    .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
  return rows.map((r) => ({ ...r, usd: estimateUsd(r.model, r.inputTokens, r.outputTokens) }));
}

/** Runs, failures and skips per agent over the last `hours`. */
export async function runHealth(hours = 24, now = new Date()) {
  return db
    .select({
      agent: schema.agentRuns.agent,
      runs: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where ${schema.agentRuns.status} = 'failed'))::int`,
      skipped: sql<number>`(count(*) filter (where ${schema.agentRuns.status} = 'skipped'))::int`,
      p50Ms: sql<number | null>`(percentile_cont(0.5) within group (order by ${schema.agentRuns.latencyMs}))::int`,
    })
    .from(schema.agentRuns)
    .where(gte(schema.agentRuns.createdAt, new Date(now.getTime() - hours * 3_600_000)))
    .groupBy(schema.agentRuns.agent)
    .orderBy(schema.agentRuns.agent);
}

/** One run in full (input, output, tool inputs, error). Each opening is recorded. */
export async function runTrace(admin: CurrentUser, runId: string) {
  assertAdmin(admin);
  const [row] = await db
    .select({ run: schema.agentRuns, user: schema.users.name })
    .from(schema.agentRuns)
    .leftJoin(schema.users, eq(schema.users.id, schema.agentRuns.userId))
    .where(eq(schema.agentRuns.id, runId));
  if (!row) throw new HttpError(404, 'No such run');
  await record(admin, 'view_trace', runId, { agent: row.run.agent });
  return { ...row.run, user: row.user, usd: estimateUsd(row.run.model, row.run.inputTokens, row.run.outputTokens) };
}

// ── Usage and budgets ────────────────────────────────────────────────────────

/**
 * Tokens and estimated cost by day (UTC) and provider, by agent, and the top
 * users today against the per-user budget, plus today's total against the
 * global budget (today = since the server's midnight, as the budgets count).
 */
export async function usage(days = 14, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const tokens = sql<number>`sum(${schema.agentRuns.inputTokens} + ${schema.agentRuns.outputTokens})::int`;
  const inTok = sql<number>`sum(${schema.agentRuns.inputTokens})::int`;
  const outTok = sql<number>`sum(${schema.agentRuns.outputTokens})::int`;
  const day = sql<string>`to_char(${schema.agentRuns.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;

  const [byDayModel, byAgentModel] = await Promise.all([
    db
      .select({ day, model: schema.agentRuns.model, inTok, outTok, runs: sql<number>`count(*)::int` })
      .from(schema.agentRuns)
      .where(gte(schema.agentRuns.createdAt, since))
      .groupBy(day, schema.agentRuns.model),
    db
      .select({ agent: schema.agentRuns.agent, model: schema.agentRuns.model, inTok, outTok, runs: sql<number>`count(*)::int` })
      .from(schema.agentRuns)
      .where(gte(schema.agentRuns.createdAt, since))
      .groupBy(schema.agentRuns.agent, schema.agentRuns.model),
  ]);

  type Sum = { tokens: number; usd: number; runs: number; unpriced: number };
  const add = (m: Map<string, Sum>, key: string, r: { model: string | null; inTok: number; outTok: number; runs: number }) => {
    const s = m.get(key) ?? { tokens: 0, usd: 0, runs: 0, unpriced: 0 };
    const usd = estimateUsd(r.model, r.inTok, r.outTok);
    s.tokens += r.inTok + r.outTok;
    s.runs += r.runs;
    if (usd === null) s.unpriced += r.inTok + r.outTok;
    else s.usd += usd;
    m.set(key, s);
  };
  const daily = new Map<string, Sum>();
  for (const r of byDayModel) add(daily, `${r.day}|${providerOfModel(r.model) ?? 'none'}`, r);
  const agents = new Map<string, Sum>();
  for (const r of byAgentModel) add(agents, r.agent, r);

  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const topUsers = await db
    .select({ userId: schema.agentRuns.userId, name: schema.users.name, tokens })
    .from(schema.agentRuns)
    .innerJoin(schema.users, eq(schema.users.id, schema.agentRuns.userId))
    .where(gte(schema.agentRuns.createdAt, midnight))
    .groupBy(schema.agentRuns.userId, schema.users.name)
    .orderBy(desc(tokens))
    .limit(10);

  return {
    days,
    daily: [...daily]
      .map(([k, s]) => ({ day: k.split('|')[0]!, provider: k.split('|')[1]!, ...s }))
      .sort((a, b) => b.day.localeCompare(a.day) || a.provider.localeCompare(b.provider)),
    agents: [...agents].map(([agent, s]) => ({ agent, ...s })).sort((a, b) => b.tokens - a.tokens),
    today: { tokens: await tokensUsedToday(), globalBudget: globalDailyBudget() },
    userBudget: userDailyBudget(),
    topUsers: topUsers.map((u) => ({ ...u, share: u.tokens / userDailyBudget() })),
  };
}

// ── Job queue ────────────────────────────────────────────────────────────────

/** Jobs per kind and status, failed jobs, and running jobs whose lease ran out. */
export async function jobQueue(now = new Date()) {
  const [counts, failed, stale] = await Promise.all([
    db
      .select({ kind: schema.jobs.kind, status: schema.jobs.status, n: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .groupBy(schema.jobs.kind, schema.jobs.status)
      .orderBy(schema.jobs.kind),
    db
      .select({ id: schema.jobs.id, kind: schema.jobs.kind, attempts: schema.jobs.attempts, error: schema.jobs.error, at: schema.jobs.createdAt })
      .from(schema.jobs)
      .where(eq(schema.jobs.status, 'failed'))
      .orderBy(desc(schema.jobs.createdAt))
      .limit(50),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.status, 'running'), lt(schema.jobs.runAfter, now))),
  ]);
  return { counts, failed, staleRunning: stale[0]?.n ?? 0 };
}

/**
 * Put a failed job back in the queue with fresh attempts. Refused (409) unless
 * it failed, or when the same slot already has a queued or running job.
 */
export async function requeueJob(admin: CurrentUser, jobId: string) {
  assertAdmin(admin);
  const job = await db.query.jobs.findFirst({ where: eq(schema.jobs.id, jobId) });
  if (!job) throw new HttpError(404, 'No such job');
  if (job.status !== 'failed') throw new HttpError(409, `Only failed jobs can be re-queued (this one is ${job.status})`);
  try {
    const [row] = await db
      .update(schema.jobs)
      .set({ status: 'queued', attempts: 0, error: null, runAfter: new Date() })
      .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.status, 'failed')))
      .returning({ id: schema.jobs.id });
    if (!row) throw new HttpError(409, 'The job changed meanwhile; reload');
  } catch (e) {
    if ((e as { code?: string }).code === '23505' || (e as { cause?: { code?: string } }).cause?.code === '23505')
      throw new HttpError(409, 'The same job is already queued or running');
    throw e;
  }
  await record(admin, 'requeue_job', jobId, { kind: job.kind, attempts: job.attempts, error: job.error?.slice(0, 300) ?? null });
}

// ── Feature flags ────────────────────────────────────────────────────────────

/** The flags, what the server's environment allows (never key values), and who last changed each flag. */
export async function flagsView() {
  const [flags, rows] = await Promise.all([
    currentFlags(),
    db
      .select({ key: schema.featureFlags.key, updatedAt: schema.featureFlags.updatedAt, by: schema.users.name })
      .from(schema.featureFlags)
      .leftJoin(schema.users, eq(schema.users.id, schema.featureFlags.updatedBy)),
  ]);
  return {
    flags,
    options: FLAG_OPTIONS,
    changed: Object.fromEntries(rows.map((r) => [r.key, { at: r.updatedAt, by: r.by }])) as Partial<Record<FlagKey, { at: Date; by: string | null }>>,
    env: {
      providers: availableProviders(),
      webSearch: Boolean(tavilyKey()) || process.env.ALP_WEB_SEARCH === 'on',
      mail: mailProvider(),
      userBudget: userDailyBudget(),
      globalBudget: globalDailyBudget(),
    },
  };
}

export async function setFlag(admin: CurrentUser, key: FlagKey, value: string) {
  assertAdmin(admin);
  if (!(key in FLAG_OPTIONS)) throw new HttpError(400, 'Unknown flag');
  if (!isFlagValue(key, value)) throw new HttpError(400, `${key} must be one of ${FLAG_OPTIONS[key].join(', ')}`);
  const from = (await currentFlags())[key];
  await db
    .insert(schema.featureFlags)
    .values({ key, value, updatedBy: admin.id })
    .onConflictDoUpdate({ target: schema.featureFlags.key, set: { value, updatedBy: admin.id, updatedAt: new Date() } });
  clearFlagCache();
  await record(admin, 'set_flag', key, { from, to: value });
}

/** Recent console actions (trace openings, re-queues, flag changes). */
export async function adminLog(limit = 30) {
  return db
    .select({
      at: schema.adminActions.createdAt,
      action: schema.adminActions.action,
      target: schema.adminActions.target,
      detail: schema.adminActions.detail,
      by: schema.users.name,
    })
    .from(schema.adminActions)
    .leftJoin(schema.users, eq(schema.users.id, schema.adminActions.adminId))
    .orderBy(desc(schema.adminActions.createdAt))
    .limit(limit);
}

// ── Review-queue precision ───────────────────────────────────────────────────

/**
 * Online metric for the review queue (EVALS §8, Phase I): of the Author's and
 * seed questions a reviewer decided on in the last `days`, the share they
 * changed (edited or retired) rather than approved as they were. Counts each
 * question's first decision only. High means the queue flags real problems;
 * low means it wastes reviewers' time.
 */
export async function reviewPrecision(days = 90, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = await db.execute<{ decided: number; edited: number; retired: number }>(sql`
    with first as (
      select distinct on (r.item_id) r.action
      from item_reviews r join items i on i.id = r.item_id
      where r.action <> 'create' and i.source <> 'teacher' and r.created_at >= ${since.toISOString()}
      order by r.item_id, r.created_at
    )
    select count(*)::int as decided,
      (count(*) filter (where action = 'edit'))::int as edited,
      (count(*) filter (where action = 'retire'))::int as retired
    from first`);
  const r = rows[0] ?? { decided: 0, edited: 0, retired: 0 };
  return { days, ...r, approved: r.decided - r.edited - r.retired, precision: r.decided ? (r.edited + r.retired) / r.decided : null };
}

// ── Eval reports ─────────────────────────────────────────────────────────────

export interface EvalReportSummary {
  suite: string;
  file: string;
  finishedAt: string | null;
  gates: number;
  passed: number;
  failing: string[];
}

/**
 * The latest report of each eval suite, read from `evals/reports` (or
 * `ALP_EVAL_REPORTS_DIR`). Stored history over time is Phase J.
 */
export async function evalReports(dir = process.env.ALP_EVAL_REPORTS_DIR ?? path.resolve(process.cwd(), '../../evals/reports')): Promise<EvalReportSummary[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const out: EvalReportSummary[] = [];
  for (const file of names.sort()) {
    try {
      const r = JSON.parse(await readFile(path.join(dir, file), 'utf8')) as {
        suite?: string;
        finishedAt?: string;
        startedAt?: string;
        metrics?: Array<{ name: string; pass?: boolean | null }>;
      };
      const gated = (r.metrics ?? []).filter((m) => typeof m.pass === 'boolean');
      out.push({
        suite: r.suite ?? file.replace(/\.json$/, ''),
        file,
        finishedAt: r.finishedAt ?? r.startedAt ?? null,
        gates: gated.length,
        passed: gated.filter((m) => m.pass).length,
        failing: gated.filter((m) => !m.pass).map((m) => m.name),
      });
    } catch {
      out.push({ suite: file.replace(/\.json$/, ''), file, finishedAt: null, gates: 0, passed: 0, failing: ['unreadable report'] });
    }
  }
  return out;
}
