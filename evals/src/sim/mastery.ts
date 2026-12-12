// ─────────────────────────────────────────────────────────────────────────────
// Mastery-strictness study (Step 39, docs/EVALS.md §1). Free and deterministic.
//
// The engine calls a concept mastered when min(BKT P(known), sigmoid(Elo
// ability)) × FSRS recall ≥ 0.8 (packages/engine policy.ts, graph.ts). Is that
// too strict ("28 answers at 68% → 0 mastered")? The simulator knows the
// truth: P(correct on an average item, no guessing) ≥ 0.8 (sim/learner.ts).
// This runs the engine policy (sim/run.ts) and scores the rule, its two halves
// and other thresholds against that truth:
//   • at each session end: precision (engine says mastered → truly mastered),
//     recall (truly mastered → engine says so);
//   • per learner and concept: answers from true mastery to the engine's call.
// Rules other than the current one are scored on the current policy's
// trajectories (what the engine practised), so they are a first pass.
//
//   npm run mastery -w @alp/evals   (EVAL_SIM_LEARN_SCALE, EVAL_SIM_SEED, EVAL_SIM_LEARNERS as for eval:sim)
// ─────────────────────────────────────────────────────────────────────────────

import { retrievability, type ConceptState } from '@alp/engine';
import { finish, fmt, type Metric } from '../lib/report';
import { mean, sigmoid } from '../lib/stats';
import { runPolicy } from './run';

type Rule = { name: string; score: (s: ConceptState, now: Date) => number };
const bkt = (s: ConceptState) => s.pKnown;
const elo = (s: ConceptState) => sigmoid(s.ability);
const RULES: Rule[] = [
  { name: 'min(BKT, Elo) × recall (current)', score: (s, now) => Math.min(bkt(s), elo(s)) * retrievability(s.memory, now) },
  { name: 'BKT × recall', score: (s, now) => bkt(s) * retrievability(s.memory, now) },
  { name: 'Elo × recall', score: (s, now) => elo(s) * retrievability(s.memory, now) },
];
const THRESHOLDS = [0.7, 0.75, 0.8, 0.85, 0.9];
const CURRENT = 0.8;

interface Snapshot {
  state: ConceptState;
  now: Date;
  truth: boolean;
  /** True P(correct on an average item, no guessing); session ends only. */
  trueP?: number;
}
const ends: Snapshot[] = [];
/** Per learner and concept, the answers in order. */
const paths = new Map<string, Snapshot[]>();

const startedAt = new Date().toISOString();
runPolicy('engine', {
  answer: (e) => {
    const key = `${e.learner}:${e.conceptId}`;
    if (!paths.has(key)) paths.set(key, []);
    paths.get(key)!.push({ state: e.state, now: e.now, truth: e.trulyMastered });
  },
  sessionEnd: (e) => ends.push({ state: e.state, now: e.now, truth: e.trulyMastered, trueP: e.trueP }),
});

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

function score(rule: Rule, t: number) {
  let tp = 0,
    fp = 0,
    fn = 0;
  for (const e of ends) {
    const said = rule.score(e.state, e.now) >= t;
    if (said && e.truth) tp++;
    else if (said) fp++;
    else if (e.truth) fn++;
  }
  // Answers from the first truly-mastered answer to the engine's first call, for concepts that became truly mastered.
  const lags: number[] = [];
  let never = 0,
    early = 0,
    reached = 0;
  for (const path of paths.values()) {
    const truthAt = path.findIndex((p) => p.truth);
    const saidAt = path.findIndex((p) => rule.score(p.state, p.now) >= t);
    if (saidAt >= 0 && (truthAt < 0 || saidAt < truthAt)) early++;
    if (truthAt < 0) continue;
    reached++;
    if (saidAt < 0) never++;
    else if (saidAt >= truthAt) lags.push(saidAt - truthAt);
  }
  return {
    precision: tp / (tp + fp || 1),
    recall: tp / (tp + fn || 1),
    called: (tp + fp) / ends.length,
    lag: median(lags),
    never: never / (reached || 1),
    early: early / (paths.size || 1),
  };
}

// How wrong are the current rule's false calls? Near misses (true P just under 0.8) matter less than gross ones.
const falseCalls = ends.filter((e) => !e.truth && RULES[0]!.score(e.state, e.now) >= CURRENT).map((e) => e.trueP!);
const missed = ends.filter((e) => e.truth && RULES[0]!.score(e.state, e.now) < CURRENT).map((e) => e.trueP!);
const truthRate = ends.filter((e) => e.truth).length / ends.length;
const current = score(RULES[0]!, CURRENT);

// The Step 6 observation: many answers at about 68% correct. What is true for such concepts here?
const band = ends.filter((e) => e.state.attempts >= 8 && e.state.correct / e.state.attempts >= 0.6 && e.state.correct / e.state.attempts <= 0.76);
const bandTruth = band.filter((e) => e.truth).length / (band.length || 1);
const bandSaid = band.filter((e) => RULES[0]!.score(e.state, e.now) >= CURRENT).length / (band.length || 1);

const metrics: Metric[] = [
  { name: 'Practised concepts truly mastered at session end', value: truthRate, format: 'pct', note: `${ends.length} session-end snapshots` },
  { name: 'Current rule: precision (said mastered → truly mastered)', value: current.precision, format: 'pct' },
  { name: 'Current rule: recall (truly mastered → said mastered)', value: current.recall, format: 'pct' },
  { name: 'Current rule: median answers from true mastery to the call', value: current.lag, format: 'num' },
  { name: 'Current rule: truly mastered but never called', value: current.never, format: 'pct' },
  {
    name: 'Current rule, false calls: median true P(correct, average item)',
    value: median(falseCalls),
    format: 'pct',
    note: `${falseCalls.length} calls; ${fmt(falseCalls.filter((p) => p < 0.7).length / (falseCalls.length || 1), 'pct')} below 70%`,
  },
  { name: 'Current rule, missed: median true P(correct, average item)', value: median(missed), format: 'pct', note: `${missed.length} snapshots` },
  { name: 'Concepts at 60–76% correct after 8+ answers: truly mastered', value: bandTruth, format: 'pct', note: `${band.length} snapshots` },
  { name: 'Concepts at 60–76% correct after 8+ answers: said mastered', value: bandSaid, format: 'pct' },
];

finish({
  suite: 'mastery',
  startedAt,
  config: {
    learners: Number(process.env.EVAL_SIM_LEARNERS ?? 150),
    seed: Number(process.env.EVAL_SIM_SEED ?? 2026),
    learnScale: Number(process.env.EVAL_SIM_LEARN_SCALE ?? 1),
  },
  metrics,
  tables: [
    {
      title: 'Mastery rules and thresholds against the simulator’s truth (engine policy)',
      header: ['Rule', 'Threshold', 'Said mastered', 'Precision', 'Recall', 'Median lag (answers)', 'Never called', 'Called before true mastery'],
      rows: RULES.flatMap((r) =>
        THRESHOLDS.map((t) => {
          const m = score(r, t);
          return [
            r.name,
            t.toFixed(2),
            fmt(m.called, 'pct'),
            fmt(m.precision, 'pct'),
            fmt(m.recall, 'pct'),
            fmt(m.lag, 'num'),
            fmt(m.never, 'pct'),
            fmt(m.early, 'pct'),
          ];
        }),
      ),
    },
  ],
  notes: [
    'Truth: P(correct on an average item, no guessing) ≥ 0.8, after forgetting (sim/learner.ts). The engine sees only answers, latencies and confidence.',
    'Precision and recall are over every practised concept at every session end. Lag counts answers on that concept from its first truly-mastered answer to the first answer where the rule says mastered; "never called" is the share of truly-mastered concepts the rule never calls; "called before" is the share of practised concepts the rule called before the truth was reached.',
    'Only the current rule drives the policy. The other rows rescore the same trajectories; a change must be re-run through eval:sim before adoption.',
    `Mean accuracy is a poor guide under adaptive practice: items are picked for about 70% success, so accuracy sits near the target whatever the skill (mean session-end accuracy here ${fmt(mean(ends.map((e) => e.state.correct / Math.max(1, e.state.attempts))), 'pct')}).`,
  ],
});
