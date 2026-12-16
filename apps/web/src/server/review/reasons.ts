// Why a question is in the teacher's review queue (Step 53). Pure, so it is
// unit-tested directly (reasons.test.ts); review/service.ts supplies the rows.

import { authoredDifficultyToLogit } from '@alp/engine';
import { levelFromLogit } from '../agents/items/rules';

/** Answers since the last review before the statistics are trusted. */
export const MIN_ANSWERS = 20;
/** Calibrated difficulty this far (logits) from the written level counts as drift: about one level. */
export const DRIFT_LOGITS = 0.9;
/** A wrong option nobody picked in this many answers is a dead distractor. */
export const DEAD_DISTRACTOR_ANSWERS = 30;

export interface ReviewableItem {
  status: 'draft' | 'active' | 'flagged' | 'retired' | 'rejected';
  source: 'seed' | 'agent' | 'teacher';
  format: string;
  options: Array<{ id: string; text: string }>;
  answer: string;
  difficulty: number;
  authoredLevel: number;
  timesServed: number;
  verifierNotes: string | null;
  reviewedAt: Date | null;
}

/** Answers since the last review: total, and how often each option id was chosen. */
export interface AnswerStats {
  answers: number;
  picks: Record<string, number>;
}

export type Reason =
  | { kind: 'flagged'; why: string | null }
  | { kind: 'rejected'; notes: string | null }
  | { kind: 'unreviewed' }
  | { kind: 'doubts' }
  | { kind: 'drift'; written: number; plays: number }
  | { kind: 'dead_distractor'; option: string };

/** The Verifier accepted but noted problems: an issue, an ambiguity, or a repair it made itself. */
const DOUBTS = /^(?:issue|ambiguity):|after repair/m;

/** Starts the note item upkeep (upkeep/service.ts) leaves on a question it withdrew. */
export const WITHDRAWN = 'withdrawn: ';
const withdrawnWhy = (notes: string | null) =>
  notes
    ?.split('\n')
    .findLast((l) => l.startsWith(WITHDRAWN))
    ?.slice(WITHDRAWN.length) ?? null;

export function reviewReasons(item: ReviewableItem, stats: AnswerStats): Reason[] {
  if (item.status === 'retired' || item.status === 'draft') return [];
  if (item.status === 'flagged') return [{ kind: 'flagged', why: withdrawnWhy(item.verifierNotes) }];
  if (item.status === 'rejected') return [{ kind: 'rejected', notes: item.verifierNotes }];

  const reasons: Reason[] = [];
  const reviewed = item.reviewedAt !== null;
  if (!reviewed && item.source === 'agent') reasons.push({ kind: 'unreviewed' });
  if (!reviewed && item.verifierNotes && DOUBTS.test(item.verifierNotes)) reasons.push({ kind: 'doubts' });

  // Calibrated difficulty is trusted once the item has been served enough; approving resets the written level.
  if (item.timesServed >= MIN_ANSWERS && Math.abs(item.difficulty - authoredDifficultyToLogit(item.authoredLevel)) >= DRIFT_LOGITS) {
    const plays = levelFromLogit(item.difficulty);
    if (plays !== item.authoredLevel) reasons.push({ kind: 'drift', written: item.authoredLevel, plays });
  }

  if (item.options.length > 2 && stats.answers >= DEAD_DISTRACTOR_ANSWERS) {
    for (const o of item.options) if (o.id !== item.answer && !stats.picks[o.id]) reasons.push({ kind: 'dead_distractor', option: o.text });
  }
  return reasons;
}

export function reasonText(r: Reason): string {
  switch (r.kind) {
    case 'flagged':
      return r.why ? `Taken out of use: ${r.why}` : 'Flagged for review';
    case 'rejected':
      return 'Rejected by the Verifier';
    case 'unreviewed':
      return 'Written by the Author, not yet reviewed';
    case 'doubts':
      return 'The Verifier accepted it with doubts';
    case 'drift':
      return `Written as level ${r.written}, plays like level ${r.plays}`;
    case 'dead_distractor':
      return `Nobody picks “${r.option}”`;
  }
}
