// Data access for the learner model: maps DB rows ⇄ engine types.
import 'server-only';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import {
  newConceptState,
  type AttemptSignal,
  type ConceptNode,
  type ConceptState,
  type ItemSummary,
} from '@alp/engine';
import { db, schema } from '../db';
import { sandboxAvailable } from '../code/sandbox';
import { ENGINE_STAMP, SELF_RATED_PRIORS } from './engine-version';

export const EXPECTED_LATENCY_MS: Record<string, number> = {
  mcq: 30_000,
  true_false: 15_000,
  short_answer: 60_000,
  code_output: 60_000,
  code_exercise: 300_000,
};

/** Options a learner could guess between (Elo's guess floor); open answers and code have none. */
export function optionCountOf(format: string, options: readonly unknown[]) {
  return format === 'short_answer' || format === 'code_exercise' ? 0 : options.length;
}

/** Prior P(known) from the learner's self-rating (1 new … 5 expert). */
export function priorFor(selfRated: number) {
  return SELF_RATED_PRIORS[Math.min(5, Math.max(1, selfRated)) - 1]!;
}

export async function loadGraph(courseId: string) {
  const concepts = await db.query.concepts.findMany({
    where: eq(schema.concepts.courseId, courseId),
    orderBy: schema.concepts.orderIndex,
  });
  const edges = await db.query.conceptEdges.findMany({
    where: and(eq(schema.conceptEdges.courseId, courseId), eq(schema.conceptEdges.kind, 'prerequisite')),
  });
  const nodes: ConceptNode[] = concepts.map((c) => ({
    id: c.id,
    name: c.name,
    order: c.orderIndex,
    prerequisites: edges.filter((e) => e.toConcept === c.id).map((e) => e.fromConcept),
  }));
  return { concepts, nodes, byId: new Map(concepts.map((c) => [c.id, c])) };
}

export function toState(r: typeof schema.conceptStates.$inferSelect): ConceptState {
  return {
    conceptId: r.conceptId,
    pKnown: r.pKnown,
    ability: r.ability,
    trend: r.trend,
    velocity: r.velocity,
    attempts: r.attempts,
    correct: r.correct,
    streak: r.streak,
    memory: r.memory ?? null,
    misconceptions: r.misconceptions,
    lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
  };
}

/**
 * States for every concept without writing anything: missing ones come from the
 * prior, exactly as loadStates would create them (the teacher's view, Step 52).
 */
export async function peekStates(userId: string, conceptIds: string[]): Promise<{ states: Record<string, ConceptState>; fresh: ConceptState[] }> {
  if (conceptIds.length === 0) return { states: {}, fresh: [] };
  const rows = await db
    .select()
    .from(schema.conceptStates)
    .where(and(eq(schema.conceptStates.userId, userId), inArray(schema.conceptStates.conceptId, conceptIds)));
  const states: Record<string, ConceptState> = Object.fromEntries(rows.map((r) => [r.conceptId, toState(r)]));

  const missing = conceptIds.filter((id) => !states[id]);
  if (!missing.length) return { states, fresh: [] };
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) });
  const prior = priorFor(profile?.selfRatedLevel ?? 2);
  const fresh = missing.map((id) => newConceptState(id, prior));
  for (const s of fresh) states[s.conceptId] = s;
  return { states, fresh };
}

/** Load states for every concept, creating missing ones from the prior. */
export async function loadStates(userId: string, conceptIds: string[]): Promise<Record<string, ConceptState>> {
  const { states, fresh } = await peekStates(userId, conceptIds);
  if (fresh.length) {
    await db
      .insert(schema.conceptStates)
      .values(fresh.map((s) => ({ userId, conceptId: s.conceptId, pKnown: s.pKnown, ability: s.ability, engineVersion: ENGINE_STAMP })))
      .onConflictDoNothing();
  }
  return states;
}

/** Upsert one state. A new row is stamped with today's engine; an existing row keeps its stamp (§4.21). */
export async function saveState(userId: string, s: ConceptState) {
  const values = {
    pKnown: s.pKnown,
    ability: s.ability,
    trend: s.trend ?? 0,
    velocity: s.velocity ?? 0,
    attempts: s.attempts,
    correct: s.correct,
    streak: s.streak,
    memory: s.memory,
    misconceptions: s.misconceptions,
    lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt) : null,
    updatedAt: new Date(),
  };
  await db
    .insert(schema.conceptStates)
    .values({ userId, conceptId: s.conceptId, ...values, engineVersion: ENGINE_STAMP })
    .onConflictDoUpdate({ target: [schema.conceptStates.userId, schema.conceptStates.conceptId], set: values });
}

/**
 * Active items as the engine sees them. Coding exercises are left out of
 * placement (they take minutes; probes should be quick), and everywhere when
 * the Python runtime isn't installed, so a learner is never served one that
 * can't be graded.
 */
export async function loadItemSummaries(conceptIds: string[], opts: { placement?: boolean } = {}): Promise<ItemSummary[]> {
  if (conceptIds.length === 0) return [];
  const rows = await db
    .select({
      id: schema.items.id,
      conceptId: schema.items.conceptId,
      difficulty: schema.items.difficulty,
      options: schema.items.options,
      format: schema.items.format,
      timesServed: schema.items.timesServed,
    })
    .from(schema.items)
    .where(and(inArray(schema.items.conceptId, conceptIds), eq(schema.items.status, 'active')));
  const exercises = !opts.placement && sandboxAvailable();
  return rows
    .filter((r) => r.format !== 'code_exercise' || exercises)
    .map((r) => ({
    id: r.id,
    conceptId: r.conceptId,
    difficulty: r.difficulty,
    optionCount: optionCountOf(r.format, r.options),
    timesServed: r.timesServed,
  }));
}

/** The session's practice answers in order; placement probes only with `{ placement: true }`. */
export async function sessionSignals(sessionId: string, opts: { placement?: boolean } = {}): Promise<AttemptSignal[]> {
  const rows = await db
    .select({
      conceptId: schema.attempts.conceptId,
      correct: schema.attempts.correct,
      confidence: schema.attempts.confidence,
      latencyMs: schema.attempts.latencyMs,
      hintsUsed: schema.attempts.hintsUsed,
      createdAt: schema.attempts.createdAt,
      format: schema.items.format,
    })
    .from(schema.attempts)
    .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
    .where(and(eq(schema.attempts.sessionId, sessionId), eq(schema.attempts.placement, opts.placement ?? false)))
    .orderBy(schema.attempts.createdAt);
  return rows.map((r) => ({
    conceptId: r.conceptId,
    correct: r.correct,
    confidence: r.confidence,
    latencyMs: r.latencyMs,
    hintsUsed: r.hintsUsed,
    expectedLatencyMs: EXPECTED_LATENCY_MS[r.format],
    at: r.createdAt.toISOString(),
  }));
}

/** All of the learner's recent signals (for calibration across sessions). */
export async function recentSignals(userId: string, limit = 60): Promise<AttemptSignal[]> {
  const rows = await db
    .select()
    .from(schema.attempts)
    .where(eq(schema.attempts.userId, userId))
    .orderBy(desc(schema.attempts.createdAt))
    .limit(limit);
  return rows.reverse().map((r) => ({
    conceptId: r.conceptId,
    correct: r.correct,
    confidence: r.confidence,
    latencyMs: r.latencyMs,
    hintsUsed: r.hintsUsed,
    at: r.createdAt.toISOString(),
  }));
}

/** How often the learner has answered each of a concept's questions (exposure control, §4.22). */
export async function answeredCounts(userId: string, conceptId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ itemId: schema.attempts.itemId, n: count() })
    .from(schema.attempts)
    .where(and(eq(schema.attempts.userId, userId), eq(schema.attempts.conceptId, conceptId)))
    .groupBy(schema.attempts.itemId);
  return new Map(rows.map((r) => [r.itemId, r.n]));
}

/** Items the learner saw recently, with when, to avoid repeats. */
export async function recentItemIds(userId: string, limit = 40) {
  const rows = await db
    .select({ itemId: schema.attempts.itemId, at: schema.attempts.createdAt })
    .from(schema.attempts)
    .where(eq(schema.attempts.userId, userId))
    .orderBy(desc(schema.attempts.createdAt))
    .limit(limit);
  return rows;
}
