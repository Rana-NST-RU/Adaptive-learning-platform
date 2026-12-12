// ─────────────────────────────────────────────────────────────────────────────
// Review-reminder study (Step 45, docs/EVALS.md §1). Free and deterministic, not gated.
//
// FSRS spaces reviews on the assumption that learners return when they are
// due. eval:sim gives learners a fixed, well-spaced schedule, which hides the
// problem. Here learners study on their own habit instead: each day with a
// per-learner probability (10–40%), for up to 12 questions, over 30 days. With
// reminders, a learner who wasn't going to study gets the production rule's
// email (apps/web reminders/plan.ts: due reviews, once a day, back-off after
// three ignored) and returns with probability P(respond). Habit days are drawn
// from their own random stream, so they are identical with and without
// reminders.
//
// A review episode opens when a practised concept is due at the start of a
// study day check and closes at the learner's next answer on it. On time = within a
// day of its due date. Episodes still open at day 30 were never reviewed.
//
//   npm run eval:reminders   (EVAL_SIM_LEARNERS, EVAL_SIM_SEED, EVAL_SIM_LEARN_SCALE as for eval:sim)
// ─────────────────────────────────────────────────────────────────────────────

import { isDue, type ConceptState } from '@alp/engine';
import { planReminder, wasIgnored } from '../../../apps/web/src/server/reminders/plan';
import { finish, fmt, type Metric } from '../lib/report';
import { mean, rng, type Rng } from '../lib/stats';
import { runPolicy, type SimSchedule } from './run';

const SEED = Number(process.env.EVAL_SIM_SEED ?? 2026);
const HORIZON = 30;
const QUESTIONS = 12;
const DAY = 86_400_000;
const HABIT = { min: 0.1, max: 0.4 };

interface Condition {
  name: string;
  /** P(a reminded learner studies that day); null = no reminders. */
  respond: number | null;
}

interface Outcome {
  condition: Condition;
  lateness: number[];
  neverReviewed: number;
  episodes: number;
  studyDays: number[];
  reminders: number[];
  remindedSessions: number[];
  ret30: number[];
  gain: number[];
  mastered: number[];
  droppedOut: boolean[];
}

function study(c: Condition): Outcome {
  const habit = new Map<number, { p: number; days: Rng; respond: Rng }>();
  const learnerState = new Map<
    number,
    { lastReminderAt: Date | null; lastActiveAt: Date | null; ignored: number; studyDays: number; reminders: number; remindedSessions: number }
  >();
  const open = new Map<string, number>(); // learner|concept → due time (ms)
  const lateness: number[] = [];

  const learner = (id: number) => {
    if (!habit.has(id)) {
      const r = rng(SEED * 7919 + id);
      habit.set(id, { p: HABIT.min + (HABIT.max - HABIT.min) * r.next(), days: rng(SEED * 104_729 + id), respond: rng(SEED * 1_299_709 + id) });
      learnerState.set(id, { lastReminderAt: null, lastActiveAt: null, ignored: 0, studyDays: 0, reminders: 0, remindedSessions: 0 });
    }
    return { h: habit.get(id)!, s: learnerState.get(id)! };
  };

  const schedule: SimSchedule = {
    horizon: HORIZON,
    questionsPerSession: QUESTIONS,
    studyToday({ learner: id, states, now }) {
      const { h, s } = learner(id);
      const due = Object.values(states).filter((st: ConceptState) => isDue(st.memory, now));
      for (const st of due) {
        const key = `${id}|${st.conceptId}`;
        if (!open.has(key)) open.set(key, new Date(st.memory!.due).getTime());
      }
      let go = h.days.next() < h.p;
      if (!go && c.respond != null) {
        const decision = planReminder({
          enabled: true,
          timezone: 'UTC',
          now,
          due: due.length,
          lastReminderAt: s.lastReminderAt,
          lastActiveAt: s.lastActiveAt,
          ignored: s.ignored,
        });
        if (decision.send) {
          s.ignored = wasIgnored(s.lastReminderAt, s.lastActiveAt) ? s.ignored + 1 : 0;
          s.lastReminderAt = now;
          s.reminders++;
          go = h.respond.next() < c.respond;
          if (go) s.remindedSessions++;
        }
      }
      if (go) {
        s.studyDays++;
        s.lastActiveAt = new Date(now.getTime() + 3_600_000);
      }
      return go;
    },
  };

  const res = runPolicy(
    'engine',
    {
      answer({ learner: id, conceptId, now }) {
        const key = `${id}|${conceptId}`;
        const due = open.get(key);
        if (due == null) return;
        lateness.push((now.getTime() - due) / DAY);
        open.delete(key);
      },
    },
    schedule,
  );

  const ls = [...learnerState.values()];
  return {
    condition: c,
    lateness,
    neverReviewed: open.size,
    episodes: lateness.length + open.size,
    studyDays: ls.map((s) => s.studyDays),
    reminders: ls.map((s) => s.reminders),
    remindedSessions: ls.map((s) => s.remindedSessions),
    ret30: res.ret30,
    gain: res.gain,
    mastered: res.masteredEnd,
    droppedOut: res.droppedOut,
  };
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
const onTime = (o: Outcome) => o.lateness.filter((d) => d <= 1).length / o.episodes;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function main() {
  const startedAt = new Date().toISOString();
  const conditions: Condition[] = [
    { name: 'No reminders', respond: null },
    { name: 'Reminders, 15% respond', respond: 0.15 },
    { name: 'Reminders, 30% respond', respond: 0.3 },
    { name: 'Reminders, 50% respond', respond: 0.5 },
  ];
  const out = conditions.map((c) => {
    const t = Date.now();
    const o = study(c);
    console.log(`${c.name}: on time ${fmt(onTime(o), 'pct')}, ${o.episodes} episodes (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    return o;
  });
  const [none, , mid] = out as [Outcome, Outcome, Outcome, Outcome];

  const metrics: Metric[] = [
    { name: 'Reviews on time, no reminders (within a day of due)', value: onTime(none), format: 'pct', note: `${none.episodes} review episodes` },
    { name: 'Reviews on time, reminders at 30% response', value: onTime(mid), format: 'pct', note: `${mid.episodes} review episodes` },
    {
      name: 'Never reviewed by day 30, no reminders → reminders (30%)',
      value: mid.neverReviewed / mid.episodes - none.neverReviewed / none.episodes,
      format: 'pct',
    },
    {
      name: 'Recall 30 days after day 30, reminders (30%) − none',
      value: mean(mid.ret30) - mean(none.ret30),
      format: 'num',
      note: 'probability points as a fraction',
    },
    { name: 'Reminders per learner over 30 days (30% response)', value: mean(mid.reminders), format: 'num' },
    { name: 'Extra study days per reminder (30% response)', value: sum(mid.remindedSessions) / Math.max(1, sum(mid.reminders)), format: 'num' },
  ];

  finish({
    suite: 'reminders',
    startedAt,
    config: { seed: SEED, horizonDays: HORIZON, questionsPerSession: QUESTIONS, habit: HABIT, learnScale: Number(process.env.EVAL_SIM_LEARN_SCALE ?? 1) },
    metrics,
    tables: [
      {
        title: 'Conditions (engine policy, same learners and habit days)',
        header: [
          'Condition',
          'On time',
          'Median days late',
          'Never reviewed',
          'Study days / learner',
          'Reminders / learner',
          'Recall +30d',
          'Skill gain',
          'Mastered',
          'Dropped out',
        ],
        rows: out.map((o) => [
          o.condition.name,
          fmt(onTime(o), 'pct'),
          fmt(median(o.lateness)),
          fmt(o.neverReviewed / o.episodes, 'pct'),
          fmt(mean(o.studyDays)),
          fmt(mean(o.reminders)),
          fmt(mean(o.ret30)),
          fmt(mean(o.gain)),
          fmt(mean(o.mastered)),
          fmt(o.droppedOut.filter(Boolean).length / o.droppedOut.length, 'pct'),
        ]),
      },
    ],
    notes: [
      'Not gated. The response rates are assumptions, not measurements: the pilot (Phase K) measures the real one from reminder_log against practice.',
      'Reminders use the production rule (apps/web/src/server/reminders/plan.ts): only when a review is due, at most one a day, not after practice that day, weekly after three ignored.',
      'Learners study on their own habit (10–40% of days, drawn per learner); habit days come from a separate random stream, so they are the same in every condition.',
    ],
  });
}

main();
