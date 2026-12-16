// ─────────────────────────────────────────────────────────────────────────────
// Graph-aware placement (docs/ARCHITECTURE.md §3, "Graph-aware placement";
// measured by the placement suite, docs/EVALS.md §3).
//
// A new learner's abilities are unknown on every concept, but they are not
// independent: someone who can do a deep concept can usually do what it builds
// on, and someone who fails a basic one usually fails what depends on it. So
// the belief is one multivariate Gaussian over all concept abilities (logits),
// with a prior built from the prerequisite graph:
//
//   root concept:   θ = g + ε                     g ~ N(rootMean, generalSd²)
//   other concepts: θ = mean(θ of prerequisites) − depthStep + ε
//                                                ε ~ N(0, conceptSd²), per concept
//
// Each answer updates the probed concept's marginal exactly (numerical
// quadrature on the logistic-with-guessing likelihood, then moment matching),
// and the Gaussian carries that update to every correlated concept. This is
// assumed-density filtering: one answer on a deep concept moves its whole
// ancestry, which is the "binary search over the topological order" the design
// calls for, done by the numbers rather than by rule.
//
// The next probe is the concept (and the unseen item nearest its estimated
// ability) whose answer is expected to remove the most uncertainty across the
// graph, measured on the probability scale so concepts that are clearly known
// or clearly unknown stop attracting probes.
//
// Ten answers cannot pin down 12–30 concepts, and a 4-option answer is weak
// evidence besides: the suite measures error falling from ~0.32 (today's
// default start) to ~0.17, not to zero. Placement only sets the starting
// point; practice corrects it from there.
//
// Pure and deterministic, like the rest of the engine; the belief is plain
// JSON so it can be stored between questions.
// ─────────────────────────────────────────────────────────────────────────────

import { guessFor } from './bkt.js';
import { topoSort } from './graph.js';
import { newConceptState } from './update.js';
import type { ConceptNode, ConceptState, ItemSummary } from './types.js';

/**
 * Prior and stopping rule. Chosen on the simulated learners (evals, placement
 * suite, seeds 2026, 7 and 99); the prior mean and depth step describe a
 * typical newcomer and are the first things to refit on real placement data.
 */
export const PLACEMENT = {
  /** Mean ability on a root concept (logits; 0.5 ≈ 62% on an average item). */
  rootMean: 0.5,
  /** Each level of depth starts this much lower than its prerequisites. */
  depthStep: 0.6,
  /** Spread of the learner's general level, shared by every concept. */
  generalSd: 1.8,
  /** Spread of each concept around what its prerequisites predict. */
  conceptSd: 0.8,
  /** P(wrong) even when the learner knows the concept well. */
  slip: 0.05,
  /**
   * Self-rating (1 new … 5 expert) shifts the general level by levelStep
   * logits per level away from 3. It shifts the mean only and leaves the
   * spread alone: a five-point rating is too loose a reading to make the
   * belief more certain (narrowing it made placement stop early and answers
   * move it less; EVALS §3, Step 31).
   */
  levelStep: 0,
  minQuestions: 6,
  maxQuestions: 10,
  /** After the minimum, stop once the best question would remove less than this much variance (probability scale, summed). */
  minGain: 0.04,
} as const;

export type PlacementOptions = { [K in keyof typeof PLACEMENT]?: number };

export interface PlacementAnswer {
  conceptId: string;
  itemId: string;
  correct: boolean;
  /** The item as it was when answered, so the belief can be recomputed exactly (engine versioning). Absent in older beliefs. */
  difficulty?: number;
  optionCount?: number;
}

/** Gaussian belief over concept abilities: plain JSON. */
export interface PlacementBelief {
  ids: string[];
  mean: number[];
  /** Covariance matrix, row-major, ids order. */
  cov: number[][];
  answers: PlacementAnswer[];
}

export interface PlacementProbe {
  conceptId: string;
  item: ItemSummary;
  /** Expected reduction in summed probability-scale variance across concepts. */
  score: number;
  why: string;
}

export interface PlacementEstimate {
  /** Posterior mean ability (logits). */
  ability: number;
  /** Posterior SD of the ability (logits). */
  sd: number;
  /** Expected P(correct on an average item, no guessing): E[σ(θ)]. */
  mastery: number;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const opt = (o?: PlacementOptions) => ({ ...PLACEMENT, ...o });

/** Mean of the general level after the self-rating (rootMean without one). */
export function generalLevelMean(o?: PlacementOptions, selfRatedLevel?: number | null): number {
  const p = opt(o);
  if (selfRatedLevel == null) return p.rootMean;
  return p.rootMean + p.levelStep * (Math.min(5, Math.max(1, selfRatedLevel)) - 3);
}

/** Graph-built prior over every concept's ability, shifted by the self-rating when one is given. */
export function placementPrior(nodes: ConceptNode[], o?: PlacementOptions, selfRatedLevel?: number | null): PlacementBelief {
  const p = { ...opt(o), rootMean: generalLevelMean(o, selfRatedLevel) };
  const ids = topoSort(nodes);
  const index = new Map(ids.map((id, i) => [id, i]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const n = ids.length;
  // θ = W·z + μ, with independent latents z = [g, ε_1 … ε_n].
  const W: number[][] = [];
  const mean: number[] = [];
  for (const id of ids) {
    const i = index.get(id)!;
    const prereqs = byId.get(id)!.prerequisites.map((q) => index.get(q)!);
    const w = new Array<number>(n + 1).fill(0);
    if (prereqs.length === 0) {
      w[0] = 1;
      mean[i] = p.rootMean;
    } else {
      for (const q of prereqs) for (let k = 0; k <= n; k++) w[k]! += W[q]![k]! / prereqs.length;
      mean[i] = prereqs.reduce((s, q) => s + mean[q]!, 0) / prereqs.length - p.depthStep;
    }
    w[i + 1] = 1;
    W[i] = w;
  }
  const varZ = [p.generalSd ** 2, ...new Array<number>(n).fill(p.conceptSd ** 2)];
  const cov = W.map((a) => W.map((b) => a.reduce((s, x, k) => s + x * b[k]! * varZ[k]!, 0)));
  return { ids, mean, cov, answers: [] };
}

// 1-D posterior of θ ~ N(m, v) after one answer, by quadrature.
const GRID = 81;
function answerPosterior(m: number, v: number, difficulty: number, guess: number, slip: number) {
  const sd = Math.sqrt(v);
  const out = { p1: 0, m1: 0, v1: 0, m0: 0, v0: 0 };
  let w1 = 0, s1 = 0, q1 = 0, w0 = 0, s0 = 0, q0 = 0, wt = 0;
  for (let k = 0; k < GRID; k++) {
    const z = -6 + (12 * k) / (GRID - 1);
    const x = m + sd * z;
    const prior = Math.exp(-0.5 * z * z);
    const pc = guess + (1 - guess) * (1 - slip) * sigmoid(x - difficulty);
    wt += prior;
    w1 += prior * pc; s1 += prior * pc * x; q1 += prior * pc * x * x;
    w0 += prior * (1 - pc); s0 += prior * (1 - pc) * x; q0 += prior * (1 - pc) * x * x;
  }
  out.p1 = w1 / wt;
  out.m1 = s1 / w1; out.v1 = Math.max(1e-6, q1 / w1 - out.m1 ** 2);
  out.m0 = s0 / w0; out.v0 = Math.max(1e-6, q0 / w0 - out.m0 ** 2);
  return out;
}

/** P(correct) on `item` under the belief, before it is answered. */
export function placementPredict(b: PlacementBelief, item: ItemSummary, o?: PlacementOptions): number {
  const c = b.ids.indexOf(item.conceptId);
  if (c < 0) throw new Error(`placementPredict: unknown concept ${item.conceptId}`);
  return answerPosterior(b.mean[c]!, b.cov[c]![c]!, item.difficulty, guessFor(item.optionCount), opt(o).slip).p1;
}

/** Belief after one answer on `item` (pure: returns a new belief). */
export function placementUpdate(b: PlacementBelief, item: ItemSummary, correct: boolean, o?: PlacementOptions): PlacementBelief {
  const c = b.ids.indexOf(item.conceptId);
  if (c < 0) throw new Error(`placementUpdate: unknown concept ${item.conceptId}`);
  const m = b.mean[c]!;
  const v = b.cov[c]![c]!;
  const post = answerPosterior(m, v, item.difficulty, guessFor(item.optionCount), opt(o).slip);
  const [m2, v2] = correct ? [post.m1, post.v1] : [post.m0, post.v0];
  const col = b.cov.map((row) => row[c]!);
  const mean = b.mean.map((x, j) => x + (col[j]! * (m2 - m)) / v);
  const shrink = (v - v2) / (v * v);
  const cov = b.cov.map((row, i) => row.map((x, j) => x - col[i]! * col[j]! * shrink));
  const answer = { conceptId: item.conceptId, itemId: item.id, correct, difficulty: item.difficulty, optionCount: item.optionCount };
  return { ids: b.ids, mean, cov, answers: [...b.answers, answer] };
}

export function placementEstimates(b: PlacementBelief): Record<string, PlacementEstimate> {
  return Object.fromEntries(
    b.ids.map((id, i) => {
      const m = b.mean[i]!;
      const v = b.cov[i]![i]!;
      // E[σ(θ)] for Gaussian θ, probit approximation (MacKay 1992).
      const mastery = sigmoid(m / Math.sqrt(1 + (Math.PI * v) / 8));
      return [id, { ability: m, sd: Math.sqrt(v), mastery }];
    }),
  );
}

/**
 * The most informative next question, or null when placement is done: the
 * budget is spent, or, after the minimum, no question is worth asking.
 * `items` is the course's item bank; items already asked are skipped.
 */
export function nextProbe(b: PlacementBelief, items: ItemSummary[], nodes: ConceptNode[], o?: PlacementOptions): PlacementProbe | null {
  if (placementDone(b, o)) return null;
  const p = opt(o);
  const asked = new Set(b.answers.map((a) => a.itemId));
  // Probability-scale weight of each concept: σ'(mean)².
  const weight = b.mean.map((m) => (sigmoid(m) * (1 - sigmoid(m))) ** 2);
  let best: PlacementProbe | null = null;
  for (let c = 0; c < b.ids.length; c++) {
    const id = b.ids[c]!;
    const m = b.mean[c]!;
    const v = b.cov[c]![c]!;
    // The concept's most informative unseen item (with guessing, slightly easier than its estimate).
    let item: ItemSummary | null = null;
    let reduction = 0;
    for (const it of items) {
      if (it.conceptId !== id || asked.has(it.id)) continue;
      const post = answerPosterior(m, v, it.difficulty, guessFor(it.optionCount), p.slip);
      const r = (v - (post.p1 * post.v1 + (1 - post.p1) * post.v0)) / (v * v);
      if (!item || r > reduction) {
        item = it;
        reduction = r;
      }
    }
    if (!item) continue;
    let score = 0;
    let informed = 0;
    for (let j = 0; j < b.ids.length; j++) {
      const gain = weight[j]! * b.cov[j]![c]! ** 2 * reduction;
      score += gain;
      if (j !== c && gain > 0.001) informed++;
    }
    if (!best || score > best.score) {
      const name = nodes.find((n) => n.id === id)?.name ?? id;
      best = {
        conceptId: id,
        item,
        score,
        why: informed
          ? `An answer on ${name} also tells us about ${informed} related concept${informed === 1 ? '' : 's'}.`
          : `${name} is still the most uncertain concept.`,
      };
    }
  }
  if (best && b.answers.length >= p.minQuestions && best.score < p.minGain) return null;
  return best;
}

/** True once the question budget is spent (nextProbe can also stop earlier). */
export function placementDone(b: PlacementBelief, o?: PlacementOptions): boolean {
  return b.answers.length >= opt(o).maxQuestions;
}

/**
 * Starting learner states from a finished placement. Ability is the posterior
 * mean; P(known) is the expected mastery, so effectiveMastery (the minimum of
 * the two) starts where placement left it. Probed concepts keep their answer
 * counts, so Elo takes smaller steps there than on concepts only inferred.
 */
export function placedStates(b: PlacementBelief): Record<string, ConceptState> {
  const est = placementEstimates(b);
  return Object.fromEntries(
    b.ids.map((id) => {
      const e = est[id]!;
      const mine = b.answers.filter((a) => a.conceptId === id);
      const s = newConceptState(id, Math.min(0.95, Math.max(0.02, e.mastery)));
      return [id, { ...s, ability: e.ability, attempts: mine.length, correct: mine.filter((a) => a.correct).length }];
    }),
  );
}
