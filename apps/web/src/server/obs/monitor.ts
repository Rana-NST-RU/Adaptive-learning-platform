// The hourly monitor (Phase J observability), run by /api/cron/monitor:
// gathers a snapshot (new errors, agent failures, step times, budgets, stuck
// jobs), lets server/obs/rules.ts decide the alerts, skips any raised in the
// last 12 hours under the same key, stores the rest in `alerts` and sends them
// in one webhook message.

import { and, eq, gte, isNotNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { estimateUsd } from '../agents/prices';
import { globalDailyBudget, tokensUsedToday } from '../agents/runtime';
import { evaluate, thresholdsFrom, type Alert, type Snapshot } from './rules';
import { alertWebhook, notify } from './notify';

const HOUR = 3_600_000;
/** The same alert key is not raised again within this time. */
export const REPEAT_AFTER_MS = 12 * HOUR;

/** This month's spending limit in dollars (env `ALP_MONTHLY_USD_BUDGET`; unset means none). An alert, not a cap. */
export function monthlyUsdBudget(): number | null {
  const v = Number(process.env.ALP_MONTHLY_USD_BUDGET);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Estimated dollars spent on models since the start of the month (UTC), and tokens from unpriced models. */
export async function monthSpend(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await db
    .select({
      model: schema.agentRuns.model,
      inTok: sql<number>`sum(${schema.agentRuns.inputTokens})::int`,
      outTok: sql<number>`sum(${schema.agentRuns.outputTokens})::int`,
    })
    .from(schema.agentRuns)
    .where(and(gte(schema.agentRuns.createdAt, start), lt(schema.agentRuns.createdAt, now)))
    .groupBy(schema.agentRuns.model);
  let usd = 0;
  let unpricedTokens = 0;
  for (const r of rows) {
    const cost = estimateUsd(r.model, r.inTok, r.outTok);
    if (cost === null) unpricedTokens += r.inTok + r.outTok;
    else usd += cost;
  }
  return { usd, unpricedTokens };
}

/** Step-time percentiles per kind of step since `since`. */
export async function stepTimes(since: Date) {
  return db
    .select({
      op: schema.timings.op,
      n: sql<number>`count(*)::int`,
      p50Ms: sql<number>`(percentile_cont(0.5) within group (order by ${schema.timings.ms}))::int`,
      p95Ms: sql<number>`(percentile_cont(0.95) within group (order by ${schema.timings.ms}))::int`,
      maxMs: sql<number>`max(${schema.timings.ms})::int`,
    })
    .from(schema.timings)
    .where(gte(schema.timings.at, since))
    .groupBy(schema.timings.op)
    .orderBy(schema.timings.op);
}

export async function snapshot(now = new Date()): Promise<Snapshot> {
  const hourAgo = new Date(now.getTime() - HOUR);
  const dayAgo = new Date(now.getTime() - 24 * HOUR);
  const e = schema.appErrors;
  const [errors, agents, steps, tokensToday, spend, stale] = await Promise.all([
    db
      .select()
      .from(e)
      .where(and(sql`${e.resolvedAt} is null`, or(gte(e.firstSeen, dayAgo), and(isNotNull(e.reopenedAt), gte(e.reopenedAt, dayAgo))))),
    db
      .select({
        agent: schema.agentRuns.agent,
        runs: sql<number>`(count(*) filter (where ${schema.agentRuns.status} in ('succeeded','failed')))::int`,
        failed: sql<number>`(count(*) filter (where ${schema.agentRuns.status} = 'failed'))::int`,
      })
      .from(schema.agentRuns)
      .where(gte(schema.agentRuns.createdAt, hourAgo))
      .groupBy(schema.agentRuns.agent),
    stepTimes(hourAgo),
    tokensUsedToday(),
    monthSpend(now),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.status, 'running'), lt(schema.jobs.runAfter, now))),
  ]);
  return {
    now,
    errors: errors.map((r) => {
      const reopened = r.reopenedAt !== null && r.reopenedAt >= dayAgo;
      return {
        fingerprint: r.fingerprint,
        source: r.source,
        name: r.name,
        message: r.message,
        route: r.route,
        count: r.count,
        since: reopened ? r.reopenedAt! : r.firstSeen,
        reopened,
      };
    }),
    agents,
    steps,
    tokensToday,
    globalBudget: globalDailyBudget(),
    monthUsd: spend.usd,
    monthlyUsdBudget: monthlyUsdBudget(),
    staleJobs: stale[0]?.n ?? 0,
  };
}

/** Run the checks once: store and send the alerts not raised recently. */
export async function runMonitor(now = new Date(), fetcher?: typeof fetch) {
  const all = evaluate(await snapshot(now), thresholdsFrom(process.env));
  const fresh: Alert[] = [];
  for (const a of all) {
    const [recent] = await db
      .select({ id: schema.alerts.id })
      .from(schema.alerts)
      .where(and(eq(schema.alerts.key, a.key), gte(schema.alerts.createdAt, new Date(now.getTime() - REPEAT_AFTER_MS))))
      .limit(1);
    if (!recent) fresh.push(a);
  }
  let sent = false;
  if (fresh.length) {
    const text = [
      `Adaptive Learning: ${fresh.length} alert${fresh.length === 1 ? '' : 's'}`,
      ...fresh.map((a) => `${a.severity === 'critical' ? '🔴' : '🟠'} ${a.message}`),
    ].join('\n');
    if (alertWebhook()) sent = await notify(text, fetcher);
    else for (const a of fresh) console.warn(`[alerts] ${a.message}`);
    await db.insert(schema.alerts).values(fresh.map((a) => ({ ...a, sent, createdAt: now })));
  }
  return { checked: all.length, raised: fresh.length, sent, alerts: fresh };
}
