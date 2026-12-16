// The platform's own answers as the engine's refit reads them (Phase J,
// docs/ARCHITECTURE.md §4.23). Read-only. Only learners' answers (not teachers
// or admins trying a course), and only ones recorded with what the engine saw
// (§4.21), so nothing is scored against a difficulty that has since moved.

import 'server-only';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { guessFor, type PlacementAnswer, type PlacementLog, type PracticeLog, type RefitLogs } from '@alp/engine';
import { db, schema } from '../db';
import { loadGraph, optionCountOf, priorFor } from '../learner/repo';

/** The ability behind a recorded prediction: the inverse of eloPredict. */
function abilityFrom(expected: number, difficulty: number, guess: number): number {
  const p = Math.min(0.9999, Math.max(0.0001, (expected - guess) / (1 - guess)));
  return difficulty + Math.log(p / (1 - p));
}

export async function refitLogs(): Promise<RefitLogs> {
  const enrolments = await db
    .select({ userId: schema.enrollments.userId, courseId: schema.enrollments.courseId, placement: schema.enrollments.placement })
    .from(schema.enrollments)
    .innerJoin(schema.users, and(eq(schema.users.id, schema.enrollments.userId), eq(schema.users.role, 'learner')));

  const placements: PlacementLog[] = [];
  const placed = new Set<string>(); // learner|course whose starting states came from a placement
  const graphs = new Map<string, Awaited<ReturnType<typeof loadGraph>>['nodes']>();
  for (const e of enrolments) {
    for (const rec of [...(e.placement?.history ?? []), ...(e.placement ? [e.placement] : [])]) {
      if (!rec.belief?.answers.length) continue;
      if (rec.status === 'done') placed.add(`${e.userId}|${e.courseId}`);
      if (!graphs.has(e.courseId)) graphs.set(e.courseId, (await loadGraph(e.courseId)).nodes);
      const nodes = graphs.get(e.courseId)!;
      const known = new Set(nodes.map((n) => n.id));
      const exact = (a: PlacementAnswer): a is Required<PlacementAnswer> => a.difficulty !== undefined && a.optionCount !== undefined && known.has(a.conceptId);
      const answers = rec.belief.answers.filter(exact);
      if (answers.length === rec.belief.answers.length) placements.push({ learner: e.userId, nodes, level: rec.level ?? null, answers });
    }
  }

  const rows = await db
    .select({
      userId: schema.attempts.userId,
      conceptId: schema.attempts.conceptId,
      courseId: schema.concepts.courseId,
      placement: schema.attempts.placement,
      correct: schema.attempts.correct,
      hintsUsed: schema.attempts.hintsUsed,
      expected: schema.attempts.expected,
      pKnownBefore: schema.attempts.pKnownBefore,
      difficulty: schema.attempts.itemDifficulty,
      format: schema.items.format,
      options: schema.items.options,
      level: schema.learnerProfiles.selfRatedLevel,
    })
    .from(schema.attempts)
    .innerJoin(schema.users, and(eq(schema.users.id, schema.attempts.userId), eq(schema.users.role, 'learner')))
    .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.attempts.conceptId))
    .leftJoin(schema.learnerProfiles, eq(schema.learnerProfiles.userId, schema.attempts.userId))
    .where(isNotNull(schema.attempts.expected))
    .orderBy(asc(schema.attempts.userId), asc(schema.attempts.conceptId), asc(schema.attempts.createdAt), asc(schema.attempts.id));

  const practice: PracticeLog[] = [];
  for (let i = 0; i < rows.length;) {
    const first = rows[i]!;
    const run: typeof rows = [];
    for (; i < rows.length && rows[i]!.userId === first.userId && rows[i]!.conceptId === first.conceptId; i++) run.push(rows[i]!);
    const answers = run.filter((r) => !r.placement);
    const start = answers[0];
    // The run must be whole: an unrecorded answer anywhere would leave the rest predicted from the wrong state.
    if (!start || start.pKnownBefore === null || answers.some((r) => r.difficulty === null)) continue;
    const wasPlaced = placed.has(`${first.userId}|${first.courseId}`);
    const options = optionCountOf(start.format, start.options);
    practice.push({
      learner: first.userId,
      pKnown: start.pKnownBefore,
      start: wasPlaced ? { ability: abilityFrom(start.expected!, start.difficulty!, guessFor(options)) } : { prior: priorFor(start.level ?? 2) },
      earlier: wasPlaced ? run.length - answers.length : 0,
      answers: answers.map((r) => ({ correct: r.correct, difficulty: r.difficulty!, optionCount: optionCountOf(r.format, r.options), hintsUsed: r.hintsUsed })),
    });
  }
  return { placements, practice };
}
