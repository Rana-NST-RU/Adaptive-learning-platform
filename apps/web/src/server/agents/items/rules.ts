// ─────────────────────────────────────────────────────────────────────────────
// Deterministic rules for agent-written items. No LLM calls here, so this is
// unit-tested directly (items/rules.test.ts) and shared by the Author's
// submit tool, the Verifier decision and the eval harness.
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod';
import { containsAnswer, equalNumbers, normaliseAnswer, numbersIn, numericValue } from '../answers';

export const DraftOption = z.object({
  text: z.string().min(1).max(400).describe('Option text, without a leading letter'),
  correct: z.boolean(),
  misconceptionId: z
    .string()
    .nullable()
    .describe('For a wrong option: the id of the misconception it represents, from the catalogue. null for the correct option.'),
  feedback: z.string().min(1).max(400).describe('Shown when a learner picks this option. For wrong options: why it is tempting and why it is wrong.'),
});

export const DraftItem = z.object({
  stem: z.string().min(10).max(800).describe('The question. Do not put code here; use `code`.'),
  code: z.string().max(2000).nullable().describe('Optional code snippet the question refers to'),
  codeLanguage: z.string().max(20).nullable(),
  options: z.array(DraftOption).min(2).max(5),
  explanation: z.string().min(20).max(1200).describe('Why the correct answer is correct, at the level of the learner'),
  hints: z.array(z.string().min(5).max(300)).min(2).max(3).describe('Escalating hints. The first nudges thinking; the last almost gives the method, never the answer.'),
  level: z.number().int().min(1).max(5).describe('Difficulty 1 (recall) … 5 (transfer to a novel problem)'),
  bloom: z.enum(['remember', 'understand', 'apply', 'analyze', 'evaluate']),
  citations: z.array(z.string()).describe('Ids of knowledge chunks that support the facts in this item'),
});
export type DraftItem = z.infer<typeof DraftItem>;

/**
 * A short-answer item (Step 40): one short answer a learner types. The exact
 * rule (answers.ts) accepts the answer and its listed spellings; the Grader
 * judges any other phrasing.
 */
export const DraftShortAnswer = z.object({
  stem: z.string().min(10).max(800).describe('The question. It must have exactly one short answer: a value, a term, an output or a Big-O. Do not put code here; use `code`.'),
  code: z.string().max(2000).nullable().describe('Optional code snippet the question refers to'),
  codeLanguage: z.string().max(20).nullable(),
  answer: z.string().min(1).max(60).describe('The reference answer, as short as possible: at most 6 words'),
  acceptable: z
    .array(z.string().min(1).max(60))
    .max(8)
    .describe('Other ways to write the same answer that a learner may type (e.g. "n^2" for "O(n^2)"). Never a different or partial answer. Case, spacing and punctuation are already ignored.'),
  explanation: z.string().min(20).max(1200).describe('Why the answer is correct, at the level of the learner'),
  hints: z.array(z.string().min(5).max(300)).min(2).max(3).describe('Escalating hints. The first nudges thinking; the last almost gives the method, never the answer.'),
  level: z.number().int().min(1).max(5).describe('Difficulty 1 (recall) … 5 (transfer to a novel problem)'),
  bloom: z.enum(['remember', 'understand', 'apply', 'analyze', 'evaluate']),
  citations: z.array(z.string()).describe('Ids of knowledge chunks that support the facts in this item'),
});
export type DraftShortAnswer = z.infer<typeof DraftShortAnswer>;

/**
 * A coding exercise (Step 47): write a Python function, graded by running its
 * tests in the sandbox. The submit tool runs the reference solution and the
 * starter code against the tests before accepting (code/exercise.ts).
 */
export const DraftCodeExercise = z.object({
  stem: z
    .string()
    .min(20)
    .max(1500)
    .describe('The task: what the function takes and returns, the constraints, and the complexity to aim for. Refer to the function by name in `backticks`.'),
  entry: z.string().min(1).max(64).describe('The function name, e.g. two_sum'),
  starter: z.string().min(10).max(2000).describe('Starter code: the signature, a comment on what to return, and `pass`. It must not solve the task.'),
  reference: z.string().min(10).max(4000).describe('A correct, efficient reference solution in Python 3, standard library only.'),
  tests: z
    .array(
      z.object({
        args: z.array(z.any()).describe('The positional arguments, as JSON values'),
        expected: z.any().describe('The return value as JSON (a tuple becomes a list). Whole numbers below 2^53.'),
        visible: z.boolean().describe('true for the 1–2 example tests shown to the learner; false for hidden tests'),
      }),
    )
    .min(4)
    .max(15)
    .describe('4–15 tests: 1–2 visible examples, the rest hidden, including edge cases (empty input, one element, duplicates, negatives) and one larger input that a slow approach would struggle with.'),
  explanation: z.string().min(20).max(1500).describe('How the reference solution works and why, including its complexity'),
  hints: z.array(z.string().min(5).max(300)).min(2).max(3).describe('Escalating hints. The first nudges thinking; the last almost gives the method, never the code.'),
  level: z.number().int().min(1).max(5).describe('Difficulty 1 (recall) … 5 (transfer to a novel problem)'),
  bloom: z.enum(['remember', 'understand', 'apply', 'analyze', 'evaluate']),
  citations: z.array(z.string()).describe('Ids of knowledge chunks that support the facts in this item'),
});
export type DraftCodeExercise = z.infer<typeof DraftCodeExercise>;

export type AnyDraft = DraftItem | DraftShortAnswer | DraftCodeExercise;
export const isCodeExercise = (d: AnyDraft): d is DraftCodeExercise => 'tests' in d;
export const isShortAnswer = (d: AnyDraft): d is DraftShortAnswer => !('options' in d) && !isCodeExercise(d);

export interface ValidationContext {
  misconceptionIds: string[];
  existingStems: string[];
  retrievedChunkIds: Set<string>;
  /** Stems already accepted in this run, for intra-batch dedupe. */
  acceptedStems?: string[];
}

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );

/** Jaccard similarity of word sets. A cheap near-duplicate detector. */
export function similarity(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export const DUPLICATE_THRESHOLD = 0.75;

/** Returns a list of problems; empty means the draft is structurally valid. */
export function validateDraft(d: DraftItem, ctx: ValidationContext): string[] {
  const errs: string[] = [];
  const correct = d.options.filter((o) => o.correct);
  if (correct.length !== 1) errs.push(`Exactly one option must be correct (found ${correct.length}).`);
  const isTf = d.options.length === 2;
  if (!isTf && d.options.length !== 4) errs.push('Multiple-choice items need exactly 4 options (or 2 for true/false).');

  const texts = d.options.map((o) => o.text.trim().toLowerCase());
  if (new Set(texts).size !== texts.length) errs.push('Option texts must be distinct.');
  else if (sameNumberAsKey(d) >= 0) errs.push(`"${d.options[sameNumberAsKey(d)]!.text}" gives the same number as the correct option, so two options are right.`);
  if (d.options.some((o) => /^[A-Da-d][).:]\s/.test(o.text))) errs.push('Do not prefix options with letters; the UI adds them.');
  // Options are shuffled when stored (shuffledOptions), so a letter or a position goes stale.
  const POSITIONAL = /\b(?:option|choice|answer)\s*\(?[a-e]\)?(?![a-z])|\([a-e]\)|\b(?:first|second|third|fourth|last) (?:option|choice|answer)\b/i;
  if ([d.explanation, ...d.options.map((o) => o.feedback)].some((t) => POSITIONAL.test(t))) {
    errs.push('Refer to options by their content, not by letter or position: options are shuffled before learners see them.');
  }
  if (d.options.some((o) => /all of the above|none of the above/i.test(o.text))) errs.push('Avoid "all/none of the above".');

  const known = new Set(ctx.misconceptionIds);
  const wrong = d.options.filter((o) => !o.correct);
  for (const o of wrong) {
    if (o.misconceptionId === null) continue;
    if (!known.has(o.misconceptionId)) errs.push(`Unknown misconceptionId "${o.misconceptionId}". Use one from the catalogue or null.`);
  }
  if (!isTf && wrong.filter((o) => o.misconceptionId !== null && known.has(o.misconceptionId)).length < 2) {
    errs.push('At least two distractors must be tagged with a catalogue misconception.');
  }
  if (correct[0] && correct[0].misconceptionId !== null) errs.push('The correct option must have misconceptionId null.');

  const correctText = correct[0]?.text.toLowerCase() ?? '';
  if (correctText.length > 12 && d.stem.toLowerCase().includes(correctText)) errs.push('The stem gives away the correct answer.');
  const lengths = d.options.map((o) => o.text.length);
  if (!isTf && correct[0] && correct[0].text.length > 1.8 * Math.max(...lengths.filter((l) => l !== correct[0]!.text.length), 1)) {
    errs.push('The correct option is much longer than the others (a giveaway). Balance option lengths.');
  }

  return [...errs, ...sharedChecks(d, ctx)];
}

/** Checks for both formats: citations were retrieved, and the stem isn't a near-duplicate. */
function sharedChecks(d: Pick<DraftItem, 'stem' | 'citations'>, ctx: ValidationContext): string[] {
  const errs: string[] = [];
  for (const c of d.citations) {
    if (!ctx.retrievedChunkIds.has(c)) errs.push(`Citation "${c}" was not returned by search_knowledge.`);
  }
  for (const s of [...ctx.existingStems, ...(ctx.acceptedStems ?? [])]) {
    if (similarity(s, d.stem) >= DUPLICATE_THRESHOLD) {
      errs.push(`Too similar to an existing question: "${s.slice(0, 90)}…". Test a different angle.`);
      break;
    }
  }
  return errs;
}

/** Problems with a coding exercise that need no run (citations, duplicates, hints that paste the solution); the sandbox checks come from verifyExercise. */
export function validateCodeExercise(d: DraftCodeExercise, ctx: ValidationContext): string[] {
  const errs: string[] = [];
  const body = d.reference.split('\n').filter((l) => l.trim() && !/^\s*def\s/.test(l)).map((l) => l.trim());
  for (const h of d.hints) if (body.some((l) => l.length > 12 && h.includes(l))) errs.push('A hint pastes a line of the reference solution. Hints guide; they never give the code.');
  if (body.some((l) => l.length > 12 && d.stem.includes(l))) errs.push('The stem contains a line of the reference solution.');
  return [...errs, ...sharedChecks(d, ctx)];
}

/**
 * How many of `count` new items should be coding exercises (Step 47): one, for
 * a concept whose bank already has Python code (so the course is about
 * programming) and no exercise yet. One per concept is enough while each
 * takes minutes; revisit with real usage.
 */
export function exercisesFor(count: number, bank: Array<{ format: string; codeLanguage: string | null }>): number {
  if (count < 2) return 0;
  const codes = bank.some((b) => b.codeLanguage === 'python' || b.format === 'code_exercise');
  return codes && !bank.some((b) => b.format === 'code_exercise') ? 1 : 0;
}

/** Returns a list of problems with a short-answer draft; empty means it is structurally valid. */
export function validateShortAnswer(d: DraftShortAnswer, ctx: ValidationContext): string[] {
  const errs: string[] = [];
  const spellings = [d.answer, ...d.acceptable].map(normaliseAnswer);
  const answer = spellings[0]!;
  if (!answer) errs.push('The answer has no letters, digits or notation once punctuation is ignored.');
  if (d.answer.trim().split(/\s+/).length > 6) errs.push('The answer must be at most 6 words. Ask for a value, a term, an output or a Big-O instead.');
  if (spellings.slice(1).some((a) => !a)) errs.push('An acceptable answer is empty once punctuation is ignored.');
  if (new Set(spellings).size !== spellings.length) {
    errs.push('Remove acceptable answers that repeat the answer or each other: case, spacing and punctuation are already ignored.');
  }
  const has = (text: string) => containsAnswer(text, answer);
  if (answer.length >= 3 && has(d.stem)) errs.push('The stem gives away the answer.');
  if (d.hints.some(has)) errs.push('A hint states the answer. Hints should lead towards it, never contain it.');
  return [...errs, ...sharedChecks(d, ctx)];
}

/**
 * Step 40: one item of a batch of 2+ is a short answer while short answers are
 * under a third of the concept's bank, so typed recall joins recognition.
 */
export function shortAnswersFor(count: number, bank: Array<{ format: string }>): number {
  if (count < 2) return 0;
  const short = bank.filter((b) => b.format === 'short_answer').length;
  return short * 3 < bank.length + count ? 1 : 0;
}

/** Elo logit → authoring level 1..5 (inverse of authoredDifficultyToLogit). */
export function levelFromLogit(logit: number): number {
  return Math.min(5, Math.max(1, Math.round(logit / 0.9 + 3)));
}

// ── Verifier ───────────────────────────────────────────────────────────────

export const BlindSolve = z.object({
  reasoning: z.string().max(1500).describe('Brief working'),
  answerIndex: z.number().int().min(0).max(4).describe('0-based index of the option you believe is correct'),
  confidence: z.number().min(0).max(1),
  ambiguity: z.array(z.string()).describe('Problems that make more than one answer defensible, or none'),
});
export type BlindSolve = z.infer<typeof BlindSolve>;

/** Blind solve of a short-answer item: the solver writes its own answer, which the grading path then marks. */
export const OpenSolve = z.object({
  reasoning: z.string().max(1500).describe('Brief working'),
  answer: z.string().max(200).describe('Your answer, as short as possible: a value, a term, an output or a Big-O'),
  confidence: z.number().min(0).max(1),
  ambiguity: z.array(z.string()).describe('Problems that make more than one answer defensible, or none'),
});
export type OpenSolve = z.infer<typeof OpenSolve>;

export const Audit = z.object({
  keyCorrect: z.boolean().describe('Is the marked answer actually correct?'),
  singleBestAnswer: z.boolean().describe('Is exactly one option defensibly correct?'),
  grounded: z.boolean().describe('Are the factual claims supported by the sources (or uncontroversial textbook facts)?'),
  distractorsMatchMisconceptions: z.boolean(),
  estimatedLevel: z.number().int().min(1).max(5),
  issues: z.array(z.string()),
  verdict: z.enum(['accept', 'repair', 'reject']),
  repairedExplanation: z.string().nullable().describe('Only when verdict = repair and the explanation needs fixing: an improved explanation. Otherwise null'),
  retags: z
    .array(z.object({ optionIndex: z.number().int().min(0).max(4), misconceptionId: z.string().nullable() }))
    .describe('Only when verdict = repair and a distractor is mis-tagged: its correct misconception id from the catalogue, or null if none fits. Otherwise empty'),
});
export type Audit = z.infer<typeof Audit>;

export interface Decision {
  accept: boolean;
  level: number;
  notes: string;
}

/**
 * Acceptance rule: the blind solver must independently reach the key, and the
 * audit must confirm correctness and a single best answer.
 */
export function decide(draft: DraftItem, blind: BlindSolve, audit: Audit): Decision {
  const keyIndex = draft.options.findIndex((o) => o.correct);
  const reasons: string[] = [];
  if (blind.answerIndex !== keyIndex) reasons.push(`blind solver chose option ${blind.answerIndex}, key is ${keyIndex}`);
  if (!audit.keyCorrect) reasons.push('audit: key incorrect');
  if (!audit.singleBestAnswer) reasons.push('audit: more than one defensible answer');
  if (!audit.grounded) reasons.push('audit: not grounded in sources');
  if (audit.verdict === 'reject') reasons.push('audit verdict: reject');
  if (blind.ambiguity.length > 0 && blind.confidence < 0.6) reasons.push('blind solver flagged ambiguity with low confidence');
  const twin = sameNumberAsKey(draft);
  if (twin >= 0) reasons.push(`option ${twin} gives the same number as the key`);

  const level = Math.round((draft.level + audit.estimatedLevel) / 2);
  const repairs = [audit.repairedExplanation ? 'explanation' : '', audit.retags.length ? `${audit.retags.length} tag(s)` : ''].filter(Boolean);
  const accepted = audit.verdict === 'repair' && repairs.length ? `ACCEPTED after repair (${repairs.join(', ')}): blind solve matched key` : 'ACCEPTED: blind solve matched key; audit passed';
  const notes = [
    reasons.length ? `REJECTED: ${reasons.join('; ')}` : accepted,
    ...audit.issues.map((i) => `issue: ${i}`),
    ...blind.ambiguity.map((a) => `ambiguity: ${a}`),
  ].join('\n');
  return { accept: reasons.length === 0, level, notes };
}

/**
 * A wrong option whose only number equals the key's (Step 48: "In other words:
 * 10000" beside "10000", or 0.5 beside 1/2) makes two answers right. The audit
 * saw this in the probability run but repaired the tag instead of rejecting,
 * so it is checked without a model. Index of the first such option, or -1.
 */
/** "Less than 1/2" or "not 3" beside a key of 1/2 or 3 is a different answer, not a twin. */
const COMPARES = /\b(?:not|less|more|greater|fewer|than|least|most|over|under|between|above|below|except|never)\b|[<>≤≥≠]/i;

export function sameNumberAsKey(draft: Pick<DraftItem, 'options'>): number {
  const key = draft.options.find((o) => o.correct);
  if (!key || !numericValue(key.text)) return -1; // only a key that is just a number: "O(n^2)" holds a 2 but isn't one
  return draft.options.findIndex((o) => {
    if (o.correct) return false;
    const nums = numbersIn(o.text);
    return nums.length === 1 && equalNumbers(nums[0]!, key.text) && !COMPARES.test(o.text);
  });
}

/**
 * Acceptance rule for a short answer: the blind solver's own answer must be
 * accepted by the production grading path (exact rule, then the Grader), and
 * the audit must confirm the key and that only one answer is right.
 */
export function decideShortAnswer(draft: DraftShortAnswer, blind: OpenSolve, blindCredited: boolean, audit: Audit): Decision {
  const reasons: string[] = [];
  if (!blindCredited) reasons.push(`blind solver answered "${blind.answer.slice(0, 80)}", which grading did not accept against "${draft.answer}"`);
  if (!audit.keyCorrect) reasons.push('audit: key incorrect');
  if (!audit.singleBestAnswer) reasons.push('audit: more than one defensible answer');
  if (!audit.grounded) reasons.push('audit: not grounded in sources');
  if (audit.verdict === 'reject') reasons.push('audit verdict: reject');
  if (blind.ambiguity.length > 0 && blind.confidence < 0.6) reasons.push('blind solver flagged ambiguity with low confidence');

  const level = Math.round((draft.level + audit.estimatedLevel) / 2);
  const accepted = audit.verdict === 'repair' && audit.repairedExplanation ? 'ACCEPTED after repair (explanation): blind answer graded correct' : 'ACCEPTED: blind answer graded correct; audit passed';
  const notes = [
    reasons.length ? `REJECTED: ${reasons.join('; ')}` : accepted,
    ...audit.issues.map((i) => `issue: ${i}`),
    ...blind.ambiguity.map((a) => `ambiguity: ${a}`),
  ].join('\n');
  return { accept: reasons.length === 0, level, notes };
}

/**
 * Apply the audit's repairs (verdict "repair") to a draft: the rewritten
 * explanation and corrected distractor tags. A tag outside the catalogue
 * becomes null (untagged), and the correct option is never retagged.
 */
export function applyRepairs(draft: DraftItem, audit: Audit, catalogue: string[]): DraftItem {
  if (audit.verdict !== 'repair') return draft;
  const known = new Set(catalogue);
  const options = draft.options.map((o, i) => {
    const fix = audit.retags.find((r) => r.optionIndex === i);
    if (!fix || o.correct) return o;
    return { ...o, misconceptionId: fix.misconceptionId && known.has(fix.misconceptionId) ? fix.misconceptionId : null };
  });
  return { ...draft, explanation: audit.repairedExplanation?.trim() || draft.explanation, options };
}

/**
 * Display order for an agent-written item. Models tend to put the key first
 * (every Groq-written Git question had answer "a", Step 34), and a fixed spot
 * teaches "pick the first one". The order is a Fisher–Yates shuffle seeded by
 * the stem, so it is reproducible. True/false stays as written, and "all / none
 * of the above" options stay last.
 */
export function shuffledOptions<T extends { text: string }>(options: T[], seed: string): T[] {
  if (options.length <= 2) return options;
  const pinned = (o: T) => /\b(?:all|none|both|neither) of (?:the )?(?:above|these)\b/i.test(o.text);
  const free = options.filter((o) => !pinned(o));
  // FNV-1a hash of the seed, then mulberry32.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rand = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = free.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [free[i], free[j]] = [free[j]!, free[i]!];
  }
  return [...free, ...options.filter(pinned)];
}
