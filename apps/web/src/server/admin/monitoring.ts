// The admin console's monitoring page (Phase J observability): errors grouped
// by kind, learner-step times, agent health, spend against the budgets and the
// monitor's recent alerts. Resolving an error is recorded in admin_actions.

import 'server-only';
import { desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { globalDailyBudget, tokensUsedToday } from '../agents/runtime';
import { monthlyUsdBudget, monthSpend, stepTimes } from '../obs/monitor';
import { projectMonth } from '../obs/rules';
import { alertWebhook } from '../obs/notify';

export const ERROR_VIEWS = ['open', 'resolved'] as const;

/** Error groups, most recent first: open ones, or resolved ones. */
export async function errorGroups(view: (typeof ERROR_VIEWS)[number] = 'open', limit = 50) {
  const t = schema.appErrors;
  return db
    .select()
    .from(t)
    .where(view === 'open' ? isNull(t.resolvedAt) : isNotNull(t.resolvedAt))
    .orderBy(desc(t.lastSeen))
    .limit(limit);
}

/** Mark an error group resolved (or open again). A resolved error that happens again reopens by itself. */
export async function resolveError(admin: CurrentUser, fingerprint: string, resolved: boolean) {
  if (admin.role !== 'admin') throw new HttpError(403, 'Admins only');
  const t = schema.appErrors;
  const [row] = await db
    .update(t)
    .set(resolved ? { resolvedAt: new Date(), resolvedBy: admin.id } : { resolvedAt: null, resolvedBy: null })
    .where(eq(t.fingerprint, fingerprint))
    .returning({ name: t.name, count: t.count });
  if (!row) throw new HttpError(404, 'No such error');
  await db
    .insert(schema.adminActions)
    .values({ adminId: admin.id, action: 'resolve_error', target: fingerprint, detail: { resolved, name: row.name, count: row.count } });
}

/** 95th-percentile step time per day (UTC) and kind of step. */
export async function stepTimesByDay(days = 14, now = new Date()) {
  const day = sql<string>`to_char(${schema.timings.at} at time zone 'UTC', 'YYYY-MM-DD')`;
  return db
    .select({
      day,
      op: schema.timings.op,
      n: sql<number>`count(*)::int`,
      p95Ms: sql<number>`(percentile_cont(0.95) within group (order by ${schema.timings.ms}))::int`,
    })
    .from(schema.timings)
    .where(gte(schema.timings.at, new Date(now.getTime() - days * 86_400_000)))
    .groupBy(day, schema.timings.op)
    .orderBy(desc(day), schema.timings.op);
}

export async function recentAlerts(limit = 20) {
  return db.select().from(schema.alerts).orderBy(desc(schema.alerts.createdAt)).limit(limit);
}

/** Today's tokens against the server-wide budget, and the month's estimated spend against its limit, projected. */
export async function spendView(now = new Date()) {
  const [tokens, month] = await Promise.all([tokensUsedToday(), monthSpend(now)]);
  return {
    tokensToday: tokens,
    globalBudget: globalDailyBudget(),
    monthUsd: month.usd,
    unpricedTokens: month.unpricedTokens,
    projectedUsd: projectMonth(month.usd, now),
    monthlyBudget: monthlyUsdBudget(),
  };
}

export async function monitoringView(view: (typeof ERROR_VIEWS)[number] = 'open', now = new Date()) {
  const [errors, steps, byDay, spend, alerts] = await Promise.all([
    errorGroups(view),
    stepTimes(new Date(now.getTime() - 86_400_000)),
    stepTimesByDay(14, now),
    spendView(now),
    recentAlerts(),
  ]);
  return { errors, steps, byDay, spend, alerts, webhook: alertWebhook() !== null };
}
