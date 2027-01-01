// When the hourly monitor raises alerts (Phase J observability).
import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS, evaluate, projectMonth, thresholdsFrom, type Snapshot } from './rules';

const now = new Date('2027-03-10T12:00:00Z');
const quiet: Snapshot = { now, errors: [], agents: [], steps: [], tokensToday: 0, globalBudget: null, monthUsd: 0, monthlyUsdBudget: null, staleJobs: 0 };
const keys = (s: Partial<Snapshot>) => evaluate({ ...quiet, ...s }).map((a) => a.key);

describe('evaluate', () => {
  it('raises nothing when all is well', () => {
    expect(evaluate(quiet)).toEqual([]);
    expect(keys({ globalBudget: 1000, tokensToday: 799, monthlyUsdBudget: 10, monthUsd: 7.99 })).toEqual([]);
  });

  it('raises new and reopened errors, once per occurrence', () => {
    const since = new Date('2027-03-10T11:30:00Z');
    const [a, b] = evaluate({
      ...quiet,
      errors: [
        {
          fingerprint: 'f1',
          source: 'server',
          name: 'TypeError',
          message: 'x is undefined',
          route: '/api/sessions/:id/answer',
          count: 3,
          since,
          reopened: false,
        },
        { fingerprint: 'f2', source: 'client', name: 'Error', message: 'y', route: null, count: 1, since, reopened: true },
      ],
    });
    expect(a).toEqual({
      key: `error:f1:${since.toISOString()}`,
      severity: 'warning',
      message: 'New error (server, /api/sessions/:id/answer): TypeError: x is undefined (3×)',
    });
    expect(b!.message).toBe('Error back after being resolved (client): Error: y (1×)');
  });

  it('raises agent failures only with enough runs, critical when all failed', () => {
    expect(keys({ agents: [{ agent: 'tutor', runs: 3, failed: 3 }] })).toEqual([]);
    expect(keys({ agents: [{ agent: 'tutor', runs: 4, failed: 0 }] })).toEqual([]);
    const [warn] = evaluate({ ...quiet, agents: [{ agent: 'tutor', runs: 4, failed: 1 }] });
    expect(warn).toMatchObject({ key: 'agent-failures:tutor', severity: 'warning', message: 'tutor: 1 of 4 runs failed in the last hour (25%)' });
    expect(evaluate({ ...quiet, agents: [{ agent: 'grader', runs: 5, failed: 5 }] })[0]!.severity).toBe('critical');
  });

  it('raises slow steps only with enough steps, critical past twice the limit', () => {
    expect(keys({ steps: [{ op: 'next', n: 19, p95Ms: 9000 }] })).toEqual([]);
    expect(keys({ steps: [{ op: 'next', n: 20, p95Ms: 1500 }] })).toEqual([]);
    expect(evaluate({ ...quiet, steps: [{ op: 'next', n: 20, p95Ms: 1501 }] })[0]).toMatchObject({ key: 'slow-steps:next', severity: 'warning' });
    expect(evaluate({ ...quiet, steps: [{ op: 'answer:rule', n: 50, p95Ms: 3001 }] })[0]!.severity).toBe('critical');
  });

  it('raises budgets at 80% and 100%, keyed by day or month', () => {
    const [t80] = evaluate({ ...quiet, globalBudget: 1000, tokensToday: 800 });
    expect(t80).toEqual({ key: 'budget-tokens:80:2027-03-10', severity: 'warning', message: "80% of today's AI token budget used (800 of 1,000)" });
    const [t100] = evaluate({ ...quiet, globalBudget: 1000, tokensToday: 1200 });
    expect(t100!.key).toBe('budget-tokens:100:2027-03-10');
    expect(t100!.severity).toBe('critical');
    expect(t100!.message).toContain('paused until midnight');
    const [u] = evaluate({ ...quiet, monthlyUsdBudget: 20, monthUsd: 16.5 });
    expect(u).toEqual({ key: 'budget-usd:80:2027-03', severity: 'warning', message: "83% of this month's AI spend limit used ($16.50 of $20.00)" });
    expect(keys({ monthlyUsdBudget: 20, monthUsd: 20 })).toEqual(['budget-usd:100:2027-03']);
  });

  it('raises stuck jobs', () => {
    expect(keys({ staleJobs: 2 })).toEqual(['jobs-stale']);
  });

  it('respects other thresholds', () => {
    expect(evaluate({ ...quiet, steps: [{ op: 'next', n: 20, p95Ms: 900 }] }, { ...DEFAULT_THRESHOLDS, stepP95Ms: 800 })).toHaveLength(1);
  });
});

describe('thresholdsFrom', () => {
  it('reads valid settings and ignores bad ones', () => {
    expect(thresholdsFrom({})).toEqual(DEFAULT_THRESHOLDS);
    expect(thresholdsFrom({ ALP_ALERT_AGENT_FAILURE: '0.5', ALP_ALERT_STEP_P95_MS: '800' })).toMatchObject({ agentFailure: 0.5, stepP95Ms: 800 });
    expect(thresholdsFrom({ ALP_ALERT_AGENT_FAILURE: '2', ALP_ALERT_STEP_P95_MS: 'fast' })).toEqual(DEFAULT_THRESHOLDS);
    expect(thresholdsFrom({ ALP_ALERT_AGENT_FAILURE: '', ALP_ALERT_STEP_P95_MS: '0' })).toEqual(DEFAULT_THRESHOLDS);
  });
});

describe('projectMonth', () => {
  it('projects the daily rate to the whole month', () => {
    expect(projectMonth(10, new Date('2027-03-11T00:00:00Z'))).toBeCloseTo(31, 5);
    expect(projectMonth(3, new Date('2027-02-01T06:00:00Z'))).toBeCloseTo(84, 5); // under a day counts as one
  });
});
