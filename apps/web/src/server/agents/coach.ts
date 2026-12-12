// ─────────────────────────────────────────────────────────────────────────────
// Coach agent (docs/ARCHITECTURE.md §3 #7, §4.5).
// Runs when a session ends. Turns the session's evidence (per-concept mastery
// change, mistakes, hints, confidence calibration) into a short reflection
// card for the learner, and, when it sees a durable pattern, a memory note
// that the Director, Tutor and Author read next time.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, asc, count, eq } from 'drizzle-orm';
import { db, schema } from '../db';
import type { SessionReflection, SessionSummary } from '../db/schema';
import { appendMemory, readMemory } from '../learner/memory';
import { coachReflect, type CalibrationLabel, type CoachEvidence } from './coach-reflect';
import { withAgentRun } from './runtime';

/** Sessions shorter than this get no reflection (too little evidence). */
export const MIN_ANSWERS_FOR_REFLECTION = 3;
/** Answers quicker than this count as very fast. */
const FAST_MS = 4_000;

export { COACH_SYSTEM, Reflection } from './coach-reflect';

export async function reflectOnSession({ sessionId }: { sessionId: string }) {
  const session = await db.query.sessions.findFirst({ where: eq(schema.sessions.id, sessionId) });
  if (!session || !session.endedAt) return null;
  const summary = (session.summary ?? {}) as SessionSummary;
  if (summary.reflection) return summary.reflection;
  if ((summary.answered ?? 0) < MIN_ANSWERS_FOR_REFLECTION) return null;

  const rows = await db
    .select({
      conceptId: schema.attempts.conceptId,
      name: schema.concepts.name,
      misconceptions: schema.concepts.misconceptions,
      correct: schema.attempts.correct,
      confidence: schema.attempts.confidence,
      hintsUsed: schema.attempts.hintsUsed,
      latencyMs: schema.attempts.latencyMs,
      misconceptionId: schema.attempts.misconceptionId,
      pBefore: schema.attempts.pKnownBefore,
      pAfter: schema.attempts.pKnownAfter,
    })
    .from(schema.attempts)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.attempts.conceptId))
    // Practice only: placement probes are guesses by design, not practice to reflect on (Step 37).
    .where(and(eq(schema.attempts.sessionId, sessionId), eq(schema.attempts.placement, false)))
    .orderBy(asc(schema.attempts.createdAt));
  if (rows.length === 0) return null;

  // Per-concept evidence, computed deterministically.
  const perConcept = new Map<string, { name: string; n: number; correct: number; hints: number; first: number | null; last: number | null; mistakes: string[] }>();
  for (const r of rows) {
    const c = perConcept.get(r.conceptId) ?? { name: r.name, n: 0, correct: 0, hints: 0, first: r.pBefore, last: null, mistakes: [] };
    c.n++;
    if (r.correct) c.correct++;
    c.hints += r.hintsUsed;
    c.last = r.pAfter;
    if (r.misconceptionId) {
      const d = r.misconceptions.find((m) => m.id === r.misconceptionId)?.description ?? r.misconceptionId;
      if (!c.mistakes.includes(d)) c.mistakes.push(d);
    }
    perConcept.set(r.conceptId, c);
  }
  const sequence = rows.map((r) => (r.correct ? '✓' : '✗')).join('');
  const rated = rows.filter((r) => r.confidence != null);

  const [[tutor], memory, profile] = await Promise.all([
    db.select({ n: count() }).from(schema.tutorMessages).where(eq(schema.tutorMessages.sessionId, sessionId)),
    readMemory(session.userId, 8),
    db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, session.userId) }),
  ]);
  const cal = summary.calibration as { label?: CalibrationLabel; bias?: number | null } | undefined;

  const evidence: CoachEvidence = {
    goal: profile?.goal ?? null,
    answered: summary.answered ?? rows.length,
    correct: summary.correct ?? rows.filter((r) => r.correct).length,
    minutes: summary.minutes ?? 0,
    sequence,
    answers: rows.map((r) => ({ concept: r.name, correct: r.correct, hints: r.hintsUsed, fast: r.latencyMs < FAST_MS, confidence: r.confidence })),
    concepts: [...perConcept.values()].map((c) => ({ name: c.name, n: c.n, correct: c.correct, hints: c.hints, before: c.first, after: c.last, mistakes: c.mistakes })),
    confidence: {
      rated: rated.length,
      certainWrong: rated.filter((r) => r.confidence! >= 4 && !r.correct).length,
      unsureRight: rated.filter((r) => r.confidence! <= 2 && r.correct).length,
      label: cal?.label ?? 'unknown',
    },
    fastAnswers: rows.filter((r) => r.latencyMs < FAST_MS).length,
    tutorMessages: tutor?.n ?? 0,
    planHeadline: session.plan?.headline ?? null,
    memory: memory.map((m) => ({ source: m.source, note: m.note })),
  };

  return withAgentRun(
    { agent: 'coach', trigger: 'session_ended', userId: session.userId, input: { sessionId } },
    async (run) => {
      const { reflection: r, attempts, fellBack } = await coachReflect(run, evidence);
      const reflection: SessionReflection = {
        headline: r.headline,
        wentWell: r.wentWell,
        toWorkOn: r.toWorkOn,
        calibrationNote: r.calibrationNote,
        nextStep: r.nextStep,
        at: new Date().toISOString(),
      };
      await db
        .update(schema.sessions)
        .set({ summary: { ...summary, reflection } })
        .where(eq(schema.sessions.id, sessionId));
      if (r.memoryNote) await appendMemory(session.userId, 'coach', r.memoryNote);
      return {
        output: { reflection, memoryNote: r.memoryNote, drafts: attempts.length, fellBack, problems: attempts.flatMap((x) => x.errors) },
        summary: `Reflected on your session: ${r.headline}`,
      };
    },
  );
}
