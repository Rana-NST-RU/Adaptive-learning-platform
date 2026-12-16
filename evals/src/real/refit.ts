// ─────────────────────────────────────────────────────────────────────────────
// The refit pipeline on real answers (Phase J, docs/EVALS.md §1). Free and
// deterministic, not in CI (the data is not in the repo).
//
// Feeds the ASSISTments 2009–2010 log (real/assistments.ts) through the same
// engine refit that `npm run engine:refit -w @alp/web` runs on the platform's
// answers, to check on real learners that it finds the known cold-start error
// (first answers predicted 15 points low) and that the fix holds on learners it
// never saw. The result is NOT adopted: these learners practise what a teacher
// just taught, and this platform's often start cold.
//
//   npm run eval:refit   (ASSISTMENTS_MAX_ROWS=50000 for a quick pass)
// ─────────────────────────────────────────────────────────────────────────────

import {
  applyAttempt,
  calibrateLearningStep,
  DEFAULT_BKT_PRIOR,
  ELO_TUNING,
  newConceptState,
  refit,
  type ConceptState,
  type ItemSummary,
  type PracticeLog,
} from '@alp/engine';
import { finish, fmt, type Metric } from '../lib/report';
import { load } from './assistments';

const t0 = Date.now();
const { rows } = load();
/** Runs are cut here: the skill-builder sets are short, and a few long ones would outweigh everyone. */
const MAX_RUN = 20;

// Replay once as shipped for the difficulty each question had when it was answered.
const items = new Map<string, ItemSummary>();
const states = new Map<string, ConceptState>();
const runs = new Map<string, PracticeLog>();
let step: number = ELO_TUNING.learningStep;
const now = new Date('2009-09-01T00:00:00Z');
for (const r of rows) {
  const key = `${r.user}|${r.skill}`;
  const item = items.get(r.problem) ?? { id: r.problem, conceptId: r.skill, difficulty: 0, optionCount: r.options, timesServed: 0 };
  items.set(r.problem, item);
  const state = states.get(key) ?? newConceptState(r.skill);
  const run = runs.get(key) ?? { learner: r.user, pKnown: DEFAULT_BKT_PRIOR, start: { prior: DEFAULT_BKT_PRIOR }, earlier: 0, answers: [] };
  runs.set(key, run);
  if (run.answers.length < MAX_RUN) run.answers.push({ correct: r.correct, difficulty: item.difficulty, optionCount: r.options, hintsUsed: r.hints });
  const out = applyAttempt(state, item, { correct: r.correct, confidence: null, latencyMs: r.ms, hintsUsed: r.hints }, { nodes: [], states: {} }, now, step);
  step = calibrateLearningStep(step, out.state.velocity ?? 0);
  states.set(key, out.state);
  item.difficulty = out.itemDifficulty;
  item.timesServed++;
}

const results = refit({ placements: [], practice: [...runs.values()] }).filter((r) => r.group !== 'placement');
const metrics: Metric[] = results.flatMap((r) => [
  { name: `${r.group}: held-out log loss, today’s constants`, value: r.before!.logLoss, format: 'num' as const },
  {
    name: `${r.group}: held-out log loss, refitted`,
    value: r.after!.logLoss,
    format: 'num' as const,
    note: `gain ${fmt(r.gain)}, 95% ${fmt(r.interval[0])} to ${fmt(r.interval[1])}`,
  },
  { name: `${r.group}: held-out ECE, today’s constants`, value: r.before!.ece, format: 'num' as const },
  { name: `${r.group}: held-out ECE, refitted`, value: r.after!.ece, format: 'num' as const },
]);
finish({
  suite: 'refit',
  startedAt: new Date(t0).toISOString(),
  config: { answers: rows.length, learnerSkills: runs.size, maxRun: MAX_RUN },
  metrics,
  tables: [
    {
      title: 'Constants',
      header: ['Group', 'Constant', 'Today', 'Refitted', 'Would be adopted', 'Why not'],
      rows: results.flatMap((r) =>
        Object.keys(r.current).map((k) => [r.group, k, fmt(r.current[k]!), fmt(r.proposed[k]!), r.adopt ? 'yes' : 'no', r.reasons.join('; ') || '—']),
      ),
    },
    {
      title: 'Data',
      header: ['Group', 'Learners fitted on', 'Answers', 'Learners held out', 'Answers held out'],
      rows: results.map((r) => [r.group, r.train.learners, r.train.answers, r.holdout.learners, r.holdout.answers]),
    },
  ],
  notes: [
    'Not gated and not adopted: these learners practise skills a teacher has just taught. It checks that the refit works on real answers.',
    'Every skill starts from the default prior (the log has no self-rating), so startOffset and startScale can’t be told apart here: only the starting ability they give together is meaningful.',
    'Question difficulties are the ones the engine held when each question was answered, learned online under today’s constants.',
  ],
});
