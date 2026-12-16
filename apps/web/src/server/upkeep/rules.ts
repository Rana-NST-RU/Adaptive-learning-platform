// When a question's own statistics say it shouldn't be served (Phase J item
// upkeep, docs/ARCHITECTURE.md §4.22). Pure, so it is unit-tested directly,
// including its false-alarm rate on simulated healthy questions;
// upkeep/service.ts supplies the rows.
//
// Judged on each learner's first answer only: repeats are memory, and one keen
// learner mustn't decide a question's fate.

/** First answers (one per learner) before any judgement. */
export const MIN_LEARNERS = 30;
/** Right and wrong answers each needed to compare who gave them. */
const MIN_PER_SIDE = 8;
/** Calibrated difficulty beyond ±this is no use to anyone: about 95% or 5% success for an average learner. */
export const EXTREME_LOGITS = 3;
/** How surely (z) the stronger learners must be the ones getting it wrong. Strict, because every question is tested daily. */
const MISFIT_Z = -3;
/** How surely (z) a wrong option must beat the key. */
const KEY_Z = 2;
/** P(known) lead of the learners choosing the key that marks the rival option as a popular misconception, not the true answer. */
const KEY_KNOWS_MORE = 0.1;
/** Too easy or too hard questions stay if the concept would be left with fewer than this many. */
export const MIN_BANK = 4;

export interface FirstAnswer {
  response: string;
  correct: boolean;
  /** The engine's P(known) for this learner on this concept before they answered. */
  knew: number;
}

export interface UpkeepItem {
  options: Array<{ id: string; text: string }>;
  answer: string;
  difficulty: number;
  timesServed: number;
  /** A teacher or admin approved, edited or wrote it: their view on difficulty stands. */
  reviewed: boolean;
}

export type Fault =
  | { kind: 'wrong_key'; option: string; picked: number; key: number }
  | { kind: 'misfit'; right: number; wrong: number }
  | { kind: 'too_easy' }
  | { kind: 'too_hard' };

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const variance = (xs: number[]) => {
  const m = mean(xs);
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
};

/** What is wrong with a question, or null. Broken questions come before badly pitched ones. */
export function faultOf(item: UpkeepItem, answers: FirstAnswer[]): Fault | null {
  if (answers.length < MIN_LEARNERS) return null;

  // Likely wrong key: a "wrong" option beats the key, and the learners choosing the key don't clearly know more.
  // (A popular misconception also beats the key, but it attracts learners who know less.)
  if (item.options.length) {
    const key = answers.filter((a) => a.response === item.answer);
    for (const o of item.options) {
      if (o.id === item.answer) continue;
      const picks = answers.filter((a) => a.response === o.id);
      const z = (picks.length - key.length) / Math.sqrt(picks.length + key.length || 1);
      if (z < KEY_Z) continue;
      if (!key.length || mean(key.map((a) => a.knew)) - mean(picks.map((a) => a.knew)) < KEY_KNOWS_MORE) {
        return { kind: 'wrong_key', option: o.text, picked: picks.length, key: key.length };
      }
    }
  }

  // Misfit (negative discrimination): learners who know more do worse on it.
  const right = answers.filter((a) => a.correct).map((a) => a.knew);
  const wrong = answers.filter((a) => !a.correct).map((a) => a.knew);
  if (right.length >= MIN_PER_SIDE && wrong.length >= MIN_PER_SIDE) {
    const se = Math.sqrt(variance(right) / right.length + variance(wrong) / wrong.length);
    if (se > 0 && (mean(right) - mean(wrong)) / se <= MISFIT_Z) return { kind: 'misfit', right: mean(right), wrong: mean(wrong) };
  }

  if (!item.reviewed && item.timesServed >= MIN_LEARNERS && Math.abs(item.difficulty) >= EXTREME_LOGITS) {
    return { kind: item.difficulty < 0 ? 'too_easy' : 'too_hard' };
  }
  return null;
}

/** Broken questions mislead learners and always go; badly pitched ones only if enough are left. */
export const isBroken = (f: Fault) => f.kind === 'wrong_key' || f.kind === 'misfit';

export function faultText(f: Fault): string {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  switch (f.kind) {
    case 'wrong_key':
      return `the key may be wrong: ${f.picked} learners chose “${f.option}” and ${f.key} the marked answer, and they knew the concept about as well or better`;
    case 'misfit':
      return `learners who know the concept better get it wrong more often (known ${pct(f.right)} among right answers, ${pct(f.wrong)} among wrong)`;
    case 'too_easy':
      return 'almost everyone gets it right, so it tells us nothing';
    case 'too_hard':
      return 'almost nobody gets it right';
  }
}
