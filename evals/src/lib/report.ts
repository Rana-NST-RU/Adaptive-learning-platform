// Eval reports: every suite produces metrics with thresholds. Gated metrics
// decide the exit code (CI fails on a regression); ungated ones are reported
// so they can be watched before they are trusted. Output goes to
// evals/reports/<suite>.json and .md (the .md is meant for PR descriptions),
// and a stamped copy goes to evals/reports/history/, which later runs don't
// overwrite; `npm run eval:record` stores those (docs/ARCHITECTURE.md §4.24).

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineStamp } from '@alp/engine';
import { metricValue } from '../../../apps/web/src/lib/format';

export interface Metric {
  name: string;
  value: number;
  /** Pass condition, e.g. ['>=', 0.85]. Omit for report-only metrics. */
  threshold?: ['>=' | '<=', number];
  /** Gated metrics fail the run when they miss their threshold. Default true when a threshold exists. */
  gate?: boolean;
  /** Aspirational target from docs/EVALS.md, shown next to the gate but never failing the run. */
  target?: ['>=' | '<=', number];
  /** How to print the value. */
  format?: 'pct' | 'num' | 'int' | 'usd';
  note?: string;
  /** How many cases a share is over: one case flipping must not look like drift. */
  n?: number;
}

/** What produced a report, so a change in the numbers can be traced to a commit, the engine or the model. */
export interface RunStamp {
  commit: string | null;
  branch: string | null;
  /** Tracked files had uncommitted changes. */
  dirty: boolean;
  engine: string;
  models: string[];
  /** Why the run doesn't cover the whole suite, or null. Partial runs are stored but never judged. */
  partial: string | null;
  ci: boolean;
}

export interface Report {
  run: RunStamp;
  suite: string;
  startedAt: string;
  finishedAt: string;
  config: Record<string, unknown>;
  metrics: Array<Metric & { pass: boolean | null }>;
  tables?: Array<{ title: string; header: string[]; rows: Array<Array<string | number>> }>;
  failures?: Array<Record<string, unknown>>;
  notes?: string[];
}

export const REPORT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../reports');

export const fmt = metricValue;

function judge(m: Metric): boolean | null {
  if (!m.threshold) return null;
  if (!Number.isFinite(m.value)) return false;
  const [op, t] = m.threshold;
  return op === '>=' ? m.value >= t : m.value <= t;
}

function git(...args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: path.dirname(REPORT_DIR), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

function stamp(r: Pick<Report, 'config' | 'notes'>): RunStamp {
  const { model, judge, models } = r.config as { model?: string; judge?: string; models?: Record<string, string> };
  const narrowed = ['EVAL_ONLY', 'EVAL_LIMIT'].filter((k) => process.env[k]);
  return {
    commit: process.env.GITHUB_SHA || git('rev-parse', 'HEAD'),
    branch: process.env.GITHUB_REF_NAME || git('rev-parse', '--abbrev-ref', 'HEAD'),
    dirty: git('status', '--porcelain', '--untracked-files=no') !== null,
    engine: engineStamp(),
    models: [...new Set([model, judge, ...Object.values(models ?? {})].filter((m): m is string => !!m))].sort(),
    partial: r.notes?.find((n) => n.startsWith('Stopped early')) ?? (narrowed.length ? `${narrowed.join(' and ')} set` : null),
    ci: !!process.env.CI,
  };
}

export function finish(r: Omit<Report, 'run' | 'metrics' | 'finishedAt'> & { metrics: Metric[] }): never {
  const metrics = r.metrics.map((m) => ({ ...m, pass: judge(m) }));
  const report: Report = { ...r, run: stamp(r), metrics, finishedAt: new Date().toISOString() };
  const failedGates = metrics.filter((m) => m.pass === false && m.gate !== false);

  const md: string[] = [
    `## Eval: ${r.suite}`,
    '',
    `| Metric | Value | Gate | Status | Target | Meets target |`,
    `|---|---|---|---|---|---|`,
    ...metrics.map((m) => {
      const th = m.threshold ? `${m.threshold[0]} ${fmt(m.threshold[1], m.format)}` : '—';
      const status = m.pass === null ? 'report' : m.pass ? '✅ pass' : m.gate === false ? '⚠️ below (not gated)' : '❌ FAIL';
      const tg = m.target ? `${m.target[0]} ${fmt(m.target[1], m.format)}` : '—';
      const meets = m.target ? (judge({ ...m, threshold: m.target }) ? '✅' : '❌ not yet') : '—';
      return `| ${m.name}${m.note ? ` (${m.note})` : ''} | ${fmt(m.value, m.format)} | ${th} | ${status} | ${tg} | ${meets} |`;
    }),
  ];
  for (const t of r.tables ?? []) {
    md.push('', `### ${t.title}`, '', `| ${t.header.join(' | ')} |`, `|${t.header.map(() => '---').join('|')}|`, ...t.rows.map((row) => `| ${row.join(' | ')} |`));
  }
  if (r.failures?.length) {
    md.push('', `### Failing cases (${r.failures.length})`, '', ...r.failures.slice(0, 25).map((f) => `- \`${JSON.stringify(f).slice(0, 300)}\``));
  }
  if (r.notes?.length) md.push('', '### Notes', '', ...r.notes.map((n) => `- ${n}`));
  md.push('', `Config: \`${JSON.stringify(r.config)}\``);

  const history = path.join(REPORT_DIR, 'history');
  mkdirSync(history, { recursive: true });
  const json = JSON.stringify(report, null, 2);
  writeFileSync(path.join(REPORT_DIR, `${r.suite}.json`), json);
  writeFileSync(path.join(history, `${r.suite}-${r.startedAt.replace(/[:.]/g, '-')}.json`), json);
  writeFileSync(path.join(REPORT_DIR, `${r.suite}.md`), md.join('\n') + '\n');
  console.log(md.join('\n'));
  console.log(`\nReport: evals/reports/${r.suite}.{json,md}`);
  if (failedGates.length) {
    console.error(`\n${failedGates.length} gated metric(s) failed: ${failedGates.map((m) => m.name).join(', ')}`);
    process.exit(1);
  }
  process.exit(0);
}
