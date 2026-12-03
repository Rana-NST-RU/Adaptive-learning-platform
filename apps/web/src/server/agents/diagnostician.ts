// ─────────────────────────────────────────────────────────────────────────────
// Diagnostician agent (docs/ARCHITECTURE.md §3 #3).
//  • gradeOpenResponse: grades free-text answers that the exact-match rule
//    can't, on the hot path (one low-effort structured call).
//  • diagnoseRecurring: when the engine sees the same misconception twice,
//    reads the learner's recent wrong answers on that concept and writes a
//    concise diagnosis into long-term learner memory, which the Tutor, Author
//    and Director read (core and guards in diagnose.ts).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '../db';
import { appendMemory } from '../learner/memory';
import { gradeAnswer, gradeToCorrect, type Grade } from './grader';
import { diagnose, Diagnosis, memoryNote, type DiagnosisEvidence } from './diagnose';
import { withAgentRun } from './runtime';

// ── Open-response grading ──────────────────────────────────────────────────
// The prompt, rule and catalogue check live in grader.ts (no database), which
// the eval runs as is.

export { gradeToCorrect, type Grade };

export async function gradeOpenResponse(args: {
  userId: string;
  item: typeof schema.items.$inferSelect;
  concept: typeof schema.concepts.$inferSelect;
  response: string;
}): Promise<Grade> {
  return withAgentRun(
    { agent: 'diagnostician', trigger: 'grade_open_response', userId: args.userId, input: { itemId: args.item.id, response: args.response.slice(0, 500) } },
    async (run) => {
      const g = await gradeAnswer(run, args.concept, args.item, args.response);
      return { output: g, summary: `Checked your written answer on ${args.concept.name}` };
    },
  );
}

// ── Recurring-misconception diagnosis ──────────────────────────────────────
// Prompt, guards and note format live in diagnose.ts (no database).

export { Diagnosis };

export async function diagnoseRecurring(args: { userId: string; conceptId: string; misconceptionId: string }) {
  const concept = await db.query.concepts.findFirst({ where: eq(schema.concepts.id, args.conceptId) });
  if (!concept) return null;
  const mis = concept.misconceptions.find((m) => m.id === args.misconceptionId);

  const rows = await db
    .select({
      stem: schema.items.stem,
      options: schema.items.options,
      answer: schema.items.answer,
      response: schema.attempts.response,
      misconceptionId: schema.attempts.misconceptionId,
      confidence: schema.attempts.confidence,
    })
    .from(schema.attempts)
    .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
    .where(and(eq(schema.attempts.userId, args.userId), eq(schema.attempts.conceptId, args.conceptId), eq(schema.attempts.correct, false)))
    .orderBy(desc(schema.attempts.createdAt))
    .limit(8);
  if (rows.length === 0) return null;

  const evidence: DiagnosisEvidence = {
    concept: { name: concept.name, misconceptions: concept.misconceptions },
    flagged: args.misconceptionId,
    wrong: rows.map((w) => {
      const option = w.options.find((o) => o.id === w.response);
      return {
        stem: w.stem,
        chosen: option?.text ?? w.response,
        correct: w.options.find((o) => o.id === w.answer)?.text ?? w.answer,
        tag: w.misconceptionId,
        confidence: w.confidence,
        freeText: !option,
      };
    }),
  };

  return withAgentRun(
    { agent: 'diagnostician', trigger: 'misconception_repeat', userId: args.userId, input: args },
    async (run) => {
      const { diagnosis, raw } = await diagnose(run, evidence);
      await appendMemory(args.userId, 'diagnostician', memoryNote(concept.name, diagnosis));
      return {
        output: { ...diagnosis, answers: rows.length, rawConfidence: raw.confidence, rawMisconceptionId: raw.misconceptionId },
        summary: `Spotted a pattern in ${concept.name}: ${mis ? mis.description[0]!.toLowerCase() + mis.description.slice(1) : 'a recurring mix-up'}`,
      };
    },
  );
}
