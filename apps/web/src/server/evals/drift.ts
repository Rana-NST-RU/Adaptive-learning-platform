// Judging one eval run against its history (Phase J, docs/ARCHITECTURE.md
// §4.24). Pure: no database, no clock. Three kinds of alert:
//   gate:  a gated metric missed its threshold (or couldn't be measured);
//   drift: a metric with a threshold or target moved the wrong way by more
//          than its margin from the median of recent comparable runs;
//   watch: the first such move in a suite that calls a model. One run in
//          twenty or so does that by chance, so it only becomes drift (and an
//          email) if the next run does it too.
// Report-only metrics are charted, never judged: they have no "wrong way".

import { stableJson } from '@alp/engine';
import { z } from 'zod';
import { metricValue } from '../../lib/format';

export const DRIFT = {
  /** Earlier comparable runs needed before drift is judged (one is enough once a person has accepted it as the new normal). */
  minRuns: 3,
  /** The baseline is the median of at most this many recent runs: long, so a slow slide doesn't drag it along. */
  window: 20,
  /** A share must move at least this far (5 points). */
  shareMargin: 0.05,
  /** Any other number must move by this share of its baseline, and at least `numberFloor`. */
  relativeMargin: 0.1,
  numberFloor: 0.02,
  /** Shares over few cases: one case flipping is never drift; more than 1.5 cases may be. */
  caseMargin: 1.5,
  /** And past ordinary noise: this many standard deviations, of sampling and of the earlier runs. */
  noise: 2,
} as const;

const bound = z.tuple([z.enum(['>=', '<=']), z.number()]);
const text = z.string().max(500);

export const metricSchema = z.object({
  name: z.string().min(1).max(200),
  /** Null when a run had no cases to measure (NaN in JSON). */
  value: z.number().nullable(),
  threshold: bound.optional(),
  gate: z.boolean().optional(),
  target: bound.optional(),
  format: z.enum(['pct', 'num', 'int', 'usd']).optional(),
  note: text.optional(),
  n: z.number().int().nonnegative().optional(),
  pass: z.boolean().nullable(),
});

/** A report as evals/src/lib/report.ts writes it. `run` is missing from reports written before Phase J. */
export const reportSchema = z.object({
  suite: z.string().regex(/^[a-z0-9-]{1,60}$/),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  run: z
    .object({
      commit: z.string().max(64).nullable(),
      branch: z.string().max(200).nullable(),
      dirty: z.boolean(),
      engine: z.string().max(40),
      models: z.array(z.string().max(100)).max(10),
      partial: text.nullable(),
      ci: z.boolean(),
    })
    .optional(),
  config: z.record(z.string(), z.unknown()),
  metrics: z.array(metricSchema).max(100),
  tables: z.array(z.unknown()).max(50).optional(),
  failures: z.array(z.unknown()).max(2000).optional(),
  notes: z.array(z.string().max(5000)).max(50).optional(),
});

export type EvalMetric = z.infer<typeof metricSchema>;
export type EvalReport = z.infer<typeof reportSchema>;

export interface EvalAlert {
  kind: 'gate' | 'drift' | 'watch';
  metric: string;
  message: string;
  /** Drift and watch: what it was compared with. */
  baseline?: number;
  margin?: number;
}

/** What drift is judged on: an earlier run of the same suite and setup. */
export interface PastRun {
  metrics: EvalMetric[];
  alerts: EvalAlert[];
  /** An admin accepted this run's numbers as the new normal. */
  accepted: boolean;
}

/** Settings that may change without making two runs incomparable: what we want to see the effect of, and spend caps. */
const NOT_SETUP = new Set(['model', 'judge', 'models', 'maxUsd', 'prior']);

/** Runs are compared only when they measured the same thing: the same cases, seeds and sizes. */
export function setupKey(config: Record<string, unknown>): string {
  return stableJson(Object.fromEntries(Object.entries(config).filter(([k, v]) => !NOT_SETUP.has(k) && v !== undefined)));
}

/** Model ids of a report: from its stamp, or from the config of an unstamped one. */
export function modelsOf(r: EvalReport): string[] {
  if (r.run) return r.run.models;
  const { model, judge, models } = r.config as { model?: unknown; judge?: unknown; models?: unknown };
  const all = [model, judge, ...(models && typeof models === 'object' ? Object.values(models) : [])];
  return [...new Set(all.filter((m): m is string => typeof m === 'string'))].sort();
}

/** Why a report doesn't cover its whole suite, or null. */
export function partialReason(r: EvalReport): string | null {
  if (r.run) return r.run.partial;
  const stopped = r.notes?.find((n) => n.startsWith('Stopped early'));
  if (stopped) return stopped;
  // Old reports don't all say they were narrowed, but a gate with nothing to measure gives it away.
  return Array.isArray(r.config.only) || r.metrics.some((m) => m.threshold && m.value === null) ? 'only some cases' : null;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** How far a metric may move from `baseline` before it counts as drift. */
export function driftMargin(m: EvalMetric, baseline: number, past: number[]): number {
  const spread = DRIFT.noise * sd(past);
  if (m.format !== 'pct') return Math.max(Math.abs(baseline) * DRIFT.relativeMargin, DRIFT.numberFloor, spread);
  const cases = m.n ? DRIFT.caseMargin / m.n : 0;
  const p = Math.min(Math.max(baseline, 0), 1);
  const sampling = m.n ? DRIFT.noise * Math.sqrt((p * (1 - p)) / m.n) : 0;
  return Math.max(DRIFT.shareMargin, cases, sampling, spread);
}

/**
 * The alerts for one complete run. `past` holds earlier complete runs with the
 * same setup, newest first. Runs older than the last accepted one are ignored,
 * and so is a metric's value in any run where that metric alerted, so a drop
 * that stays doesn't quietly become the baseline. A watch that came to nothing
 * was ordinary noise and does count. `noisy` runs call a model, so drift needs
 * two in a row; the other suites give the same numbers for the same code.
 */
export function judgeRun(metrics: EvalMetric[], past: PastRun[], noisy: boolean): EvalAlert[] {
  const cut = past.findIndex((r) => r.accepted);
  const usable = cut < 0 ? past : past.slice(0, cut + 1);
  const alerts: EvalAlert[] = [];
  for (const m of metrics) {
    const show = (v: number | null) => metricValue(v, m.format);
    if (m.threshold && m.gate !== false && m.pass === false) {
      const gate = `${m.threshold[0] === '>=' ? 'at least' : 'at most'} ${show(m.threshold[1])}`;
      alerts.push({
        kind: 'gate',
        metric: m.name,
        message: m.value === null ? `${m.name}: not measured (gate: ${gate})` : `${m.name}: ${show(m.value)}, gate is ${gate}`,
      });
      continue;
    }
    const direction = m.threshold?.[0] ?? m.target?.[0];
    if (!direction || m.value === null) continue;
    const kindIn = (r: PastRun | undefined) => r?.alerts.find((a) => a.metric === m.name)?.kind;
    const values = usable
      .filter((r, i) => r.accepted || !kindIn(r) || (kindIn(r) === 'watch' && i > 0 && kindIn(usable[i - 1]) !== 'drift'))
      .flatMap((r) => r.metrics.find((x) => x.name === m.name)?.value ?? [])
      .slice(0, DRIFT.window);
    if (values.length < (cut < 0 ? DRIFT.minRuns : 1)) continue;
    const baseline = median(values);
    const margin = driftMargin(m, baseline, values);
    const worse = direction === '>=' ? baseline - m.value : m.value - baseline;
    if (worse > margin + 1e-9) {
      const before = usable[0]?.accepted ? undefined : kindIn(usable[0]);
      alerts.push({
        kind: noisy && !before ? 'watch' : 'drift',
        metric: m.name,
        message: `${m.name}: ${show(m.value)}, usually ${show(baseline)} (allowed change ${show(margin)})`,
        baseline,
        margin,
      });
    }
  }
  return alerts;
}

export interface Provenance {
  commit: string | null;
  engine: string | null;
  models: string[];
}

/** The newest earlier run where none of these alerts' metrics was off: what to look for changes since. `past` is newest first. */
export function lastNormal<T extends { alerts: EvalAlert[] }>(alerts: EvalAlert[], past: T[]): T | null {
  const off = new Set(alerts.map((a) => a.metric));
  return past.find((r) => !r.alerts.some((a) => off.has(a.metric))) ?? null;
}

/** What changed on our side since a run: if nothing did, the provider is the suspect. */
export function whatChanged(now: Provenance, before: Provenance | null): string {
  if (!before) return 'No earlier normal run to compare with.';
  const changed = [
    ...(now.models.join() !== before.models.join() ? [`the model (${before.models.join(', ') || 'none'} → ${now.models.join(', ') || 'none'})`] : []),
    ...(now.engine !== before.engine ? [`the engine (${before.engine ?? 'unknown'} → ${now.engine ?? 'unknown'})`] : []),
    ...(now.commit !== before.commit ? [`the code (${before.commit?.slice(0, 7) ?? 'unknown'} → ${now.commit?.slice(0, 7) ?? 'unknown'})`] : []),
  ];
  if (changed.length) return `Changed since the last normal run: ${changed.join(', ')}.`;
  return now.models.length
    ? 'Same code, engine and model id as the last normal run, so this is either chance or a change on the model provider’s side.'
    : 'Same code and engine as the last normal run.';
}

/** Alerts needing someone: missed gates always, drift until the run is accepted, a watch not yet. */
export function openAlerts(run: { alerts: EvalAlert[]; acceptedAt: Date | null }): EvalAlert[] {
  return run.alerts.filter((a) => a.kind === 'gate' || (a.kind === 'drift' && !run.acceptedAt));
}
