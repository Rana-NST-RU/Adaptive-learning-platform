// When the hourly monitor raises an alert (Phase J observability). Pure: the
// monitor gathers a snapshot from the database and this decides. Each alert's
// key stops it repeating; keys with a day or month in them fire once in it.

export interface Snapshot {
  now: Date;
  /** Errors first seen, or reopened, recently. */
  errors: Array<{ fingerprint: string; source: string; name: string; message: string; route: string | null; count: number; since: Date; reopened: boolean }>;
  /** Agent runs in the last hour. */
  agents: Array<{ agent: string; runs: number; failed: number }>;
  /** Learner-step times in the last hour. */
  steps: Array<{ op: string; n: number; p95Ms: number }>;
  tokensToday: number;
  globalBudget: number | null;
  monthUsd: number;
  monthlyUsdBudget: number | null;
  staleJobs: number;
}

export interface Thresholds {
  /** Share of an agent's runs in the hour that failed. */
  agentFailure: number;
  /** Fewest runs in the hour before the failure share counts. */
  agentMinRuns: number;
  /** 95th-percentile step time, in ms. */
  stepP95Ms: number;
  /** Fewest steps in the hour before the p95 counts. */
  stepMinCount: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { agentFailure: 0.25, agentMinRuns: 4, stepP95Ms: 1500, stepMinCount: 20 };

/** Thresholds from the environment (`ALP_ALERT_*`), falling back to the defaults. */
export function thresholdsFrom(env: Record<string, string | undefined>): Thresholds {
  const num = (name: string, d: number, ok: (v: number) => boolean) => {
    const v = Number(env[name]);
    return env[name] !== undefined && env[name] !== '' && Number.isFinite(v) && ok(v) ? v : d;
  };
  return {
    agentFailure: num('ALP_ALERT_AGENT_FAILURE', DEFAULT_THRESHOLDS.agentFailure, (v) => v > 0 && v <= 1),
    agentMinRuns: DEFAULT_THRESHOLDS.agentMinRuns,
    stepP95Ms: num('ALP_ALERT_STEP_P95_MS', DEFAULT_THRESHOLDS.stepP95Ms, (v) => v > 0),
    stepMinCount: DEFAULT_THRESHOLDS.stepMinCount,
  };
}

export interface Alert {
  key: string;
  severity: 'warning' | 'critical';
  message: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function evaluate(s: Snapshot, t: Thresholds = DEFAULT_THRESHOLDS): Alert[] {
  const out: Alert[] = [];
  const day = s.now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);

  for (const e of s.errors) {
    out.push({
      key: `error:${e.fingerprint}:${e.since.toISOString()}`,
      severity: 'warning',
      message: `${e.reopened ? 'Error back after being resolved' : 'New error'} (${e.source}${e.route ? `, ${e.route}` : ''}): ${e.name}: ${e.message} (${e.count}×)`,
    });
  }
  for (const a of s.agents) {
    if (a.runs >= t.agentMinRuns && a.failed / a.runs >= t.agentFailure)
      out.push({
        key: `agent-failures:${a.agent}`,
        severity: a.failed === a.runs ? 'critical' : 'warning',
        message: `${a.agent}: ${a.failed} of ${a.runs} runs failed in the last hour (${pct(a.failed / a.runs)})`,
      });
  }
  for (const st of s.steps) {
    if (st.n >= t.stepMinCount && st.p95Ms > t.stepP95Ms)
      out.push({
        key: `slow-steps:${st.op}`,
        severity: st.p95Ms > 2 * t.stepP95Ms ? 'critical' : 'warning',
        message: `Slow learner steps (${st.op}): 95% took up to ${st.p95Ms} ms in the last hour (limit ${t.stepP95Ms} ms, ${st.n} steps)`,
      });
  }
  const budget = (used: number, cap: number | null, what: string, period: string, fmt: (n: number) => string) => {
    if (cap === null || cap <= 0) return;
    const share = used / cap;
    const level = share >= 1 ? 100 : share >= 0.8 ? 80 : 0;
    if (level)
      out.push({
        key: `budget-${what}:${level}:${period}`,
        severity: level === 100 ? 'critical' : 'warning',
        message:
          what === 'tokens'
            ? `${pct(share)} of today's AI token budget used (${fmt(used)} of ${fmt(cap)})${level === 100 ? ': the assistants are paused until midnight' : ''}`
            : `${pct(share)} of this month's AI spend limit used (${fmt(used)} of ${fmt(cap)})`,
      });
  };
  budget(s.tokensToday, s.globalBudget, 'tokens', day, (n) => n.toLocaleString('en'));
  budget(s.monthUsd, s.monthlyUsdBudget, 'usd', month, (n) => `$${n.toFixed(2)}`);
  if (s.staleJobs > 0)
    out.push({
      key: 'jobs-stale',
      severity: 'warning',
      message: `${s.staleJobs} background job(s) stuck running past their lease (see Jobs in the admin console)`,
    });
  return out;
}

/** The month's spend so far, projected to the end of the month at the same daily rate. */
export function projectMonth(spent: number, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsed = Math.max((now.getTime() - start) / 86_400_000, 1);
  return (spent / elapsed) * ((end - start) / 86_400_000);
}
