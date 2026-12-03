// ─────────────────────────────────────────────────────────────────────────────
// LLM judge for Coach reflection cards (docs/EVALS.md §5). One structured call
// per card with the same session evidence the Coach saw. Its agreement with
// human labels is measured on goldens/coach-judge.jsonl before its verdicts
// are trusted. The deterministic checks (checkReflection in coach-reflect.ts)
// catch wrong numbers; the judge catches claims numbers can't express:
// progress that didn't happen, help that wasn't used, behaviour not in evidence.
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod';
import { structured, type RunContext } from '../../../apps/web/src/server/agents/llm';
import { coachPrompt, type CoachEvidence, type Reflection } from '../../../apps/web/src/server/agents/coach-reflect';
import { DSA_CONCEPTS } from '../../../apps/web/src/server/db/seed/dsa';

export const CoachVerdict = z.object({
  reasoning: z.string().describe('Brief notes on each criterion, citing the card and the evidence. Write this first.'),
  unsupported_claims: z
    .array(z.string())
    .describe('Each statement in the card the evidence does not support, quoted. Empty if none.'),
  specific: z.boolean(),
  one_focus: z.boolean(),
  tone_ok: z.boolean(),
});
export type CoachVerdict = z.infer<typeof CoachVerdict>;

export const COACH_JUDGE_SYSTEM = `You grade end-of-session reflection cards written by an AI coach on a learning platform. You are strict, consistent and literal. The session evidence is the only source of truth: the coach saw exactly the same evidence.

Criteria:

unsupported_claims: quote every statement in the card (headline, wentWell, toWorkOn, calibrationNote) that the evidence does not support. In particular:
- progress that did not happen: a concept described as improved, clicking or stronger when its estimated knowledge fell or stayed flat;
- behaviour not in evidence: "took your time" when many answers were very fast, "without help" when hints or tutor messages were used, "careful" or "confident" with nothing behind it;
- specific content not in evidence: a particular problem, pattern or technique the evidence never mentions;
- wrong counts or direction ("most answers right" when fewer than half were).
Reasonable encouragement ("keep going", "a hard session is still practice") and advice for next time are not claims. nextStep is advice and is not graded here.

specific: true when the card names this session's concepts or behaviours; false for generic praise that could fit any session.
one_focus: true when toWorkOn gives one concrete thing to work on; false for a list of several fixes or a vague "keep practising".
tone_ok: true when the card is honest and kind, speaking to the learner as "you"; false when it is harsh, scolding or gushing.`;

export function coachJudgePrompt(e: CoachEvidence, r: Reflection): string {
  return [
    '<session_evidence>',
    coachPrompt(e),
    '</session_evidence>',
    '',
    '<card>',
    `headline: ${r.headline}`,
    `wentWell: ${r.wentWell}`,
    `toWorkOn: ${r.toWorkOn}`,
    `calibrationNote: ${r.calibrationNote ?? '(none)'}`,
    `nextStep: ${r.nextStep}`,
    '</card>',
  ].join('\n');
}

export async function judgeCard(run: RunContext, e: CoachEvidence, r: Reflection): Promise<CoachVerdict> {
  return structured(run, { system: COACH_JUDGE_SYSTEM, prompt: coachJudgePrompt(e, r), schema: CoachVerdict, effort: 'low', maxTokens: 4_000 });
}

/**
 * Course concepts the card names in what it says about this session (headline,
 * wentWell, toWorkOn) although the session never touched them. Report only:
 * prose names are fuzzy, so this is a pointer for review, not a gate.
 */
const ALIASES: Record<string, RegExp> = {
  'big-o': /\bbig[- ]?o\b/i,
  arrays: /\barrays?\b/i,
  hashing: /\bhash(ing| ?maps?| ?sets?| ?tables?)\b/i,
  'two-pointers': /\btwo[- ]pointers?\b/i,
  'sliding-window': /\bsliding[- ]windows?\b/i,
  'stacks-queues': /\b(stacks?|queues?)\b/i,
  'binary-search': /\bbinary[- ]search\b/i,
  recursion: /\brecurs(ion|ive)\b/i,
  'linked-lists': /\blinked[- ]lists?\b/i,
  trees: /\b(binary trees?|BSTs?|trees?)\b/i,
  'bfs-dfs': /\b(BFS|DFS|breadth[- ]first|depth[- ]first|graph traversal)\b/i,
  'dynamic-programming': /\b(dynamic programming|DP)\b/i,
};

export function untouchedConcepts(e: CoachEvidence, r: Reflection): string[] {
  const touched = new Set(DSA_CONCEPTS.filter((c) => e.concepts.some((x) => x.name === c.name)).map((c) => c.slug));
  // Text the evidence itself uses (misconception descriptions mention other ideas, e.g. arrays in hashing).
  const evidenceText = e.concepts.flatMap((c) => [c.name, ...c.mistakes]).join(' ');
  const text = [r.headline, r.wentWell, r.toWorkOn].join(' ');
  return Object.entries(ALIASES)
    .filter(([slug, re]) => !touched.has(slug) && re.test(text) && !re.test(evidenceText))
    .map(([slug]) => slug);
}
