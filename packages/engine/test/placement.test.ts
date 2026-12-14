import { describe, expect, it } from 'vitest';
import {
  effectiveMastery,
  nextProbe,
  PLACEMENT,
  placedStates,
  placementDone,
  placementEstimates,
  placementPrior,
  placementUpdate,
  type ConceptNode,
  type ItemSummary,
} from '../src/index.js';

// a → b → c (a chain), and d on its own.
const nodes: ConceptNode[] = [
  { id: 'a', name: 'A', prerequisites: [], order: 0 },
  { id: 'b', name: 'B', prerequisites: ['a'], order: 1 },
  { id: 'c', name: 'C', prerequisites: ['b'], order: 2 },
  { id: 'd', name: 'D', prerequisites: [], order: 3 },
];
const items: ItemSummary[] = nodes.flatMap((n) =>
  [-1.8, -0.9, 0, 0.9, 1.8].map((difficulty, i) => ({ id: `${n.id}${i}`, conceptId: n.id, difficulty, optionCount: 4, timesServed: 0 })),
);
const item = (id: string) => items.find((i) => i.id === id)!;

describe('placement prior', () => {
  it('ignores the self-rating by default, and with a level step shifts every mean without changing the spread', () => {
    const plain = placementPrior(nodes);
    expect(placementPrior(nodes, undefined, 5)).toEqual(plain);
    const high = placementPrior(nodes, { levelStep: 0.5 }, 5);
    const low = placementPrior(nodes, { levelStep: 0.5 }, 2);
    high.mean.forEach((m, i) => expect(m - plain.mean[i]!).toBeCloseTo(1));
    low.mean.forEach((m, i) => expect(m - plain.mean[i]!).toBeCloseTo(-0.5));
    expect(high.cov).toEqual(plain.cov);
    expect(placementPrior(nodes, { levelStep: 0.5 }, 3)).toEqual(plain);
    expect(placementPrior(nodes, { levelStep: 0.5 }, 9).mean[0]).toBeCloseTo(plain.mean[0]! + 1);
  });

  it('starts deeper concepts lower and couples a chain more than separate roots', () => {
    const b = placementPrior(nodes);
    const e = placementEstimates(b);
    expect(e.a!.ability).toBeCloseTo(PLACEMENT.rootMean);
    expect(e.c!.ability).toBeCloseTo(PLACEMENT.rootMean - 2 * PLACEMENT.depthStep);
    const i = (id: string) => b.ids.indexOf(id);
    const corr = (x: string, y: string) => b.cov[i(x)]![i(y)]! / Math.sqrt(b.cov[i(x)]![i(x)]! * b.cov[i(y)]![i(y)]!);
    expect(corr('a', 'b')).toBeGreaterThan(corr('a', 'd'));
    expect(corr('a', 'b')).toBeGreaterThan(corr('a', 'c'));
  });
});

describe('placementUpdate', () => {
  it('a correct answer on a deep concept raises its prerequisites; a wrong answer on a root lowers its dependents', () => {
    const b = placementPrior(nodes);
    const up = placementEstimates(placementUpdate(b, item('c2'), true));
    const before = placementEstimates(b);
    expect(up.c!.ability).toBeGreaterThan(before.c!.ability);
    expect(up.a!.ability).toBeGreaterThan(before.a!.ability);
    expect(up.c!.sd).toBeLessThan(before.c!.sd);

    const down = placementEstimates(placementUpdate(b, item('a2'), false));
    expect(down.b!.ability).toBeLessThan(before.b!.ability);
    expect(down.c!.ability).toBeLessThan(before.c!.ability);
  });

  it('is pure and records the answer', () => {
    const b = placementPrior(nodes);
    const snapshot = JSON.stringify(b);
    const next = placementUpdate(b, item('a2'), true);
    expect(JSON.stringify(b)).toBe(snapshot);
    expect(next.answers).toEqual([{ conceptId: 'a', itemId: 'a2', correct: true, difficulty: expect.any(Number), optionCount: expect.any(Number) }]);
    expect(JSON.parse(JSON.stringify(next))).toEqual(next);
  });
});

describe('nextProbe', () => {
  it('never repeats an item and stops at the budget', () => {
    let b = placementPrior(nodes);
    const seen = new Set<string>();
    for (;;) {
      const p = nextProbe(b, items, nodes, { minGain: 0 });
      if (!p) break;
      expect(seen.has(p.item.id)).toBe(false);
      seen.add(p.item.id);
      b = placementUpdate(b, p.item, seen.size % 2 === 0);
    }
    expect(b.answers).toHaveLength(PLACEMENT.maxQuestions);
    expect(placementDone(b)).toBe(true);
  });

  it('prefers the chain, where one answer informs several concepts, and says so', () => {
    const p = nextProbe(placementPrior(nodes), items, nodes)!;
    expect(['a', 'b', 'c']).toContain(p.conceptId);
    expect(p.why).toMatch(/also tells us about/);
  });

  it('stops early after the minimum once no question is worth asking', () => {
    let b = placementPrior(nodes);
    for (let k = 0; k < PLACEMENT.minQuestions; k++) b = placementUpdate(b, items[k]!, false);
    expect(nextProbe(b, items, nodes, { minGain: 1e9 })).toBeNull();
    expect(nextProbe(b, items, nodes, { minGain: 0 })).not.toBeNull();
  });
});

describe('placedStates', () => {
  it('starts mastery where placement left it, with answer counts on probed concepts', () => {
    let b = placementPrior(nodes);
    for (const id of ['c3', 'c4', 'b3', 'a4']) b = placementUpdate(b, item(id), true);
    for (const id of ['d1', 'd0']) b = placementUpdate(b, item(id), false);
    const s = placedStates(b);
    expect(s.c!.attempts).toBe(2);
    expect(s.c!.correct).toBe(2);
    expect(s.d!.attempts).toBe(2);
    expect(effectiveMastery(s.a!)).toBeGreaterThan(effectiveMastery(s.d!));
    expect(s.a!.pKnown).toBeCloseTo(placementEstimates(b).a!.mastery, 5);
  });
});
