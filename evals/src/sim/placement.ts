// ─────────────────────────────────────────────────────────────────────────────
// Placement efficiency (docs/EVALS.md §3). Free and deterministic.
//
// Simulated newcomers answer placement questions: the learning study's three
// archetypes (novice, intermediate, uneven), who arrive knowing little, plus
// two who arrive knowing part of the course, which is what placement is for:
// frontier (knows everything up to some depth, little beyond) and advanced
// (knows most of it). Nobody learns during placement, so the ground truth is each learner's starting skill. After every
// question the estimate of each concept, E[P(correct on an average item)], is
// compared with the truth σ(skill). "Questions needed" is the first count at
// which the mean error over concepts is within ±0.15.
//
// Strategies (same learners, bank and randomness):
//   graph        the engine: graph-coupled prior, most informative probe
//   independent  same updates, but no coupling between concepts
//   topo-sweep   graph-coupled prior, concepts probed in curriculum order
//   random       graph-coupled prior, random concept
//   free-text    the engine's strategy on short-answer items (guessing ≈ 5%,
//                graded by the Grader): report only, to show what guessing costs
// plus "no placement": the default starting state every learner gets today.
// A self-rating study (Step 31) reports whether shifting the prior by the
// onboarding self-rating helps, across rating–skill correlations.
// Run on the 12-concept seed course and on a seeded 30-concept graph.
//
//   npm run eval:placement      (EVAL_SIM_LEARNERS=500 EVAL_SIM_SEED=2026 to vary;
//                                EVAL_PLACEMENT_PRIOR='{"rootMean":0}' to try another prior;
//                                EVAL_PLACEMENT_LEVEL_STEP=0.25 for another self-rating shift)
// ─────────────────────────────────────────────────────────────────────────────

import {
  authoredDifficultyToLogit,
  effectiveMastery,
  newConceptState,
  nextProbe,
  PLACEMENT,
  placedStates,
  placementEstimates,
  placementPrior,
  placementUpdate,
  topoSort,
  type ConceptNode,
  type ItemSummary,
  type PlacementBelief,
  type PlacementOptions,
} from '@alp/engine';
import { DSA_CONCEPTS } from '../../../apps/web/src/server/db/seed/dsa';
import { finish, fmt, type Metric } from '../lib/report';
import { auc, mean, rng, sigmoid, type Rng } from '../lib/stats';
import { depthOf, GUESS, makeLearner, MASTERED_P, SLIP } from './learner';

const LEARNERS = Number(process.env.EVAL_SIM_LEARNERS ?? 500);
const SEED = Number(process.env.EVAL_SIM_SEED ?? 2026);
const HORIZON = 20; // questions tracked for the error curve
const WITHIN = 0.15;
const ITEMS_PER_CONCEPT = 16;
const PRIOR = JSON.parse(process.env.EVAL_PLACEMENT_PRIOR ?? '{}') as PlacementOptions;

/** What placement sees: a starting skill per concept (logits). */
interface Newcomer {
  archetype: string;
  initial: Record<string, number>;
}
function makeNewcomer(id: number, nodes: ConceptNode[], seed: number): Newcomer {
  if (id % 5 < 3) {
    const l = makeLearner(id, nodes, rng(seed));
    return { archetype: l.archetype, initial: l.initial };
  }
  const r = rng(seed);
  const depth = depthOf(nodes);
  const deepest = Math.max(...depth.values());
  const initial: Record<string, number> = {};
  if (id % 5 === 3) {
    // Knows the course up to a frontier depth, little beyond it.
    const frontier = r.int(0, deepest - 1);
    for (const n of nodes) initial[n.id] = (depth.get(n.id)! <= frontier ? r.normal(2, 0.5) : r.normal(-1.2, 0.5));
    return { archetype: 'frontier', initial };
  }
  const base = r.normal(2.2, 0.4);
  for (const n of nodes) initial[n.id] = base - 0.3 * depth.get(n.id)! + r.normal(0, 0.5);
  return { archetype: 'advanced', initial };
}

type Strategy = 'graph' | 'independent' | 'topo-sweep' | 'random' | 'free-text';
const STRATEGIES: Strategy[] = ['graph', 'independent', 'topo-sweep', 'random', 'free-text'];
/** Strategies on the same multiple-choice bank as the engine's, for the comparison gates. */
const RIVALS: Strategy[] = ['independent', 'topo-sweep', 'random'];
const OPEN_GUESS = 0.05;

interface SimItem extends ItemSummary {
  trueDifficulty: number;
}

/** Same bank recipe as the learning study: true difficulties spread −2.4…2, authored levels noisy. */
function makeBank(nodes: ConceptNode[], r: Rng, optionCount = 4): SimItem[] {
  return nodes.flatMap((n) =>
    Array.from({ length: ITEMS_PER_CONCEPT }, (_, i) => {
      const trueDifficulty = -2.4 + (4.4 * i) / (ITEMS_PER_CONCEPT - 1) + r.normal(0, 0.15);
      const level = Math.min(5, Math.max(1, Math.round(trueDifficulty / 0.9 + 3 + r.normal(0, 0.6))));
      return { id: `${n.id}#${i}`, conceptId: n.id, difficulty: authoredDifficultyToLogit(level), optionCount, timesServed: 0, trueDifficulty };
    }),
  );
}

/** A seeded layered DAG: `n` concepts over `layers` levels, 1–2 prerequisites from earlier levels. */
function syntheticGraph(n: number, layers: number, r: Rng): ConceptNode[] {
  const nodes: ConceptNode[] = [];
  const byLayer: string[][] = [];
  for (let i = 0; i < n; i++) {
    const layer = Math.min(layers - 1, Math.floor((i * layers) / n));
    const id = `c${String(i).padStart(2, '0')}`;
    const earlier = byLayer.slice(0, layer).flat();
    const prev = byLayer[layer - 1] ?? [];
    const prerequisites = layer === 0 ? [] : [...new Set([r.pick(prev), ...(r.next() < 0.5 ? [r.pick(earlier)] : [])])];
    (byLayer[layer] ??= []).push(id);
    nodes.push({ id, name: id, prerequisites, order: i });
  }
  return nodes;
}

const truth = (l: Newcomer, c: string) => sigmoid(l.initial[c]!);
const answers = (l: Newcomer, item: SimItem, r: Rng) => {
  const guess = item.optionCount ? GUESS : OPEN_GUESS;
  return r.next() < guess + (1 - guess) * (1 - SLIP) * sigmoid(l.initial[item.conceptId]! - item.trueDifficulty);
};

const errorOf = (b: PlacementBelief, l: Newcomer) => {
  const est = placementEstimates(b);
  const errs = b.ids.map((id) => Math.abs(est[id]!.mastery - truth(l, id)));
  return { mae: mean(errs), within: errs.filter((e) => e <= WITHIN).length / errs.length };
};

/** Diagonal copy of the prior: same marginal uncertainty, no coupling between concepts. */
const uncoupled = (b: PlacementBelief): PlacementBelief => ({ ...b, cov: b.cov.map((row, i) => row.map((x, j) => (i === j ? x : 0))) });

function pick(s: Strategy, b: PlacementBelief, bank: SimItem[], nodes: ConceptNode[], order: string[], r: Rng): SimItem | null {
  const unlimited = { maxQuestions: Infinity, minQuestions: Infinity };
  if (s === 'graph' || s === 'independent' || s === 'free-text') return (nextProbe(b, bank, nodes, { ...PRIOR, ...unlimited })?.item as SimItem) ?? null;
  const asked = new Set(b.answers.map((a) => a.itemId));
  const concept = s === 'topo-sweep' ? order[b.answers.length % order.length]! : r.pick(order);
  const i = b.ids.indexOf(concept);
  const pool = bank.filter((it) => it.conceptId === concept && !asked.has(it.id));
  return pool.reduce<SimItem | null>((best, it) => (!best || Math.abs(it.difficulty - b.mean[i]!) < Math.abs(best.difficulty - b.mean[i]!) ? it : best), null);
}

interface Run {
  /** Mean error after k questions, k = 0…HORIZON. */
  curve: number[][];
  within: number[][];
  needed: number[];
  /** With the production stopping rule. */
  stopAt: number[];
  stopError: number[];
  stopWithin: number[];
  masteryScores: number[];
  masteryLabels: boolean[];
  noPlacement: number[];
  byArchetype: Record<string, { needed: number[]; stopError: number[] }>;
}

function runGraph(nodes: ConceptNode[], seedOffset: number) {
  const order = topoSort(nodes);
  const prior = placementPrior(nodes, PRIOR);
  const results = {} as Record<Strategy, Run>;
  for (const s of STRATEGIES) {
    const bank = makeBank(nodes, rng(SEED + seedOffset + 1), s === 'free-text' ? 0 : 4);
    const r = rng(SEED + seedOffset + 2);
    const run: Run = { curve: [], within: [], needed: [], stopAt: [], stopError: [], stopWithin: [], masteryScores: [], masteryLabels: [], noPlacement: [], byArchetype: {} };
    for (let id = 0; id < LEARNERS; id++) {
      const l = makeNewcomer(id, nodes, SEED * 1000 + seedOffset + id);
      let b = s === 'independent' ? uncoupled(prior) : prior;
      const curve = [errorOf(b, l).mae];
      const within = [errorOf(b, l).within];
      let stopped: PlacementBelief | null = null;
      for (let k = 1; k <= HORIZON; k++) {
        if (!stopped && nextProbe(b, bank, nodes, PRIOR) === null) stopped = b;
        const item = pick(s, b, bank, nodes, order, r);
        if (!item) break;
        b = placementUpdate(b, item, answers(l, item, r), PRIOR);
        const e = errorOf(b, l);
        curve.push(e.mae);
        within.push(e.within);
      }
      stopped ??= b;
      run.curve.push(curve);
      run.within.push(within);
      const needed = curve.findIndex((e) => e <= WITHIN);
      run.needed.push(needed < 0 ? Infinity : needed);
      const se = errorOf(stopped, l);
      run.stopAt.push(stopped.answers.length);
      run.stopError.push(se.mae);
      run.stopWithin.push(se.within);
      // The states production would start from: is effectiveMastery right about what is mastered?
      const states = placedStates(stopped);
      for (const n of nodes) {
        run.masteryScores.push(effectiveMastery(states[n.id]!));
        run.masteryLabels.push(truth(l, n.id) >= MASTERED_P);
      }
      // Today's start: every concept at the default state.
      const fresh = newConceptState(nodes[0]!.id);
      run.noPlacement.push(mean(nodes.map((n) => Math.abs(effectiveMastery(fresh) - truth(l, n.id)))));
      const a = (run.byArchetype[l.archetype] ??= { needed: [], stopError: [] });
      a.needed.push(needed < 0 ? Infinity : needed);
      a.stopError.push(se.mae);
    }
    results[s] = run;
  }
  return results;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : NaN;
};
const share = (xs: boolean[]) => xs.filter(Boolean).length / xs.length;
const at = (run: Run, k: number) => mean(run.curve.map((c) => c[Math.min(k, c.length - 1)]!));
const withinAt = (run: Run, k: number) => mean(run.within.map((c) => c[Math.min(k, c.length - 1)]!));
const neededLabel = (xs: number[]) => {
  const m = median(xs);
  return Number.isFinite(m) ? String(m) : `> ${HORIZON}`;
};

// ── Self-rating (Step 31) ─────────────────────────────────────────────────
// Newcomers rate themselves 1–5 at onboarding. A rating is a noisy reading of
// their general level: latent = ρ·z(general level) + √(1−ρ²)·noise, cut into
// levels at fixed population shares. Learners rating 1 skip placement in
// production, so the comparison covers those rating 2–5. ρ ≈ 0.3–0.4 is what
// studies of self-assessment report; ρ = 0 checks the harm when ratings carry
// nothing.
const RATING_SHARES = [0.2, 0.3, 0.25, 0.17, 0.08];
const RHOS = [0, 0.2, 0.35, 0.5, 0.8];

function selfRatings(learners: Newcomer[], rho: number, r: Rng): number[] {
  const general = learners.map((l) => mean(Object.values(l.initial)));
  const mu = mean(general);
  const sd = Math.sqrt(mean(general.map((x) => (x - mu) ** 2)));
  const latent = general.map((x) => rho * ((x - mu) / sd) + Math.sqrt(1 - rho * rho) * r.normal(0, 1));
  const order = latent.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const level = new Array<number>(learners.length);
  let k = 0;
  RATING_SHARES.forEach((share, li) => {
    const end = li === RATING_SHARES.length - 1 ? order.length : Math.round(k + share * order.length);
    for (; k < end; k++) level[order[k]![1]] = li + 1;
  });
  return level;
}

/** Placement error at the start and at the stopping rule for learners rating 2–5, with and without the rating in the prior. */
function ratingStudy(nodes: ConceptNode[], seedOffset: number, o: PlacementOptions) {
  const bank = makeBank(nodes, rng(SEED + seedOffset + 1));
  const learners = Array.from({ length: LEARNERS }, (_, id) => makeNewcomer(id, nodes, SEED * 1000 + seedOffset + id));
  const opts = { ...PRIOR, ...o };
  return RHOS.map((rho) => {
    const levels = selfRatings(learners, rho, rng(SEED + seedOffset + 3 + Math.round(rho * 100)));
    const out = { rho, n: 0, base0: [] as number[], rated0: [] as number[], baseStop: [] as number[], ratedStop: [] as number[], baseAsked: [] as number[], ratedAsked: [] as number[], base10: [] as number[], rated10: [] as number[] };
    learners.forEach((l, id) => {
      if (levels[id]! < 2) return;
      out.n++;
      for (const rated of [false, true]) {
        const r = rng(SEED * 7 + seedOffset + id);
        let b = placementPrior(nodes, opts, rated ? levels[id] : null);
        (rated ? out.rated0 : out.base0).push(errorOf(b, l).mae);
        let stopped: PlacementBelief | null = null;
        for (let k = 0; k < PLACEMENT.maxQuestions; k++) {
          if (!stopped && nextProbe(b, bank, nodes, opts) === null) stopped = b;
          const probe = nextProbe(b, bank, nodes, { ...opts, minQuestions: Infinity, maxQuestions: Infinity });
          if (!probe) break;
          b = placementUpdate(b, probe.item, answers(l, probe.item as SimItem, r), opts);
        }
        stopped ??= b;
        (rated ? out.ratedStop : out.baseStop).push(errorOf(stopped, l).mae);
        (rated ? out.ratedAsked : out.baseAsked).push(stopped.answers.length);
        (rated ? out.rated10 : out.base10).push(errorOf(b, l).mae);
      }
    });
    return {
      rho: out.rho,
      n: out.n,
      base0: mean(out.base0),
      rated0: mean(out.rated0),
      baseStop: mean(out.baseStop),
      ratedStop: mean(out.ratedStop),
      baseAsked: mean(out.baseAsked),
      ratedAsked: mean(out.ratedAsked),
      base10: mean(out.base10),
      rated10: mean(out.rated10),
    };
  });
}

/** The candidate shift the study reports (production keeps PLACEMENT.levelStep, 0 since Step 31). */
const RATING_STEP = Number(process.env.EVAL_PLACEMENT_LEVEL_STEP ?? 0.5);

const startedAt = new Date().toISOString();
const seed = runGraph(DSA_CONCEPTS.map((c, i) => ({ id: c.slug, name: c.name, prerequisites: c.prerequisites, order: i })), 0);
const big = runGraph(syntheticGraph(30, 6, rng(SEED + 77)), 500);
const rating = ratingStudy(DSA_CONCEPTS.map((c, i) => ({ id: c.slug, name: c.name, prerequisites: c.prerequisites, order: i })), 0, { levelStep: RATING_STEP });
const typical = rating.find((x) => x.rho === 0.35)!;
const g = seed.graph;
/** Floors below the worst of seeds 2026, 7 and 99 (set in Step 27). */
const GATES = { err12: 0.19, err30: 0.19, within12: 0.6, auc: 0.82 };
const G = big.graph;
const bestRival = (res: Record<Strategy, Run>, k: number) => Math.min(...RIVALS.map((s) => at(res[s], k)));

// Gates are regression floors set below the worst of seeds 2026, 7 and 99 (the run is seeded,
// so a breach means behaviour changed). Targets are the EVALS §3 aim, within ±0.15 in ≤ 10
// questions, which ten answers do not reach for learners who arrive knowing part of the course.
const metrics: Metric[] = [
  { name: 'Error after 10 questions, 12 concepts', value: at(g, 10), threshold: ['<=', GATES.err12], target: ['<=', 0.15], note: `mean |estimated − true| over concepts; ${fmt(at(g, 0))} before placement` },
  { name: 'Error with no placement (today’s start), 12 concepts', value: mean(g.noPlacement), format: 'num', note: 'report' },
  { name: 'Learners within ±0.15 by 10 questions, 12 concepts', value: share(g.needed.map((n) => n <= 10)), threshold: ['>=', GATES.within12], target: ['>=', 0.9], format: 'pct' },
  { name: 'Graph coupling: error after 10, graph − independent, 12 concepts', value: at(g, 10) - at(seed.independent, 10), threshold: ['<=', -0.04], format: 'num' },
  { name: 'Probe choice: error after 10, graph − best of sweep/random, 12 concepts', value: at(g, 10) - bestRival(seed, 10), threshold: ['<=', 0.01], format: 'num', note: 'no worse than a fixed sweep' },
  { name: 'Questions asked under the stopping rule, 12 concepts (mean)', value: mean(g.stopAt), format: 'num', note: `report; ${PLACEMENT.minQuestions}–${PLACEMENT.maxQuestions}, error at stop ${fmt(mean(g.stopError))}` },
  { name: 'Placed mastery AUC (effectiveMastery vs truly mastered), 12 concepts', value: auc(g.masteryScores, g.masteryLabels), threshold: ['>=', GATES.auc], target: ['>=', 0.9] },
  { name: 'Error after 10 questions, 30 concepts', value: at(G, 10), threshold: ['<=', GATES.err30], target: ['<=', 0.15], note: `${fmt(at(G, 0))} before placement` },
  { name: 'Graph coupling: error after 10, graph − independent, 30 concepts', value: at(G, 10) - at(big.independent, 10), threshold: ['<=', -0.04], format: 'num' },
  { name: 'Probe choice: error after 10, graph − best of sweep/random, 30 concepts', value: at(G, 10) - bestRival(big, 10), threshold: ['<=', 0.01], format: 'num' },
  { name: 'Error after 10 free-text questions, 12 concepts', value: at(seed['free-text'], 10), format: 'num', note: 'report: what guessing costs' },
  {
    name: `Self-rating in the prior (levelStep ${RATING_STEP}): error at the stopping rule, with − without, ratings correlating 0.35 with skill`,
    value: typical.ratedStop - typical.baseStop,
    format: 'num',
    note: 'report: production keeps levelStep 0; see the self-rating table',
  },
];

const curveTable = (title: string, res: Record<Strategy, Run>) => ({
  title,
  header: ['Strategy', 'Error at 0', '2', '4', '6', '8', '10', '15', 'Concepts within ±0.15 at 10', 'Questions to ±0.15 (median)', 'Within by 10'],
  rows: STRATEGIES.map((s) => [
    s,
    ...[0, 2, 4, 6, 8, 10, 15].map((k) => fmt(at(res[s], k))),
    fmt(withinAt(res[s], 10), 'pct'),
    neededLabel(res[s].needed),
    fmt(share(res[s].needed.map((n) => n <= 10)), 'pct'),
  ]),
});
const archetypeTable = (title: string, run: Run) => ({
  title,
  header: ['Archetype', 'Learners', 'Questions to ±0.15 (median)', 'Within by 10', 'Error at the stopping rule'],
  rows: Object.entries(run.byArchetype).map(([k, a]) => [k, a.needed.length, neededLabel(a.needed), fmt(share(a.needed.map((n) => n <= 10)), 'pct'), fmt(mean(a.stopError))]),
});

finish({
  suite: 'placement',
  startedAt,
  config: { learners: LEARNERS, seed: SEED, within: WITHIN, horizon: HORIZON, prior: { ...PLACEMENT, ...PRIOR } },
  metrics,
  tables: [
    curveTable('Seed course (12 concepts): mean error after k questions', seed),
    curveTable('Synthetic 30-concept graph: mean error after k questions', big),
    archetypeTable('Graph strategy by archetype, 12 concepts', g),
    archetypeTable('Graph strategy by archetype, 30 concepts', G),
    {
      title: `Self-rating shifting the prior by ${RATING_STEP} logits per level (12 concepts; learners rating 2–5, who are placed)`,
      header: ['Rating–skill correlation ρ', 'Learners', 'Error at start (without → with)', 'Error at the stopping rule', 'Questions asked', 'Error after 10'],
      rows: rating.map((x) => [
        x.rho,
        x.n,
        `${fmt(x.base0)} → ${fmt(x.rated0)}`,
        `${fmt(x.baseStop)} → ${fmt(x.ratedStop)}`,
        `${fmt(x.baseAsked, 'num')} → ${fmt(x.ratedAsked, 'num')}`,
        `${fmt(x.base10)} → ${fmt(x.rated10)}`,
      ]),
    },
    {
      title: 'Stopping rule (graph strategy)',
      header: ['Graph', 'Questions asked (mean)', 'Stopped before the cap', 'Error at stop', 'Concepts within ±0.15 at stop'],
      rows: [
        ['12 concepts', fmt(mean(g.stopAt), 'num'), fmt(share(g.stopAt.map((n) => n < PLACEMENT.maxQuestions)), 'pct'), fmt(mean(g.stopError)), fmt(mean(g.stopWithin), 'pct')],
        ['30 concepts', fmt(mean(G.stopAt), 'num'), fmt(share(G.stopAt.map((n) => n < PLACEMENT.maxQuestions)), 'pct'), fmt(mean(G.stopError)), fmt(mean(G.stopWithin), 'pct')],
      ],
    },
  ],
  failures: [],
  notes: [
    'Error = mean over concepts of |estimated − true| P(correct on an average item, no guessing). Truth is the simulated learner’s starting skill; nobody learns during placement.',
    'The prior (root mean, depth step, spreads) was chosen on these simulated learners, whose novice and intermediate archetypes are themselves depth-structured; the uneven archetype is not, and is reported separately. Refit the prior on real placement answers before trusting the absolute numbers.',
    'The 30-concept graph is synthetic (seeded, 6 layers, 1–2 prerequisites per concept): it checks that question counts grow slowly with course size, not any real course.',
    'The simulator is a model of learners, not learners: use it to compare strategies, then confirm on real placement data (EVALS §8).',
    'Self-ratings are simulated as ρ·z(general level) + noise, cut at shares 20/30/25/17/8% for levels 1–5. Studies of self-assessment put ρ around 0.3–0.4; the real value is unknown until placement answers and ratings can be compared.',
  ],
});
