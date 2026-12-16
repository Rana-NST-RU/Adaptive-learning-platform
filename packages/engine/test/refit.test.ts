import { describe, expect, it } from 'vitest';
import {
  eloPredict,
  formatRefit,
  guessFor,
  isHeldOut,
  newConceptState,
  placementPredict,
  placementPrior,
  placementUpdate,
  refit,
  startAbility,
  START_ABILITY,
  type ConceptNode,
  type PlacementLog,
  type PracticeLog,
} from '../src/index.js';

function rng(seed: number) {
  const u = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { u, normal: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}

const node = (id: string, prerequisites: string[] = [], order = 0): ConceptNode => ({ id, name: id, prerequisites, order }) as ConceptNode;
const nodes = [node('a', [], 0), node('b', ['a'], 1), node('c', ['a'], 2), node('d', ['b', 'c'], 3), node('e', ['d'], 4)];

/** Learners whose placement answers follow the engine's own model with the given constants. */
function placements(n: number, truth: Parameters<typeof placementPrior>[1], seed = 1): PlacementLog[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const level = 2 + Math.floor(r.u() * 4);
    let b = placementPrior(nodes, truth, level);
    const answers = Array.from({ length: 8 }, (_, k) => {
      const item = { id: `i${k}`, conceptId: nodes[k % 5]!.id, difficulty: (r.u() - 0.5) * 3, optionCount: 4, timesServed: 0 };
      // Sampling each answer from the belief's own prediction is sampling from the model.
      const correct = r.u() < placementPredict(b, item, truth);
      b = placementUpdate(b, item, correct, truth);
      return { conceptId: item.conceptId, itemId: item.id, correct, difficulty: item.difficulty, optionCount: 4 };
    });
    return { learner: `p${i}`, nodes, level, answers };
  });
}

/** BKT learners: known from the start with P(known), learning at `learn`, slipping at `slip`. */
function bktRuns(n: number, learn: number, slip: number, seed = 2): PracticeLog[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    let known = r.u() < 0.25;
    const answers = Array.from({ length: 10 }, () => {
      const correct = r.u() < (known ? 1 - slip : guessFor(4));
      known ||= r.u() < learn;
      return { correct, difficulty: 0, optionCount: 4, hintsUsed: 0 };
    });
    return { learner: `k${i}`, pKnown: 0.25, start: { prior: 0.25 }, earlier: 0, answers };
  });
}

/** Learners whose true ability starts at `offset` + 0.5·logit(prior) and grows by `step` per answer. */
function abilityRuns(n: number, offset: number, step: number, seed = 3): PracticeLog[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const prior = [0.15, 0.25, 0.4][i % 3]!;
    let theta = offset + 0.5 * Math.log(prior / (1 - prior)) + 0.4 * r.normal();
    const answers = Array.from({ length: 10 }, () => {
      const difficulty = (r.u() - 0.5) * 2;
      const correct = r.u() < eloPredict(theta, difficulty, guessFor(4));
      theta += step;
      return { correct, difficulty, optionCount: 4, hintsUsed: 0 };
    });
    return { learner: `t${i}`, pKnown: prior, start: { prior }, earlier: 0, answers };
  });
}

const by = (xs: ReturnType<typeof refit>, g: string) => xs.find((x) => x.group === g)!;

// Each refit takes a second or two; leave room for a slow CI machine.
describe('refit', { timeout: 60_000 }, () => {
  it('finds the constants behind placement answers, and adopts them on held-out learners', () => {
    const r = by(refit({ placements: placements(900, { rootMean: 1.6, levelStep: 0.6 }), practice: [] }), 'placement');
    expect(r.adopt, r.reasons.join()).toBe(true);
    expect(Math.abs(r.proposed.rootMean! - 1.6)).toBeLessThan(0.4);
    expect(Math.abs(r.proposed.levelStep! - 0.6)).toBeLessThan(0.25);
    expect(r.after!.logLoss).toBeLessThan(r.before!.logLoss);
    expect(r.interval[0]).toBeGreaterThan(0);
    expect(r.train.learners + r.holdout.learners).toBe(900);
  });

  it('finds BKT’s learning and slip rates', () => {
    const r = by(refit({ placements: [], practice: bktRuns(1500, 0.3, 0.2) }), 'bkt');
    expect(r.adopt, r.reasons.join()).toBe(true);
    expect(Math.abs(r.proposed.learn! - 0.3)).toBeLessThan(0.07);
    expect(Math.abs(r.proposed.slip! - 0.2)).toBeLessThan(0.05);
  });

  it('finds a starting ability that is too low', () => {
    const r = by(refit({ placements: [], practice: abilityRuns(900, 1.2, 0.07) }), 'ability');
    expect(r.adopt, r.reasons.join()).toBe(true);
    const start = (p: number) => startAbility(p, { offset: r.proposed.startOffset!, scale: r.proposed.startScale! });
    for (const p of [0.15, 0.25, 0.4]) expect(Math.abs(start(p) - (1.2 + 0.5 * Math.log(p / (1 - p))))).toBeLessThan(0.35);
  });

  it('keeps today’s constants when the answers already follow them', () => {
    const r = refit({ placements: placements(900, undefined), practice: bktRuns(900, 0.1, 0.1) });
    expect(by(r, 'placement').adopt).toBe(false);
    expect(by(r, 'bkt').adopt).toBe(false);
  });

  it('never adopts on little data, however good it looks, or on none', () => {
    const little = by(refit({ placements: placements(80, { rootMean: 2.5 }), practice: [] }), 'placement');
    expect(little.adopt).toBe(false);
    expect(little.reasons[0]).toMatch(/^not enough data/);
    const none = refit({ placements: [], practice: [] });
    expect(none.every((r) => !r.adopt && r.before === null)).toBe(true);
    expect(none.map((r) => r.proposed)).toEqual(none.map((r) => r.current));
    expect(formatRefit(none)).toContain('Nothing to adopt.');
  });

  it('needs each safeguard on its own: people to fit on, people to judge on, and a gain beyond chance', () => {
    const good = placements(300, { rootMean: 1.6, levelStep: 0.6 });
    const reasons = (o: Parameters<typeof refit>[1], logs = good) => by(refit({ placements: logs, practice: [] }, o), 'placement').reasons;
    expect(reasons({})).toEqual([]);
    expect(reasons({ minTrainLearners: 290 })).toEqual([expect.stringMatching(/^not enough data/)]);
    expect(reasons({ minHoldoutLearners: 290 })).toEqual([expect.stringMatching(/^not enough data/)]);
    expect(reasons({ minHoldoutAnswers: 8000 })).toEqual([expect.stringMatching(/^not enough data/)]);
    // Answers that already follow today's constants, with the size-of-gain rule switched off.
    expect(reasons({ minGain: -1 }, placements(300, undefined)).join()).toContain('could be chance');
  });

  it('refuses a constant that ran to its limit', () => {
    // Nobody ever gets better or worse and everyone answers at random: no slip rate within limits fits.
    const r = rng(9);
    const practice = bktRuns(900, 0.1, 0.1).map((l) => ({ ...l, pKnown: 0.95, answers: l.answers.map((a) => ({ ...a, correct: r.u() < 0.25 })) }));
    const b = by(refit({ placements: [], practice }), 'bkt');
    expect(b.adopt).toBe(false);
    expect(b.reasons.join()).toContain('ran to its limit');
  });

  it('holds out whole learners, always the same ones, at about the asked share', () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `learner-${i}`);
    const share = ids.filter((id) => isHeldOut(id)).length / ids.length;
    expect(share).toBeGreaterThan(0.27);
    expect(share).toBeLessThan(0.33);
    const logs = { placements: placements(300, { rootMean: 1.6 }), practice: [] };
    expect(refit(logs)).toEqual(refit(logs));
  });

  it('names the starting ability without moving it', () => {
    expect(START_ABILITY).toEqual({ offset: 0, scale: 0.5 });
    expect(newConceptState('x', 0.15).ability).toBe(Math.log(0.15 / 0.85) * 0.5);
  });
});
