// ─────────────────────────────────────────────────────────────────────────────
// Item pipeline: Author → Verifier (per item) → bank. Coding exercises
// (Step 47) are verified by running them: the reference passes every test and
// the starter code doesn't (code/exercise.ts), with no model call.
// Accepted items go live with an Elo difficulty from the reconciled level and
// are calibrated online from real answers. Rejected drafts are kept (status
// 'rejected') with verifier notes, as eval data.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { authoredDifficultyToLogit } from '@alp/engine';
import { db, schema } from '../../db';
import { searchKnowledge } from '../../rag/retrieve';
import { withAgentRun } from '../runtime';
import { runItemAuthor } from './author';
import { verifyItem, verifyShortAnswer } from './verifier';
import { exercisesFor, isCodeExercise, isShortAnswer, levelFromLogit, shortAnswersFor, shuffledOptions } from './rules';
import { verifyExercise } from '../../code/exercise';

/** Don't keep growing a concept's bank beyond this without a targeted reason. */
export const MAX_ACTIVE_PER_CONCEPT = 15;

export interface GenerateRequest {
  conceptId: string;
  userId?: string | null;
  trigger: string;
  count?: number;
  idealDifficulty?: number;
  targetMisconceptionId?: string | null;
}

export interface GenerateResult {
  generated: number;
  accepted: number;
  rejected: number;
  skipped?: string;
}

export async function generateItems(req: GenerateRequest): Promise<GenerateResult> {
  const concept = await db.query.concepts.findFirst({ where: eq(schema.concepts.id, req.conceptId) });
  if (!concept) throw new Error(`Concept ${req.conceptId} not found`);

  // The Author is shown withdrawn questions too, so it doesn't write them again. Retired ones are gone from the
  // bank; flagged ones may come back after review, so they count towards its mix of formats but don't fill it.
  const known = await db
    .select({ stem: schema.items.stem, format: schema.items.format, codeLanguage: schema.items.codeLanguage, status: schema.items.status })
    .from(schema.items)
    .where(and(eq(schema.items.conceptId, concept.id), inArray(schema.items.status, ['active', 'flagged', 'retired'])));
  const existing = known.filter((i) => i.status !== 'retired');
  if (known.filter((i) => i.status === 'active').length >= MAX_ACTIVE_PER_CONCEPT && !req.targetMisconceptionId) {
    return { generated: 0, accepted: 0, rejected: 0, skipped: 'pool already full' };
  }

  const count = Math.min(5, req.count ?? 3);
  const targetLevel = levelFromLogit(req.idealDifficulty ?? 0);
  const shortAnswerCount = shortAnswersFor(count, existing);
  const codeExerciseCount = Math.min(exercisesFor(count, existing), count - shortAnswerCount - 1);

  const drafts = await withAgentRun(
    {
      agent: 'author',
      trigger: req.trigger,
      userId: req.userId,
      input: { conceptId: concept.id, count, shortAnswerCount, codeExerciseCount, targetLevel, targetMisconceptionId: req.targetMisconceptionId ?? null },
    },
    async (run) => {
      const out = await runItemAuthor(run, {
        courseId: concept.courseId,
        concept: {
          id: concept.id,
          name: concept.name,
          summary: concept.summary,
          objectives: concept.objectives,
          misconceptions: concept.misconceptions,
        },
        count,
        targetLevel,
        targetMisconceptionId: req.targetMisconceptionId,
        existingStems: known.map((e) => e.stem),
        shortAnswerCount,
        codeExerciseCount,
      });
      return { output: out, summary: `Wrote ${out.length} new question${out.length === 1 ? '' : 's'} on ${concept.name}` };
    },
  );

  let accepted = 0;
  const letters = 'abcde';
  // One draft at a time: each verification makes two parallel calls, and three
  // drafts at once (six calls) starved Groq's 8K tokens-per-minute limit (Step 34).
  for (const draft of drafts) {
    const sources = draft.citations.length
      ? (await searchKnowledge({ courseId: concept.courseId, conceptId: concept.id, query: draft.stem, k: 8 })).filter((s) =>
          draft.citations.includes(s.id),
        )
      : [];
    const verifierRun = { agent: 'verifier' as const, trigger: req.trigger, userId: req.userId, input: { conceptId: concept.id, stem: draft.stem } };
    const summary = (ok: boolean) => (ok ? `Verified a new ${concept.name} question` : `Rejected a flawed ${concept.name} question`);
    const common = {
      conceptId: concept.id,
      stem: draft.stem,
      bloom: draft.bloom,
      citations: draft.citations,
      source: 'agent' as const,
      createdBy: `agent:author`,
    };

    if (isCodeExercise(draft)) {
      const spec = { entry: draft.entry, tests: draft.tests };
      const verified = await withAgentRun(verifierRun, async () => {
        const v = await verifyExercise(spec, draft.starter, draft.reference);
        return { output: v, summary: v.ok ? `Verified a new ${concept.name} coding exercise` : `Rejected a flawed ${concept.name} coding exercise` };
      });
      await db.insert(schema.items).values({
        ...common,
        format: 'code_exercise',
        code: draft.starter,
        codeLanguage: 'python',
        answer: draft.reference,
        exercise: spec,
        explanation: draft.explanation,
        hints: draft.hints,
        authoredLevel: draft.level,
        difficulty: authoredDifficultyToLogit(draft.level),
        status: verified.ok ? 'active' : 'rejected',
        verifierNotes: verified.ok ? `Ran in the sandbox: the reference passes all ${spec.tests.length} tests; the starter code does not.` : verified.problems.join(' '),
      });
      if (verified.ok) accepted++;
      continue;
    }
    const code = { code: draft.code, codeLanguage: draft.codeLanguage };

    if (isShortAnswer(draft)) {
      const verified = await withAgentRun(verifierRun, async (run) => {
        const v = await verifyShortAnswer(run, draft, concept, sources);
        return { output: v, summary: summary(v.decision.accept) };
      });
      const d = verified.draft;
      await db.insert(schema.items).values({
        ...common,
        ...code,
        format: 'short_answer',
        answer: d.answer,
        acceptable: d.acceptable,
        explanation: d.explanation,
        hints: d.hints,
        authoredLevel: verified.decision.level,
        difficulty: authoredDifficultyToLogit(verified.decision.level),
        status: verified.decision.accept ? 'active' : 'rejected',
        verifierNotes: verified.decision.notes,
      });
      if (verified.decision.accept) accepted++;
      continue;
    }

    const verified = await withAgentRun(verifierRun, async (run) => {
      const v = await verifyItem(run, draft, concept, sources);
      return { output: v, summary: summary(v.decision.accept) };
    });
    const d = verified.draft;
    const options = shuffledOptions(d.options, d.stem);
    const answerIndex = options.findIndex((o) => o.correct);
    await db.insert(schema.items).values({
      ...common,
      ...code,
      format: d.options.length === 2 ? 'true_false' : d.code ? 'code_output' : 'mcq',
      options: options.map((o, i) => ({
        id: letters[i]!,
        text: o.text,
        misconceptionId: o.correct ? null : o.misconceptionId,
        feedback: o.feedback,
      })),
      answer: letters[answerIndex]!,
      explanation: d.explanation,
      hints: d.hints,
      authoredLevel: verified.decision.level,
      difficulty: authoredDifficultyToLogit(verified.decision.level),
      status: verified.decision.accept ? 'active' : 'rejected',
      verifierNotes: verified.decision.notes,
    });
    if (verified.decision.accept) accepted++;
  }

  return { generated: drafts.length, accepted, rejected: drafts.length - accepted };
}
