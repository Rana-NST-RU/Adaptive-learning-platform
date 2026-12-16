// Stored eval runs (Phase J, docs/ARCHITECTURE.md §4.24). CI posts reports to
// /api/evals/reports and `npm run eval:record` stores local ones. Each new run
// is judged against its history (drift.ts); new alerts are emailed to admins.

import 'server-only';
import { and, desc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { escapeHtml, type Email } from '../reminders/email';
import { sendMail } from '../reminders/mail';
import { appUrl } from '../reminders/send';
import { DRIFT, judgeRun, lastNormal, modelsOf, openAlerts, partialReason, setupKey, whatChanged, type EvalAlert, type EvalReport } from './drift';

const R = schema.evalRuns;
/** Older reports (a first import) are stored and judged, but not emailed about. */
const EMAIL_WITHIN_HOURS = 48;

export interface RecordedRun {
  suite: string;
  startedAt: string;
  status: 'stored' | 'already stored';
  partial: string | null;
  alerts: EvalAlert[];
  /** The missed gates and drift that the run before didn't already have: what gets emailed. */
  newAlerts: EvalAlert[];
  context: string | null;
}

async function recordOne(r: EvalReport): Promise<RecordedRun> {
  const startedAt = new Date(r.startedAt);
  const setup = setupKey(r.config);
  const partial = partialReason(r);
  const models = modelsOf(r);
  const past = partial
    ? []
    : await db
        .select({ metrics: R.metrics, alerts: R.alerts, acceptedAt: R.acceptedAt, commit: R.commit, engine: R.engine, models: R.models })
        .from(R)
        .where(and(eq(R.suite, r.suite), eq(R.setup, setup), isNull(R.partial), lt(R.startedAt, startedAt)))
        .orderBy(desc(R.startedAt))
        .limit(DRIFT.window * 3); // room for runs whose metric alerted
  const alerts = partial
    ? []
    : judgeRun(
        r.metrics,
        past.map((p) => ({ metrics: p.metrics, alerts: p.alerts, accepted: p.acceptedAt !== null })),
        models.length > 0,
      );
  const stored = await db
    .insert(R)
    .values({
      suite: r.suite,
      setup,
      startedAt,
      finishedAt: new Date(r.finishedAt),
      commit: r.run?.commit ?? null,
      branch: r.run?.branch ?? null,
      dirty: r.run?.dirty ?? false,
      engine: r.run?.engine ?? null,
      models,
      partial,
      ci: r.run?.ci ?? false,
      config: r.config,
      metrics: r.metrics,
      detail: { tables: r.tables ?? [], failures: r.failures ?? [], notes: r.notes ?? [] },
      alerts,
    })
    .onConflictDoNothing()
    .returning({ id: R.id });
  const base = { suite: r.suite, startedAt: r.startedAt, partial };
  if (!stored.length) return { ...base, status: 'already stored', alerts: [], newAlerts: [], context: null };
  const known = new Set(past[0]?.alerts.map((a) => `${a.kind}:${a.metric}`));
  return {
    ...base,
    status: 'stored',
    alerts,
    newAlerts: alerts.filter((a) => a.kind !== 'watch' && !known.has(`${a.kind}:${a.metric}`)),
    context: alerts.length ? whatChanged({ commit: r.run?.commit ?? null, engine: r.run?.engine ?? null, models }, lastNormal(alerts, past)) : null,
  };
}

/** Store reports (each once, oldest first) and email admins about alerts the run before didn't have. */
export async function recordEvalReports(reports: EvalReport[], now = new Date()): Promise<{ runs: RecordedRun[]; emailed: number }> {
  const runs: RecordedRun[] = [];
  for (const r of [...reports].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) runs.push(await recordOne(r));
  const recent = now.getTime() - EMAIL_WITHIN_HOURS * 3_600_000;
  const news = runs.filter((r) => r.newAlerts.length && new Date(r.startedAt).getTime() >= recent);
  let emailed = 0;
  if (news.length) {
    const admins = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.role, 'admin'), isNotNull(schema.users.emailVerifiedAt)));
    const mail = alertEmail(news, appUrl());
    for (const a of admins) if ((await sendMail(a.email, mail)).ok) emailed++;
  }
  return { runs, emailed };
}

export function alertEmail(runs: RecordedRun[], base: string): Email {
  const url = `${base.replace(/\/+$/, '')}/admin/evals`;
  const suites = [...new Set(runs.map((r) => r.suite))];
  const n = runs.reduce((k, r) => k + r.newAlerts.length, 0);
  const label = (a: EvalAlert) => `${a.kind === 'gate' ? 'Missed gate' : 'Drift'}: ${a.message}`;
  return {
    subject: `${n} new eval alert${n === 1 ? '' : 's'}: ${suites.join(', ')}`,
    text: [...runs.flatMap((r) => [r.suite, ...r.newAlerts.map((a) => `  • ${label(a)}`), `  ${r.context}`, '']), `Charts and history: ${url}`].join('\n'),
    html: `${runs
      .map(
        (r) =>
          `<p><strong>${escapeHtml(r.suite)}</strong></p><ul>${r.newAlerts.map((a) => `<li>${escapeHtml(label(a))}</li>`).join('')}</ul><p>${escapeHtml(r.context ?? '')}</p>`,
      )
      .join('')}<p><a href="${escapeHtml(url)}">Charts and history</a></p>`,
    headers: {},
  };
}

/** The latest complete run of each suite (a partial one if that's all there is), for the console's list. */
export async function latestEvalRuns() {
  const rows = await db
    .selectDistinctOn([R.suite], {
      id: R.id,
      suite: R.suite,
      startedAt: R.startedAt,
      commit: R.commit,
      dirty: R.dirty,
      models: R.models,
      partial: R.partial,
      metrics: R.metrics,
      alerts: R.alerts,
      acceptedAt: R.acceptedAt,
    })
    .from(R)
    .orderBy(R.suite, desc(isNull(R.partial)), desc(R.startedAt));
  return rows.map(({ metrics, ...r }) => {
    const gated = metrics.filter((m) => m.threshold && m.gate !== false);
    return { ...r, gates: gated.length, passed: gated.filter((m) => m.pass).length, open: openAlerts(r) };
  });
}

export const HISTORY_SHOWN = 60;

/** One suite's recent runs, newest first. */
export async function evalHistory(suite: string) {
  return db
    .select({
      id: R.id,
      setup: R.setup,
      startedAt: R.startedAt,
      commit: R.commit,
      branch: R.branch,
      dirty: R.dirty,
      engine: R.engine,
      models: R.models,
      partial: R.partial,
      ci: R.ci,
      metrics: R.metrics,
      alerts: R.alerts,
      acceptedAt: R.acceptedAt,
    })
    .from(R)
    .where(eq(R.suite, suite))
    .orderBy(desc(R.startedAt))
    .limit(HISTORY_SHOWN);
}

/**
 * Accept a run's numbers as the new normal: later runs are compared with it and
 * what follows, not with what came before. Only for drift (a missed gate stays
 * a missed gate), and only on the latest run of its setup.
 */
export async function acceptEvalRun(admin: CurrentUser, id: string, now = new Date()) {
  if (admin.role !== 'admin') throw new HttpError(403, 'Admins only');
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(R).where(eq(R.id, id)).for('update');
    if (!run) throw new HttpError(404, 'Eval run not found');
    if (run.acceptedAt) throw new HttpError(409, 'Already accepted');
    const drifted = run.alerts.filter((a) => a.kind === 'drift').map((a) => a.metric);
    if (!drifted.length) throw new HttpError(409, 'This run has no drift to accept');
    const [latest] = await tx
      .select({ id: R.id })
      .from(R)
      .where(and(eq(R.suite, run.suite), eq(R.setup, run.setup), isNull(R.partial)))
      .orderBy(desc(R.startedAt))
      .limit(1);
    if (latest!.id !== id) throw new HttpError(409, 'A newer run exists: accept that one instead');
    await tx.update(R).set({ acceptedAt: now, acceptedBy: admin.id }).where(eq(R.id, id));
    await tx.insert(schema.adminActions).values({ adminId: admin.id, action: 'accept_eval', target: id, detail: { suite: run.suite, metrics: drifted } });
  });
}
