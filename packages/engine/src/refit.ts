// ─────────────────────────────────────────────────────────────────────────────
// Offline refit of the engine's constants from real answer logs
// (docs/ARCHITECTURE.md §4.23). Three groups, each scored the way the engine
// uses them, by how well they predict the next answer before seeing it:
//
//   placement  rootMean, depthStep, generalSd, conceptSd, levelStep
//              → the belief's prediction for each placement question
//   bkt        learn, slip → P(known) over each learner's run on a concept
//   ability    starting offset and scale, learning step → the Elo prediction
//              over the same runs (fitted together: EVALS §1 showed the start
//              and the step trade off against each other)
//
// Learners are split once, by a hash of their id: constants are fitted on about
// 70% and judged on the rest. A proposal is adopted only with enough held-out
// answers, a gain whose 95% interval (resampling learners) is above zero and
// big enough to matter, calibration no worse, and no constant stuck at its
// limit. Nothing here changes a constant: a person edits it, re-runs the
// simulator, and migrates stored states (§4.21).
//
// Pure and deterministic. The app (server/refit) and evals supply the logs.
// ─────────────────────────────────────────────────────────────────────────────

import { bktPredict, bktUpdate, DEFAULT_BKT, guessFor } from './bkt.js';
import { ELO_TUNING, eloUpdate } from './elo.js';
import { PLACEMENT, placementPredict, placementPrior, placementUpdate, type PlacementAnswer, type PlacementBelief } from './placement.js';
import { START_ABILITY, startAbility } from './update.js';
import type { ConceptNode } from './types.js';

/** One finished or running placement, with each question as it was when answered. */
export interface PlacementLog {
  learner: string;
  nodes: ConceptNode[];
  level: number | null;
  answers: Required<PlacementAnswer>[];
}

/** One learner's practice answers on one concept, in order, from its first. */
export interface PracticeLog {
  learner: string;
  /** P(known) before the first answer. */
  pKnown: number;
  /** Ability before the first answer, or, when nothing but a prior set it, that prior (the start is then refitted). */
  start: { ability: number } | { prior: number };
  /** Answers already behind the starting state (placement questions on this concept). */
  earlier: number;
  answers: Array<{ correct: boolean; difficulty: number; optionCount: number; hintsUsed: number }>;
}

export interface RefitLogs {
  placements: PlacementLog[];
  practice: PracticeLog[];
}

export type GroupName = 'placement' | 'bkt' | 'ability';
type Params = Record<string, number>;
/** Predicted P(correct) and outcome of one answer. */
type Scored = { p: number; y: boolean };

interface Group<L extends { learner: string }> {
  name: GroupName;
  current: Params;
  /** Search limits; the width also scales the pull towards the current value. */
  limits: Record<string, [number, number]>;
  predict: (log: L, p: Params, cache: Map<string, unknown>) => Scored[];
}

const placementGroup: Group<PlacementLog> = {
  name: 'placement',
  current: {
    rootMean: PLACEMENT.rootMean,
    depthStep: PLACEMENT.depthStep,
    generalSd: PLACEMENT.generalSd,
    conceptSd: PLACEMENT.conceptSd,
    levelStep: PLACEMENT.levelStep,
  },
  limits: { rootMean: [-2, 3], depthStep: [0, 2], generalSd: [0.3, 3.5], conceptSd: [0.2, 2.5], levelStep: [0, 1.5] },
  predict(log, p, cache) {
    // The prior depends only on the graph and the rating: built once per course and level.
    const key = `${log.nodes.map((n) => n.id).join()}|${log.level}`;
    let b = cache.get(key) as PlacementBelief | undefined;
    if (!b) cache.set(key, (b = placementPrior(log.nodes, p, log.level)));
    return log.answers.map((a) => {
      const item = { id: a.itemId, conceptId: a.conceptId, difficulty: a.difficulty, optionCount: a.optionCount, timesServed: 0 };
      const scored = { p: placementPredict(b!, item, p), y: a.correct };
      b = placementUpdate(b!, item, a.correct, p);
      return scored;
    });
  },
};

const bktGroup: Group<PracticeLog> = {
  name: 'bkt',
  current: { learn: DEFAULT_BKT.learn, slip: DEFAULT_BKT.slip },
  limits: { learn: [0.005, 0.5], slip: [0.01, 0.4] },
  predict(log, p) {
    let known = log.pKnown;
    return log.answers.map((a) => {
      const params = { learn: p.learn!, slip: p.slip!, guess: guessFor(a.optionCount) };
      const scored = { p: bktPredict(known, params), y: a.correct };
      known = bktUpdate(known, a.correct, params, a.hintsUsed);
      return scored;
    });
  },
};

const abilityGroup: Group<PracticeLog> = {
  name: 'ability',
  current: { startOffset: START_ABILITY.offset, startScale: START_ABILITY.scale, learningStep: ELO_TUNING.learningStep },
  limits: { startOffset: [-2, 3], startScale: [0, 1.5], learningStep: [0, ELO_TUNING.learningStepMax] },
  predict(log, p) {
    let ability = 'prior' in log.start ? startAbility(log.start.prior, { offset: p.startOffset!, scale: p.startScale! }) : log.start.ability;
    let tracking = { trend: 0, velocity: 0 };
    return log.answers.map((a, i) => {
      const u = eloUpdate(ability, a.difficulty, a.correct, log.earlier + i, 0, guessFor(a.optionCount), tracking, p.learningStep);
      ability = u.ability;
      tracking = { trend: u.trend, velocity: u.velocity };
      return { p: u.expected, y: a.correct };
    });
  },
};

export interface RefitOptions {
  /** Share of learners held out. */
  holdout?: number;
  minTrainLearners?: number;
  minHoldoutLearners?: number;
  minHoldoutAnswers?: number;
  /** Smallest drop in held-out log loss worth a migration, as a share of the current loss. */
  minGain?: number;
  /** Largest acceptable rise in held-out calibration error. */
  maxEceRise?: number;
}
export const REFIT: Required<RefitOptions> = {
  holdout: 0.3,
  minTrainLearners: 100,
  minHoldoutLearners: 50,
  minHoldoutAnswers: 500,
  minGain: 0.005,
  maxEceRise: 0.005,
};
const BOOTSTRAPS = 1000;

export interface Score {
  logLoss: number;
  ece: number;
}

export interface GroupRefit {
  group: GroupName;
  current: Params;
  proposed: Params;
  train: { learners: number; answers: number };
  holdout: { learners: number; answers: number };
  /** Held-out scores; null without held-out answers. */
  before: Score | null;
  after: Score | null;
  /** Drop in held-out log loss per answer, and its 95% interval. */
  gain: number;
  interval: [number, number];
  adopt: boolean;
  /** Why not, when not. */
  reasons: string[];
}

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  // Final mix: ids differing only at the end must still spread.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/** Whether a learner is held out: fixed by their id, so every refit judges on the same people. */
export const isHeldOut = (learner: string, share = REFIT.holdout) => hash(learner) / 2 ** 32 < share;

const loss = ({ p, y }: Scored) => -Math.log(Math.min(1 - 1e-6, Math.max(1e-6, y ? p : 1 - p)));

function score(xs: Scored[]): Score | null {
  if (!xs.length) return null;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  for (const x of xs) {
    const b = bins[Math.min(9, Math.floor(x.p * 10))]!;
    b.n++;
    b.p += x.p;
    b.y += Number(x.y);
  }
  return {
    logLoss: xs.reduce((s, x) => s + loss(x), 0) / xs.length,
    ece: bins.reduce((s, b) => s + Math.abs(b.p - b.y), 0) / xs.length,
  };
}

/** Minimise by trying each constant a step either way, halving the steps when none helps. */
function search(f: (p: Params) => number, start: Params, limits: Group<never>['limits']): Params {
  let best = { ...start };
  let value = f(best);
  const keys = Object.keys(start);
  for (let step = 1 / 8; step >= 1 / 512;) {
    let moved = false;
    for (const k of keys) {
      const [lo, hi] = limits[k]!;
      for (const dir of [1, -1]) {
        const next = { ...best, [k]: Math.min(hi, Math.max(lo, best[k]! + dir * step * (hi - lo))) };
        if (next[k] === best[k]) continue;
        const v = f(next);
        if (v < value - 1e-9) {
          best = next;
          value = v;
          moved = true;
          break;
        }
      }
    }
    if (!moved) step /= 2;
  }
  return best;
}

function refitGroup<L extends { learner: string }>(g: Group<L>, logs: L[], o: Required<RefitOptions>): GroupRefit {
  const used = logs.filter((l) => (l as unknown as { answers: unknown[] }).answers.length > 0);
  const run = (xs: L[], p: Params) => {
    const cache = new Map<string, unknown>();
    return xs.map((l) => ({ learner: l.learner, scored: g.predict(l, p, cache) }));
  };
  const train = used.filter((l) => !isHeldOut(l.learner, o.holdout));
  const held = used.filter((l) => isHeldOut(l.learner, o.holdout));
  const size = (xs: L[]) => ({
    learners: new Set(xs.map((l) => l.learner)).size,
    answers: xs.reduce((s, l) => s + (l as unknown as { answers: unknown[] }).answers.length, 0),
  });

  // A weak pull towards today's value, worth about one answer, settles constants the data says nothing about.
  const pull = (p: Params) => Object.keys(p).reduce((s, k) => s + ((p[k]! - g.current[k]!) / ((g.limits[k]![1] - g.limits[k]![0]) / 4)) ** 2, 0);
  const objective = (p: Params) => run(train, p).reduce((s, l) => s + l.scored.reduce((t, x) => t + loss(x), 0), 0) + pull(p);
  const fitted = train.length ? search(objective, g.current, g.limits) : g.current;
  const proposed = Object.fromEntries(Object.entries(fitted).map(([k, v]) => [k, Number(v.toFixed(3))]));

  const a = run(held, g.current);
  const b = run(held, proposed);
  const before = score(a.flatMap((l) => l.scored));
  const after = score(b.flatMap((l) => l.scored));
  // Per learner, because one person's answers are not independent.
  const byLearner = new Map<string, { gain: number; n: number }>();
  a.forEach((l, i) => {
    const x = byLearner.get(l.learner) ?? { gain: 0, n: 0 };
    l.scored.forEach((s, j) => (x.gain += loss(s) - loss(b[i]!.scored[j]!)));
    x.n += l.scored.length;
    byLearner.set(l.learner, x);
  });
  const people = [...byLearner.values()];
  let seed = 2026;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const resampled = people.length
    ? Array.from({ length: BOOTSTRAPS }, () => {
        let gain = 0;
        let n = 0;
        for (let i = 0; i < people.length; i++) {
          const x = people[Math.floor(random() * people.length)]!;
          gain += x.gain;
          n += x.n;
        }
        return gain / n;
      }).sort((x, y) => x - y)
    : [0];
  const interval: [number, number] = [resampled[Math.floor(resampled.length * 0.025)]!, resampled[Math.floor(resampled.length * 0.975)]!];
  const gain = before && after ? before.logLoss - after.logLoss : 0;

  const [t, h] = [size(train), size(held)];
  const reasons: string[] = [];
  if (t.learners < o.minTrainLearners || h.learners < o.minHoldoutLearners || h.answers < o.minHoldoutAnswers) {
    reasons.push(
      `not enough data: needs ${o.minTrainLearners} learners to fit on, and ${o.minHoldoutLearners} held-out learners with ${o.minHoldoutAnswers} answers`,
    );
  }
  if (before && after) {
    if (gain < o.minGain * before.logLoss) reasons.push(`the held-out gain is under ${o.minGain * 100}% of the loss`);
    if (interval[0] <= 0) reasons.push('the held-out gain could be chance (its 95% interval reaches zero)');
    if (after.ece > before.ece + o.maxEceRise) reasons.push('held-out calibration gets worse');
  }
  for (const [k, v] of Object.entries(proposed)) {
    if (v !== g.current[k] && g.limits[k]!.some((l) => Math.abs(l - v) < 1e-9))
      reasons.push(`${k} ran to its limit, so the model doesn’t describe these answers`);
  }
  return { group: g.name, current: g.current, proposed, train: t, holdout: h, before, after, gain, interval, adopt: reasons.length === 0, reasons };
}

/** Refit every group on the logs and judge each on held-out learners. */
export function refit(logs: RefitLogs, options: RefitOptions = {}): GroupRefit[] {
  const o = { ...REFIT, ...options };
  return [refitGroup(placementGroup, logs.placements, o), refitGroup(bktGroup, logs.practice, o), refitGroup(abilityGroup, logs.practice, o)];
}

/** The result as text, with what to do next when something is worth adopting. */
export function formatRefit(results: GroupRefit[]): string {
  const n = (x: number) => String(Number(x.toFixed(4)));
  const where: Record<GroupName, string> = {
    placement: 'PLACEMENT (packages/engine/src/placement.ts)',
    bkt: 'DEFAULT_BKT (packages/engine/src/bkt.ts)',
    ability: 'START_ABILITY (update.ts) and ELO_TUNING.learningStep (elo.ts; new courses also take courses.learning_step’s default)',
  };
  const lines = results.flatMap((r) => [
    `${r.group}: ${r.adopt ? 'ADOPT' : 'KEEP today’s values'}`,
    `  fitted on ${r.train.learners} learners (${r.train.answers} answers), judged on ${r.holdout.learners} others (${r.holdout.answers} answers)`,
    ...Object.keys(r.current).map((k) => `  ${k}: ${n(r.current[k]!)} → ${n(r.proposed[k]!)}`),
    ...(r.before && r.after
      ? [
          `  held-out log loss ${n(r.before.logLoss)} → ${n(r.after.logLoss)} (gain ${n(r.gain)}, 95% ${n(r.interval[0])} to ${n(r.interval[1])}); calibration error ${n(r.before.ece)} → ${n(r.after.ece)}`,
        ]
      : []),
    ...r.reasons.map((x) => `  - ${x}`),
    ...(r.adopt ? [`  edit ${where[r.group]}`] : []),
    '',
  ]);
  if (results.some((r) => r.adopt)) {
    lines.push(
      'To adopt: edit the constants, run eval:sim and eval:placement, update the pinned stamp, then engine:migrate (dry run first; ARCHITECTURE §4.21).',
    );
  } else lines.push('Nothing to adopt.');
  return lines.join('\n');
}
