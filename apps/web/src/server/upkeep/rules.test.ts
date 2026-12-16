import { describe, expect, it } from 'vitest';
import { eloPredict } from '@alp/engine';
import { faultOf, faultText, MIN_LEARNERS, type FirstAnswer, type UpkeepItem } from './rules';

const options = ['a', 'b', 'c', 'd'].map((id) => ({ id, text: `Option ${id}` }));
const item = (o: Partial<UpkeepItem> = {}): UpkeepItem => ({ options, answer: 'a', difficulty: 0, timesServed: 100, reviewed: false, ...o });
const times = (n: number, response: string, knew: number | ((i: number) => number)): FirstAnswer[] =>
  Array.from({ length: n }, (_, i) => ({ response, correct: response === 'a', knew: typeof knew === 'number' ? knew : knew(i) }));
const spread = (centre: number) => (i: number) => centre + ((i % 5) - 2) * 0.05;

/** Seeded uniform numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Learners answering one question whose true key is `key`, served near 72% success; marked against 'a'. */
function simulate(r: () => number, n: number, key: string): FirstAnswer[] {
  return Array.from({ length: n }, () => {
    const ability = (r() + r() + r() - 1.5) * 1.6;
    const knows = r() < eloPredict(ability, -0.8);
    const response = knows ? key : options[Math.floor(r() * 4)]!.id;
    const knew = Math.min(0.99, Math.max(0.01, 1 / (1 + Math.exp(-ability)) + (r() - 0.5) * 0.3));
    return { response, correct: response === 'a', knew };
  });
}

describe('item upkeep rules', () => {
  it('judges nothing before enough learners have answered', () => {
    expect(faultOf(item({ difficulty: 5 }), times(MIN_LEARNERS - 1, 'b', 0.9))).toBeNull();
    expect(faultOf(item(), times(MIN_LEARNERS, 'b', 0.9))).toMatchObject({ kind: 'wrong_key', picked: MIN_LEARNERS, key: 0 });
  });

  it('tells a wrong key from a popular misconception by who chooses it', () => {
    const strong = [...times(25, 'b', spread(0.7)), ...times(8, 'a', spread(0.4))];
    const fault = faultOf(item(), strong)!;
    expect(fault).toEqual({ kind: 'wrong_key', option: 'Option b', picked: 25, key: 8 });
    expect(faultText(fault)).toContain('25 learners chose “Option b” and 8 the marked answer');
    expect(faultOf(item(), [...times(25, 'b', spread(0.3)), ...times(8, 'a', spread(0.6))])).toBeNull();
    // Slightly ahead is not enough.
    expect(faultOf(item(), [...times(18, 'b', spread(0.5)), ...times(15, 'a', spread(0.5))])).toBeNull();
  });

  it('finds a question the stronger learners get wrong', () => {
    const answers = [...times(20, 'a', spread(0.3)), ...times(8, 'b', spread(0.7)), ...times(8, 'c', spread(0.7))];
    expect(faultOf(item(), answers)?.kind).toBe('misfit');
    expect(faultOf(item({ options: [] }), answers)?.kind).toBe('misfit'); // typed answers too
    expect(faultOf(item(), [...times(20, 'a', spread(0.7)), ...times(16, 'b', spread(0.3))])).toBeNull();
  });

  it('finds far too easy and too hard questions, unless a person vouched for them', () => {
    const answers = [...times(20, 'a', spread(0.6)), ...times(12, 'b', spread(0.4))];
    expect(faultOf(item({ difficulty: -3.1 }), answers)?.kind).toBe('too_easy');
    expect(faultOf(item({ difficulty: 3.1 }), answers)?.kind).toBe('too_hard');
    expect(faultOf(item({ difficulty: 2.9 }), answers)).toBeNull();
    expect(faultOf(item({ difficulty: 3.1, reviewed: true }), answers)).toBeNull();
    expect(faultOf(item({ difficulty: 3.1, timesServed: MIN_LEARNERS - 1 }), answers)).toBeNull();
  });

  it('rarely accuses a healthy question even when checked again and again, and catches wrong keys', () => {
    const r = rng(2026);
    const RUNS = 400;
    let accused = 0;
    let caught = 0;
    for (let k = 0; k < RUNS; k++) {
      const healthy = simulate(r, 120, 'a');
      if (Array.from({ length: 10 }, (_, d) => healthy.slice(0, 30 + d * 10)).some((a) => faultOf(item(), a))) accused++;
      if (faultOf(item(), simulate(r, 60, 'b'))) caught++;
    }
    expect(accused / RUNS).toBeLessThan(0.01);
    expect(caught / RUNS).toBeGreaterThan(0.95);
  });
});
