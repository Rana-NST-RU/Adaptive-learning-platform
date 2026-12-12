// ─────────────────────────────────────────────────────────────────────────────
// Placement in production (docs/ARCHITECTURE.md §4.1): the engine's
// graph-aware placement (packages/engine/src/placement.ts) run at the start of
// a learner's first session in a course.
//
//   enroll        → placement `active` with the graph prior (or `skipped`)
//   nextStep      → while active, the next question is the engine's probe
//   submitAnswer  → a probe answer updates the stored belief, not the learner
//                   model; items keep their difficulty (the learner's ability
//                   is still unknown, so the surprise can't be booked to them)
//   finish        → placed states written for every concept not yet practised
//
// No LLM is involved, except the usual Grader for free-text probes.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  effectiveMastery,
  MASTERY_THRESHOLD,
  nextProbe,
  placedStates,
  placementPrior,
  type ConceptNode,
  type PlacementBelief,
  type PlacementProbe,
} from '@alp/engine';
import { db, schema } from '../db';
import type { PlacementRecord } from '../db/schema';
import { loadItemSummaries, loadStates, saveState } from './repo';

/**
 * Learners who say they are completely new skip placement: the default start
 * already fits them (eval:placement, novice archetype), and ten questions they
 * can't answer is a poor first session.
 */
export const PLACEMENT_MIN_LEVEL = 2;
/** Courses this small are quicker to learn than to place. */
export const PLACEMENT_MIN_CONCEPTS = 3;

export function initialPlacement(selfRatedLevel: number, nodes: ConceptNode[], now = new Date()): PlacementRecord {
  if (selfRatedLevel < PLACEMENT_MIN_LEVEL) return { status: 'skipped', belief: null, reason: 'new_to_topic' };
  if (nodes.length < PLACEMENT_MIN_CONCEPTS) return { status: 'skipped', belief: null, reason: 'small_course' };
  // The rating is passed through, but PLACEMENT.levelStep is 0: in simulation a
  // rating as loose as people's self-assessments didn't improve placement
  // (eval:placement, self-rating table). Refit it on real placement answers.
  return { status: 'active', belief: placementPrior(nodes, undefined, selfRatedLevel), startedAt: now.toISOString() };
}

const thisEnrolment = (userId: string, courseId: string) =>
  and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId));

/** The belief while placement is running, else null. */
export async function activePlacement(userId: string, courseId: string): Promise<PlacementBelief | null> {
  const e = await db.query.enrollments.findFirst({ where: thisEnrolment(userId, courseId), columns: { placement: true } });
  return e?.placement?.status === 'active' ? e.placement.belief : null;
}

/** The next probe over the course's active items, or null when placement should finish. */
export async function placementProbe(belief: PlacementBelief, nodes: ConceptNode[]): Promise<PlacementProbe | null> {
  return nextProbe(belief, await loadItemSummaries(belief.ids, { placement: true }), nodes);
}

/**
 * Store the belief after one answer. Compare-and-set on the answer count, so
 * two requests racing on the same probe can't both apply. False if the belief
 * had already moved on (or placement ended).
 */
export async function savePlacementAnswer(userId: string, courseId: string, before: PlacementBelief, after: PlacementBelief): Promise<boolean> {
  const rows = await db
    .update(schema.enrollments)
    .set({ placement: sql`jsonb_set(${schema.enrollments.placement}, '{belief}', ${JSON.stringify(after)}::jsonb)` })
    .where(
      and(
        thisEnrolment(userId, courseId),
        sql`${schema.enrollments.placement}->>'status' = 'active'`,
        sql`jsonb_array_length(${schema.enrollments.placement}->'belief'->'answers') = ${before.answers.length}`,
      ),
    )
    .returning({ userId: schema.enrollments.userId });
  return rows.length > 0;
}

/**
 * End placement: claim it (only one caller wins), then write the placed states
 * for concepts the learner hasn't practised, with the misconceptions their
 * wrong probe answers showed. Returns how many concepts start as mastered, or
 * null if placement was not active.
 */
export async function finishPlacement(
  userId: string,
  courseId: string,
  belief: PlacementBelief,
  opts: { stoppedByLearner?: boolean; now?: Date } = {},
): Promise<number | null> {
  const now = opts.now ?? new Date();
  const answered = belief.answers.length > 0;
  const reason: PlacementRecord['reason'] = opts.stoppedByLearner ? 'stopped_by_learner' : answered ? undefined : 'no_items';
  const record = { status: answered ? 'done' : 'skipped', belief, finishedAt: now.toISOString(), ...(reason ? { reason } : {}) };
  const claimed = await db
    .update(schema.enrollments)
    .set({ placement: sql`${schema.enrollments.placement} || ${JSON.stringify(record)}::jsonb` })
    .where(and(thisEnrolment(userId, courseId), sql`${schema.enrollments.placement}->>'status' = 'active'`))
    .returning({ userId: schema.enrollments.userId });
  if (!claimed.length || !answered) return claimed.length ? 0 : null;

  const placed = placedStates(belief);
  const current = await loadStates(userId, belief.ids);
  const tags = await db
    .select({ conceptId: schema.attempts.conceptId, misconceptionId: schema.attempts.misconceptionId })
    .from(schema.attempts)
    .where(
      and(
        eq(schema.attempts.userId, userId),
        inArray(schema.attempts.itemId, belief.answers.map((a) => a.itemId)),
        isNotNull(schema.attempts.misconceptionId),
      ),
    );
  let mastered = 0;
  for (const id of belief.ids) {
    if ((current[id]?.attempts ?? 0) > 0) continue; // practised since: its own evidence wins
    const misconceptions: Record<string, number> = {};
    for (const t of tags) if (t.conceptId === id) misconceptions[t.misconceptionId!] = (misconceptions[t.misconceptionId!] ?? 0) + 1;
    const s = { ...placed[id]!, misconceptions };
    await saveState(userId, s);
    if (effectiveMastery(s, now) >= MASTERY_THRESHOLD) mastered++;
  }
  return mastered;
}
