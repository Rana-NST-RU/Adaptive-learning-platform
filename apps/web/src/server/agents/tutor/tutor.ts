// ─────────────────────────────────────────────────────────────────────────────
// Tutor agent (docs/ARCHITECTURE.md §3 #6). Socratic help on the current
// question, streamed. It holds the answer key, but before the learner answers
// it guides rather than tells; a deterministic guard enforces that.
// Tone, depth and pace follow the engine's UxPolicy; personalisation comes
// from long-term learner memory. The prompt, tools and guard live in
// respond.ts (no database) so the eval harness runs the same Tutor.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db, schema } from '../../db';
import { HttpError } from '../../auth';
import { searchKnowledge } from '../../rag/retrieve';
import { appendMemory, readMemory } from '../../learner/memory';
import { memoryLines } from '../../learner/memory-prompt';
import { countTutorTurn, revealNextHint } from '../../learner/service';
import { withAgentRun } from '../runtime';
import { fenceSources } from '../fence';
import { tutorRespond } from './respond';

export { TUTOR_SYSTEM } from './respond';

export interface TutorTurn {
  userId: string;
  sessionId: string;
  itemId: string;
  message: string;
  onText: (delta: string) => void;
}

export async function runTutor(
  t: TutorTurn,
): Promise<{ reply: string; blocked: string | null; hintRevealed: boolean; /** Every hint revealed on this item so far (button and Tutor). */ hints: string[] }> {
  const session = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, t.sessionId) });
  if (!session || session.userId !== t.userId) throw new HttpError(404, 'Session not found');
  const item = await db.query.items.findFirst({ where: eq(schema.items.id, t.itemId) });
  if (!item) throw new HttpError(404, 'Item not found');
  const concept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.id, item.conceptId) }))!;
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, t.userId) });
  const memory = await readMemory(t.userId, 8);

  const attempt = await db.query.attempts.findFirst({
    where: and(eq(schema.attempts.sessionId, t.sessionId), eq(schema.attempts.itemId, t.itemId)),
    orderBy: desc(schema.attempts.createdAt),
  });
  const answered = Boolean(attempt);
  if (!answered && session.currentItemId !== t.itemId) throw new HttpError(409, 'That question is no longer active');
  if (!answered && session.currentProbe) throw new HttpError(409, 'The tutor opens once placement is done.');

  const history = await db
    .select({ role: schema.tutorMessages.role, content: schema.tutorMessages.content })
    .from(schema.tutorMessages)
    .where(and(eq(schema.tutorMessages.sessionId, t.sessionId), eq(schema.tutorMessages.itemId, t.itemId)))
    .orderBy(asc(schema.tutorMessages.createdAt))
    .limit(30);
  await db.insert(schema.tutorMessages).values({ userId: t.userId, sessionId: t.sessionId, itemId: t.itemId, role: 'user', content: t.message });
  // Asking the Tutor before answering counts as help (feeds the attempt's hintsUsed).
  if (!answered) await countTutorTurn(t.sessionId, t.itemId);
  let revealed = answered ? 0 : session.currentHints;

  return withAgentRun(
    { agent: 'tutor', trigger: 'learner_message', userId: t.userId, input: { itemId: t.itemId, answered, message: t.message.slice(0, 500) } },
    async (run) => {
      const res = await tutorRespond(
        run,
        {
          concept: { name: concept.name, summary: concept.summary, misconceptions: concept.misconceptions },
          item: { stem: item.stem, code: item.code, options: item.options, answer: item.answer, explanation: item.explanation, hints: item.hints },
          attempt: attempt ? { response: attempt.response, correct: attempt.correct } : null,
          ux: session.lastUx,
          interests: profile?.interests ?? [],
          memory: memoryLines(memory),
        },
        history,
        t.message,
        {
          async searchKnowledge(query) {
            const hits = await searchKnowledge({ courseId: concept.courseId, conceptId: concept.id, query, k: 3 });
            return hits.length ? fenceSources(hits.map((h) => ({ title: h.title, content: h.content }))) : 'Nothing relevant found.';
          },
          async noteInsight(note) {
            await appendMemory(t.userId, 'tutor', `${concept.name}: ${note}`);
          },
          async revealHint() {
            const n = await revealNextHint(t.sessionId, t.itemId, item.hints.length);
            if (n !== null) revealed = n;
            return n;
          },
        },
        { onText: t.onText },
      );

      await db.insert(schema.tutorMessages).values({ userId: t.userId, sessionId: t.sessionId, itemId: t.itemId, role: 'assistant', content: res.reply });
      return {
        output: { reply: res.reply, blocked: res.blocked, hintRevealed: res.hintsRevealed > 0, hints: item.hints.slice(0, revealed) },
        summary: res.blocked
          ? `Tutor caught itself before giving away a ${concept.name} answer`
          : `Helped you think through a ${concept.name} question`,
      };
    },
  );
}

export async function tutorHistory(userId: string, sessionId: string, itemId: string) {
  const session = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) });
  if (!session || session.userId !== userId) throw new HttpError(404, 'Session not found');
  return db
    .select({ role: schema.tutorMessages.role, content: schema.tutorMessages.content })
    .from(schema.tutorMessages)
    .where(and(eq(schema.tutorMessages.sessionId, sessionId), eq(schema.tutorMessages.itemId, itemId)))
    .orderBy(asc(schema.tutorMessages.createdAt));
}
