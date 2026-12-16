// ─────────────────────────────────────────────────────────────────────────────
// Real-data check (Step 42, docs/EVALS.md §1). Free and deterministic, not in CI.
//
// Replays the public ASSISTments 2009–2010 skill-builder log through the
// production write path (engine applyAttempt), in the order the answers were
// given across all learners, so item difficulties and the course learning
// step are learned online exactly as in production. Every prediction is made
// before the answer it predicts. It checks the simulator's story on real
// learners:
//   • next-answer AUC and calibration (the simulator's are compressed by
//     adaptive selection; ASSISTments problem sets are not adaptive);
//   • the learning step the course calibrates to (simulated full-, half- and
//     quarter-speed learners give ≈ 0.11, 0.07 and 0.04 logits per answer);
//   • whether a mastery call holds: accuracy on the learner's next answers on
//     that skill after the engine says mastered (the rule means ≥ 80%).
//
// Data: kaggle.com/datasets/khorshedsadhin/assistments-2009-2010 (the
// skill_builder_data file: one row per first answer, 525,534 rows). Put the CSV
// at evals/data/assistments_2009_2010.csv (git-ignored) or set ASSISTMENTS_CSV.
//
//   npm run eval:assistments   (ASSISTMENTS_MAX_ROWS=50000 for a quick pass)
// ─────────────────────────────────────────────────────────────────────────────

import {
  applyAttempt,
  bktPredict,
  calibrateLearningStep,
  DEFAULT_BKT,
  ELO_TUNING,
  effectiveMastery,
  guessFor,
  MASTERY_THRESHOLD,
  newConceptState,
  type ConceptState,
  type ItemSummary,
} from '@alp/engine';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { finish, fmt, type Metric } from '../lib/report';
import { auc, mean, reliability, rmse } from '../lib/stats';

const DEFAULT_CSV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/assistments_2009_2010.csv');
const CSV = process.env.ASSISTMENTS_CSV ?? DEFAULT_CSV;
const MAX_ROWS = Number(process.env.ASSISTMENTS_MAX_ROWS ?? Infinity);
/** The log has no timestamps: answers are a minute apart, and each new assignment starts a day later. */
const MINUTE = 60_000;
const DAY = 86_400_000;
/** "Holds" window: the learner's next answers on the same skill after a mastery call. */
const NEXT_WINDOW = 3;
/** Prototype course starting-ability calibration rate (logits per unit residual). */
const START_RATE = 0.01;

export interface Row {
  order: number;
  user: string;
  assignment: string;
  problem: string;
  skill: string;
  correct: boolean;
  hints: number;
  ms: number;
  options: number;
}

/** Splits one CSV line, honouring double-quoted fields. */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') ((cur += '"'), i++);
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') (out.push(cur), (cur = ''));
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Main problems only (no scaffolding), one row per answer (multi-skill answers are listed once per skill: keep the first), in answer order. */
export function load(): { rows: Row[]; raw: number } {
  const lines = readFileSync(CSV, 'latin1').split(/\r?\n/);
  const head = splitCsv(lines[0]!);
  const col = (n: string) => {
    const i = head.indexOf(n);
    if (i < 0) throw new Error(`column ${n} missing from ${CSV}`);
    return i;
  };
  const c = {
    order: col('order_id'),
    user: col('user_id'),
    assignment: col('assignment_id'),
    problem: col('problem_id'),
    original: col('original'),
    correct: col('correct'),
    ms: col('ms_first_response'),
    type: col('answer_type'),
    skill: col('skill_id'),
    hints: col('hint_count'),
  };
  const seen = new Set<string>();
  const rows: Row[] = [];
  let raw = 0;
  for (let i = 1; i < lines.length && raw < MAX_ROWS; i++) {
    if (!lines[i]) continue;
    raw++;
    const f = splitCsv(lines[i]!);
    if (f[c.original] !== '1' || !f[c.skill] || seen.has(f[c.order]!)) continue;
    seen.add(f[c.order]!);
    rows.push({
      order: Number(f[c.order]),
      user: f[c.user]!,
      assignment: f[c.assignment]!,
      problem: f[c.problem]!,
      skill: f[c.skill]!,
      correct: f[c.correct] === '1',
      hints: Number(f[c.hints]) || 0,
      ms: Math.max(0, Number(f[c.ms]) || 0),
      options: f[c.type] === 'choose_1' ? 4 : 0,
    });
  }
  rows.sort((a, b) => a.order - b.order);
  return { rows, raw };
}

interface Variant {
  name: string;
  prior?: number;
  /** Starting Elo ability, overriding the one newConceptState derives from the prior. */
  abilityStart?: number;
  /** Prototype: the course's starting ability moves by START_RATE × (outcome − expected) after every first answer on a skill. */
  learnStart?: boolean;
  /** Fixed learning step (no calibration) when set. */
  fixedStep?: number;
}

interface Result {
  variant: Variant;
  engine: number[];
  bkt: number[];
  itemMean: number[];
  skillAcc: number[];
  y: boolean[];
  first: { p: number[]; y: boolean[] };
  step: number;
  /** Final course starting ability (learnStart variant). */
  start: number;
  stepTrail: number[];
  /** Answers taken while the engine already called the skill mastered. */
  masteredAnswers: boolean[];
  /** Next NEXT_WINDOW answers after each new mastery call. */
  afterCall: boolean[];
  calls: number;
  /** Learner-skills that reached three right in a row (ASSISTments' own mastery rule) and the engine's call relative to it. */
  threeInRow: { reached: number; calledBy: number; calledEver: number; skills: number };
  items: Map<string, ItemSummary & { n: number; right: number }>;
}

function replay(rows: Row[], v: Variant): Result {
  const states = new Map<string, ConceptState>();
  const clock = new Map<string, { t: number; assignment: string }>();
  const pending = new Map<string, number>(); // learner|skill → answers left in the after-call window
  const streaks = new Map<string, { run: number; reached: boolean; called: boolean; calledBy: boolean }>();
  const items: Result['items'] = new Map();
  const res: Result = {
    variant: v,
    engine: [],
    bkt: [],
    itemMean: [],
    skillAcc: [],
    y: [],
    first: { p: [], y: [] },
    step: v.fixedStep ?? ELO_TUNING.learningStep,
    start: newConceptState('', v.prior).ability,
    stepTrail: [],
    masteredAnswers: [],
    afterCall: [],
    calls: 0,
    threeInRow: { reached: 0, calledBy: 0, calledEver: 0, skills: 0 },
    items,
  };
  let globalRight = 0;
  let globalN = 0;

  rows.forEach((r, i) => {
    const key = `${r.user}|${r.skill}`;
    const c = clock.get(r.user);
    const t = !c ? 0 : c.assignment === r.assignment ? c.t + MINUTE : Math.ceil((c.t + DAY) / DAY) * DAY;
    clock.set(r.user, { t, assignment: r.assignment });
    const now = new Date(Date.UTC(2009, 8, 1) + t);

    let item = items.get(r.problem);
    if (!item) {
      item = { id: r.problem, conceptId: r.skill, difficulty: 0, optionCount: r.options, timesServed: 0, n: 0, right: 0 };
      items.set(r.problem, item);
    }
    const state = states.get(key) ?? {
      ...newConceptState(r.skill, v.prior),
      ...(v.abilityStart != null && { ability: v.abilityStart }),
      ...(v.learnStart && { ability: res.start }),
    };
    const guess = guessFor(r.options);
    const wasMastered = effectiveMastery(state, now) >= MASTERY_THRESHOLD;

    // Baselines, each predicted before the answer: the item's running correct rate (shrunk to the global rate) and the learner's running accuracy on the skill.
    const g = globalN ? globalRight / globalN : 0.65;
    res.itemMean.push((item.right + 5 * g) / (item.n + 5));
    res.skillAcc.push((state.correct + 2 * g) / (state.attempts + 2));
    res.bkt.push(bktPredict(state.pKnown, { ...DEFAULT_BKT, guess }));

    const out = applyAttempt(
      state,
      item,
      { correct: r.correct, confidence: null, latencyMs: r.ms, hintsUsed: r.hints },
      { nodes: [], states: {} },
      now,
      res.step,
    );
    res.engine.push(out.expected);
    res.y.push(r.correct);
    if (state.attempts === 0) {
      res.first.p.push(out.expected);
      res.first.y.push(r.correct);
      if (v.learnStart) res.start += START_RATE * ((r.correct ? 1 : 0) - out.expected);
    }
    if (v.fixedStep == null) res.step = calibrateLearningStep(res.step, out.state.velocity ?? 0);
    if (i % 20_000 === 0) res.stepTrail.push(res.step);

    // Did an earlier mastery call hold?
    const left = pending.get(key) ?? 0;
    if (left > 0) (res.afterCall.push(r.correct), pending.set(key, left - 1));
    if (wasMastered) res.masteredAnswers.push(r.correct);
    const isMastered = effectiveMastery(out.state, now) >= MASTERY_THRESHOLD;
    if (!wasMastered && isMastered) (res.calls++, pending.set(key, NEXT_WINDOW));

    const s = streaks.get(key) ?? { run: 0, reached: false, called: false, calledBy: false };
    s.run = r.correct ? s.run + 1 : 0;
    if (isMastered) s.called = true;
    if (!s.reached && s.run >= 3) ((s.reached = true), (s.calledBy = s.called));
    streaks.set(key, s);

    states.set(key, out.state);
    item.difficulty = out.itemDifficulty;
    item.timesServed++;
    item.n++;
    item.right += r.correct ? 1 : 0;
    globalN++;
    globalRight += r.correct ? 1 : 0;
  });

  for (const s of streaks.values()) {
    res.threeInRow.skills++;
    if (s.called) res.threeInRow.calledEver++;
    if (s.reached) {
      res.threeInRow.reached++;
      if (s.calledBy) res.threeInRow.calledBy++;
    }
  }
  return res;
}

const sd = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

function main() {
  if (!existsSync(CSV)) {
    console.error(
      `ASSISTments CSV not found at ${CSV}.\nDownload assistments_2009_2010.csv from kaggle.com/datasets/khorshedsadhin/assistments-2009-2010 into evals/data/, or set ASSISTMENTS_CSV.`,
    );
    process.exit(1);
  }
  const t0 = Date.now();
  const { rows, raw } = load();
  const learners = new Set(rows.map((r) => r.user)).size;
  const skills = new Set(rows.map((r) => r.skill)).size;
  console.log(`loaded ${rows.length} answers (${raw} rows) from ${learners} learners on ${skills} skills in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const variants: Variant[] = [
    { name: 'engine as shipped (prior 0.2, calibrated step)' },
    { name: 'prior 0.5', prior: 0.5 },
    { name: 'prior 0.6 (the log’s first-answer rate)', prior: 0.6 },
    { name: 'BKT prior 0.2, Elo ability starts at 0', abilityStart: 0 },
    { name: 'starting ability learned per course from first answers (prototype)', learnStart: true },
    { name: 'no learning step (0)', fixedStep: 0 },
    { name: 'fixed step 0.07 (Step 13)', fixedStep: 0.07 },
  ];
  const results = variants.map((v) => {
    const t = Date.now();
    const r = replay(rows, v);
    console.log(
      `${v.name}: AUC ${auc(r.engine, r.y).toFixed(3)}, ECE ${reliability(r.engine, r.y).ece.toFixed(3)}, step ${r.step.toFixed(3)} (${((Date.now() - t) / 1000).toFixed(1)}s)`,
    );
    return r;
  });
  const base = results[0]!;
  const y = base.y;
  const rel = reliability(base.engine, y);
  const firstRel = reliability(base.first.p, base.first.y);
  const settled = [...base.items.values()].filter((i) => i.n >= 20).map((i) => i.difficulty);

  const metrics: Metric[] = [
    {
      name: 'Next-answer AUC (engine Elo prediction)',
      value: auc(base.engine, y),
      format: 'num',
      note: 'simulator 0.55–0.57 under adaptive selection; report',
    },
    { name: 'Next-answer ECE (engine)', value: rel.ece, format: 'num', note: 'simulator 0.040–0.048; report' },
    { name: 'Next-answer RMSE (engine)', value: rmse(base.engine, y), format: 'num' },
    { name: 'Mean predicted − observed (engine)', value: mean(base.engine) - mean(y.map(Number)), format: 'num' },
    {
      name: 'First answer on a skill: mean predicted − observed',
      value: mean(base.first.p) - mean(base.first.y.map(Number)),
      format: 'num',
      note: `ECE ${firstRel.ece.toFixed(3)} on ${base.first.y.length} first answers`,
    },
    {
      name: 'Next-answer ECE with a 10% slip ceiling (scoring only: p × 0.9)',
      value: reliability(
        base.engine.map((p) => p * 0.9),
        y,
      ).ece,
      format: 'num',
      note: 'the engine’s Elo prediction has a guess floor but no slip ceiling',
    },
    { name: 'Next-answer AUC (BKT alone)', value: auc(base.bkt, y), format: 'num' },
    { name: 'Next-answer AUC (baseline: item running mean)', value: auc(base.itemMean, y), format: 'num' },
    { name: 'Next-answer AUC (baseline: learner running accuracy on the skill)', value: auc(base.skillAcc, y), format: 'num' },
    {
      name: 'Calibrated learning step at the end (logits per answer)',
      value: base.step,
      format: 'num',
      note: 'simulator ≈ 0.11 / 0.07 / 0.04 at full / half / quarter speed',
    },
    {
      name: 'Accuracy on the next 3 answers after a mastery call',
      value: mean(base.afterCall.map(Number)),
      format: 'pct',
      note: `${base.calls} calls, ${base.afterCall.length} answers; the rule means ≥ 80%`,
    },
    {
      name: 'Accuracy on all answers taken while called mastered',
      value: mean(base.masteredAnswers.map(Number)),
      format: 'pct',
      note: `${base.masteredAnswers.length} answers`,
    },
    {
      name: 'Learner-skills called mastered',
      value: base.threeInRow.calledEver / base.threeInRow.skills,
      format: 'pct',
      note: `${base.threeInRow.skills} learner-skills`,
    },
    {
      name: 'Called mastered by the time of three right in a row (ASSISTments rule)',
      value: base.threeInRow.reached ? base.threeInRow.calledBy / base.threeInRow.reached : NaN,
      format: 'pct',
      note: `${base.threeInRow.reached} learner-skills reached three in a row`,
    },
    { name: 'Item difficulty spread (sd, items with 20+ answers)', value: sd(settled), format: 'num', note: `${settled.length} items` },
  ];

  finish({
    suite: 'assistments',
    startedAt: new Date(t0).toISOString(),
    config: {
      csv: path.basename(CSV),
      answers: rows.length,
      rawRows: raw,
      learners,
      skills,
      items: base.items.size,
      minutesBetweenAnswers: 1,
      nextWindow: NEXT_WINDOW,
    },
    metrics,
    tables: [
      {
        title: 'Variants (same replay)',
        header: ['Variant', 'AUC', 'ECE', 'Pred − obs', 'First-answer pred − obs', 'Start ability', 'Final step', 'Next 3 after call', 'Calls'],
        rows: results.map((r) => [
          r.variant.name,
          fmt(auc(r.engine, r.y)),
          fmt(reliability(r.engine, r.y).ece),
          fmt(mean(r.engine) - mean(r.y.map(Number))),
          fmt(mean(r.first.p) - mean(r.first.y.map(Number))),
          r.variant.learnStart ? fmt(r.start) : '—',
          fmt(r.step),
          fmt(mean(r.afterCall.map(Number)), 'pct'),
          r.calls,
        ]),
      },
      {
        title: 'Reliability (engine)',
        header: ['Bin', 'n', 'Predicted', 'Observed'],
        rows: rel.bins.map((b) => [`${b.lo.toFixed(1)}–${b.hi.toFixed(1)}`, b.n, fmt(b.pred), fmt(b.obs)]),
      },
      { title: 'Learning step over the replay (every 20,000 answers)', header: ['Answers', 'Step'], rows: base.stepTrail.map((s, i) => [i * 20_000, fmt(s)]) },
    ],
    notes: [
      'Not gated: a check of the simulator against real learners. Not in CI (the data is not in the repo).',
      'ASSISTments skill-builder problem sets are not adaptive: problems come in a fixed or random order until three right in a row, so AUC here is not compressed the way the simulator’s is.',
      'The 2009 log has no timestamps: answers are a minute apart within an assignment and a new assignment starts the next day, so FSRS recall in the mastery rule is approximate.',
      'Multiple-choice (choose_1) items are treated as 4 options; every other answer type as open response.',
    ],
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
