// Eval drift rules (Phase J): what counts as a missed gate, as drift, and as noise.
import { describe, expect, it } from 'vitest';
import { judgeRun, lastNormal, median, openAlerts, partialReason, setupKey, whatChanged, type EvalMetric, type EvalReport, type PastRun } from './drift';

const metric = (value: number | null, o: Partial<EvalMetric> = {}): EvalMetric => {
  const m = { name: 'caught', value, threshold: ['>=', 0.5] as ['>=', number], format: 'pct' as const, ...o };
  return { pass: value !== null && (m.threshold[0] as string) === '>=' ? value >= m.threshold[1] : value !== null && value <= m.threshold[1], ...m };
};
const past = (values: Array<number | null>, o: Partial<EvalMetric> = {}): PastRun[] =>
  values.map((v) => ({ metrics: [metric(v, o)], alerts: [], accepted: false }));
const judge = (ms: EvalMetric[], p: PastRun[]) => judgeRun(ms, p, false);
const kinds = (m: EvalMetric, p: PastRun[], noisy = false) => judgeRun([m], p, noisy).map((a) => a.kind);

describe('judgeRun', () => {
  it('reports a missed gate without any history, and an unmeasured one', () => {
    expect(judge([metric(0.4)], [])).toEqual([{ kind: 'gate', metric: 'caught', message: 'caught: 40.0%, gate is at least 50.0%' }]);
    expect(judge([metric(null)], [])[0]!.message).toBe('caught: not measured (gate: at least 50.0%)');
    expect(kinds(metric(0.4, { gate: false }), [])).toEqual([]);
  });

  it('finds drift beyond the margin while the gate still passes', () => {
    const [a] = judge([metric(0.8)], past([0.95, 0.95, 0.95]));
    expect(a).toMatchObject({ kind: 'drift', baseline: 0.95, message: 'caught: 80.0%, usually 95.0% (allowed change 5.0%)' });
    expect(a!.margin).toBeCloseTo(0.05, 9);
    expect(kinds(metric(0.9), past([0.95, 0.95, 0.95]))).toEqual([]); // exactly the margin
    expect(kinds(metric(0.8), past([0.95, 0.95]))).toEqual([]); // too little history
  });

  it('alerts only in the wrong direction, and never on report-only metrics', () => {
    expect(kinds(metric(1), past([0.8, 0.8, 0.8]))).toEqual([]);
    const low = { threshold: ['<=', 0.5] as ['<=', number] };
    expect(kinds(metric(0.3, low), past([0.1, 0.1, 0.1], low))).toEqual(['drift']);
    expect(kinds(metric(0, low), past([0.3, 0.3, 0.3], low))).toEqual([]);
    const free = { threshold: undefined, pass: null };
    expect(
      kinds(
        { name: 'x', value: 0, format: 'pct', ...free },
        [1, 1, 1].map((v) => ({ metrics: [{ name: 'x', value: v, ...free }], alerts: [], accepted: false })),
      ),
    ).toEqual([]);
  });

  it('does not call one flipped case, sampling noise or a jumpy metric drift', () => {
    expect(kinds(metric(7 / 8, { n: 8 }), past([1, 1, 1]))).toEqual([]);
    expect(kinds(metric(6 / 8, { n: 8 }), past([1, 1, 1]))).toEqual(['drift']);
    expect(kinds(metric(0.72, { n: 80 }), past([0.8, 0.8, 0.8]))).toEqual([]); // 2 standard errors = 9 points
    expect(kinds(metric(0.69, { n: 80 }), past([0.8, 0.8, 0.8]))).toEqual(['drift']);
    expect(kinds(metric(0.7), past([0.7, 0.8, 0.9, 0.8, 0.95]))).toEqual([]); // spread of its own history
  });

  it('waits for a second bad run when a model is involved', () => {
    const normal = past([0.95, 0.95, 0.95, 0.95]);
    const off = (kind: 'watch' | 'drift'): PastRun => ({ metrics: [metric(0.7)], alerts: [{ kind, metric: 'caught', message: '' }], accepted: false });
    expect(kinds(metric(0.7), normal, true)).toEqual(['watch']);
    expect(kinds(metric(0.7), [off('watch'), ...normal], true)).toEqual(['drift']); // the first drop doesn't widen the margin
    expect(kinds(metric(0.7), [off('drift'), off('watch'), ...normal], true)).toEqual(['drift']);
    expect(kinds(metric(0.95), [off('watch'), ...normal], true)).toEqual([]);
    // A blip that came to nothing counts as ordinary spread, and the next one starts over.
    expect(kinds(metric(0.6), [...past([0.95]), off('watch'), ...normal], true)).toEqual(['watch']);
    expect(kinds(metric(0.8), [...past([0.95]), off('watch'), ...normal], true)).toEqual([]);
    expect(kinds(metric(0.4), normal, true)).toEqual(['gate']); // gates never wait
    // A change on a level just accepted starts over too.
    expect(kinds(metric(0.55), [{ ...off('drift'), accepted: true }, ...normal], true)).toEqual(['watch']);
  });

  it('scales the margin of other numbers with their size', () => {
    const num = { format: 'num' as const, threshold: ['>=', 1] as ['>=', number] };
    expect(kinds(metric(3.7, num), past([4, 4, 4], num))).toEqual([]);
    expect(kinds(metric(3.5, num), past([4, 4, 4], num))).toEqual(['drift']);
  });

  it('keeps alerting while a drop stays, instead of making it the baseline', () => {
    const dropped: PastRun = { metrics: [metric(0.8)], alerts: [{ kind: 'drift', metric: 'caught', message: '' }], accepted: false };
    const history = [...Array<PastRun>(10).fill(dropped), ...past([0.95, 0.95, 0.95])];
    expect(judge([metric(0.8)], history)[0]).toMatchObject({ kind: 'drift', baseline: 0.95 });
  });

  it('starts a new baseline at an accepted run', () => {
    const accepted: PastRun = { metrics: [metric(0.8)], alerts: [{ kind: 'drift', metric: 'caught', message: '' }], accepted: true };
    const history = [accepted, ...past([0.95, 0.95, 0.95])];
    expect(kinds(metric(0.8), history)).toEqual([]);
    expect(judge([metric(0.7)], history)[0]).toMatchObject({ kind: 'drift', baseline: 0.8 });
  });

  it('uses a long window, so a slow slide is caught', () => {
    const slide = Array.from({ length: 20 }, (_, i) => 0.9 + Math.min(i, 8) * 0.01); // newest first
    expect(median(slide)).toBeCloseTo(0.98, 9);
    expect(kinds(metric(0.89), past(slide))).toEqual(['drift']);
  });
});

describe('comparing runs', () => {
  it('ignores the model and spend cap but not the cases', () => {
    const config = { cases: 10, seed: 1, model: 'a', judge: 'b', maxUsd: 1 };
    expect(setupKey(config)).toBe(setupKey({ seed: 1, cases: 10, model: 'other', judge: 'c', maxUsd: 3 }));
    expect(setupKey(config)).not.toBe(setupKey({ ...config, cases: 9 }));
  });

  it('recognises partial runs, stamped or not', () => {
    const r = { config: {}, metrics: [], suite: 'x', startedAt: '', finishedAt: '' } as EvalReport;
    expect(partialReason(r)).toBeNull();
    expect(partialReason({ ...r, config: { only: ['a'] } })).toBe('only some cases');
    expect(partialReason({ ...r, config: { only: 'all' } })).toBeNull();
    expect(partialReason({ ...r, metrics: [metric(null)] })).toBe('only some cases');
    const run = { commit: null, branch: null, dirty: false, engine: '1.x', models: [], partial: null, ci: true };
    expect(partialReason({ ...r, run, metrics: [metric(null)] })).toBeNull(); // a stamped full run that measured nothing is a real failure
    expect(partialReason({ ...r, notes: ['Stopped early: quota. Metrics cover…'] })).toMatch(/^Stopped early/);
  });

  it('points at the provider only when nothing of ours changed', () => {
    const p = { commit: 'aaaaaaaaaa', engine: '1.x', models: ['m'] };
    expect(whatChanged(p, p)).toMatch(/provider’s side/);
    expect(whatChanged({ ...p, commit: 'bbbbbbbbbb' }, p)).toBe('Changed since the last normal run: the code (aaaaaaa → bbbbbbb).');
    expect(whatChanged({ ...p, models: ['n'] }, p)).toContain('the model (m → n)');
    expect(whatChanged({ ...p, models: [] }, { ...p, models: [] })).not.toMatch(/provider/);
  });

  it('looks for changes since the last run that was normal, not since the first bad one', () => {
    const bad = { id: 2, alerts: [{ kind: 'watch' as const, metric: 'a', message: '' }] };
    const good = { id: 1, alerts: [{ kind: 'drift' as const, metric: 'other', message: '' }] };
    expect(lastNormal([{ kind: 'drift', metric: 'a', message: '' }], [bad, good])?.id).toBe(1);
    expect(lastNormal([{ kind: 'drift', metric: 'a', message: '' }], [bad])).toBeNull();
  });

  it('keeps a missed gate open even when the run is accepted', () => {
    const alerts = [
      { kind: 'gate' as const, metric: 'a', message: '' },
      { kind: 'drift' as const, metric: 'b', message: '' },
      { kind: 'watch' as const, metric: 'c', message: '' },
    ];
    expect(openAlerts({ alerts, acceptedAt: null })).toHaveLength(2);
    expect(openAlerts({ alerts, acceptedAt: new Date() }).map((a) => a.metric)).toEqual(['a']);
  });
});
