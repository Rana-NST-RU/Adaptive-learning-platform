// ─────────────────────────────────────────────────────────────────────────────
// Diagnostician agent (docs/ARCHITECTURE.md §3 #3).
//  • gradeOpenResponse: grades free-text answers that the exact-match rule
//    can't, on the hot path (one low-effort structured call).
//  • diagnoseRecurring: when the engine sees the same misconception twice,
//    reads the learner's recent wrong answers on that concept and writes a
//    concise diagnosis into long-term learner memory, which the Tutor, Author
//    and Director read.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db';
import { appendMemory } from '../learner/memory';
import { gradeAnswer, gradeToCorrect, type Grade } from './grader';
import { structured, withAgentRun } from './runtime';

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

export const Diagnosis = z.object({
  diagnosis: z.string().max(300).describe('What the learner seems to believe, in one or two sentences, written as a note for other tutors'),
  evidence: z.string().max(300),
  remediation: z.string().max(300).describe('The most promising way to address it next time'),
  confidence: z.number().min(0).max(1),
});

const DIAGNOSIS_SYSTEM = `You are the Diagnostician on an adaptive learning platform. From a learner's recent wrong answers on one concept, infer the underlying misconception precisely (not just "doesn't understand X"), cite the evidence, and suggest the single most promising remediation (a contrasting example, a worked example, a specific question type). Your note is read by other agents (tutor, question author, planner), not by the learner. Be concrete and brief. If the evidence is thin, say so and lower confidence.`;

export async function diagnoseRecurring(args: { userId: string; conceptId: string; misconceptionId: string }) {
  const concept = await db.query.concepts.findFirst({ where: eq(schema.concepts.id, args.conceptId) });
  if (!concept) return null;
  const mis = concept.misconceptions.find((m) => m.id === args.misconceptionId);

  const wrong = await db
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
  if (wrong.length === 0) return null;

  const evidence = wrong
    .map((w, i) => {
      const chosen = w.options.find((o) => o.id === w.response)?.text ?? w.response;
      const right = w.options.find((o) => o.id === w.answer)?.text ?? w.answer;
      return `${i + 1}. Q: ${w.stem}\n   chose: "${chosen}" (tag: ${w.misconceptionId ?? 'none'}, confidence ${w.confidence ?? '?'}/4)\n   correct: "${right}"`;
    })
    .join('\n');

  return withAgentRun(
    { agent: 'diagnostician', trigger: 'misconception_repeat', userId: args.userId, input: args },
    async (run) => {
      const d = await structured(run, {
        system: DIAGNOSIS_SYSTEM,
        prompt: `Concept: ${concept.name}\nFlagged misconception: ${mis ? `${mis.id}: ${mis.description}` : args.misconceptionId}\n\nRecent wrong answers (newest first):\n${evidence}`,
        schema: Diagnosis,
        effort: 'medium',
        maxTokens: 4_000,
      });
      await appendMemory(args.userId, 'diagnostician', `${concept.name}: ${d.diagnosis} Next time: ${d.remediation}`);
      return { output: d, summary: `Spotted a pattern in ${concept.name}: ${(mis ? mis.description[0]!.toLowerCase() + mis.description.slice(1) : 'a recurring mix-up')}` };
    },
  );
}
