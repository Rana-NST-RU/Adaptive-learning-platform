// Copy for a practice session that has no question to show yet (a new
// agent-built course, or a concept whose pool ran dry). Honest about a
// failed attempt rather than promising "under a minute" forever (Step 34).

import type { StepView } from '@/server/learner/service';

/** What the learner reads while a concept has no questions yet; honest about failures. */
export function waitingCopy(status: StepView['questions'], concept: string): [string, string] {
  if (status === 'delayed') {
    return [
      `We couldn’t write your questions for ${concept} just now`,
      'Our question writer is busy or at its limit for the moment. We’ll try again in a few minutes. You can wait here, or come back later and pick up where you left off.',
    ];
  }
  if (status === 'unavailable') {
    return [`There are no questions for ${concept} yet`, 'Questions for this course are written by AI, which isn’t switched on here. Try a ready-made course instead.'];
  }
  return [
    `Your questions for ${concept} are being written and checked`,
    'The Item Author drafts them and the Verifier solves each one blind before you see it. This usually takes under a minute.',
  ];
}
