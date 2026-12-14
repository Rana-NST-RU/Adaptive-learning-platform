// ─────────────────────────────────────────────────────────────────────────────
// Learner-state replay (docs/ARCHITECTURE.md §4.21): recompute one learner's
// concept states and placement belief on one course from what they answered,
// under today's engine. It walks the same steps the live path took, in the
// same order:
//
//   prior states       → priorFor(self-rated level), as loadStates creates them
//   each placement     → prior belief + its stored answers (placementUpdate);
//                        when it finished, placed states for concepts with no
//                        evidence yet, plus the misconceptions its answers showed
//                        (finishPlacement); teacher restarts are in its history
//   each practice answer → applyAttempt with the item difficulty, times served
//                        and learning step recorded on the answer, then the
//                        graph propagation (submitAnswer)
//
// Every stored number goes through Postgres `real` (float4) between answers, so
// replay rounds the same way; with recorded inputs it reproduces the live
// states exactly. Answers saved before inputs were recorded fall back to the
// item's and course's current values and are counted as `approximate`.
//
// Pure reads: nothing is written here (migrate.ts applies a replay).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  applyAttempt,
  newConceptState,
  placedStates,
  placementPrior,
  placementUpdate,
  type ConceptNode,
  type ConceptState,
  type PlacementBelief,
} from '@alp/engine';
import { db, schema } from '../db';
import type { PlacementRecord } from '../db/schema';
import { ENGINE_STAMP, PLACEMENT_MIN_LEVEL } from './engine-version';
import { EXPECTED_LATENCY_MS, loadGraph, optionCountOf, priorFor } from './repo';

export interface Replay {
  states: Record<string, ConceptState>;
  /** The enrolment's placement record recomputed and stamped, or null if it has none. */
  placement: PlacementRecord | null;
  /** What the replay read, so a migration can tell if the learner answered meanwhile. */
  inputs: { attempts: number; placement: string };
  /** Answers replayed without their recorded inputs (older rows), so the result is close rather than exact. */
  approximate: number;
  /** The self-rated level the priors came from. */
  level: number;
}

/** A float as it comes back from a Postgres `real` column: rounded to float4, then printed shortest and parsed. */
export function asStored(x: number): number {
  const f = Math.fround(x);
  if (!Number.isFinite(f) || f === 0) return f;
  for (let p = 1; p <= 9; p++) {
    const s = Number(f.toPrecision(p));
    if (Math.fround(s) === f) return s;
  }
  return f;
}

const stored = (s: ConceptState): ConceptState => ({
  ...s,
  pKnown: asStored(s.pKnown),
  ability: asStored(s.ability),
  trend: asStored(s.trend ?? 0),
  velocity: asStored(s.velocity ?? 0),
});

type ItemRow = Pick<typeof schema.items.$inferSelect, 'id' | 'conceptId' | 'format' | 'options' | 'difficulty' | 'timesServed'>;

/** Recompute a belief from the prior and the placement's answers. */
function replayBelief(
  rec: PlacementRecord,
  nodes: ConceptNode[],
  level: number,
  items: Map<string, ItemRow>,
  count: { approximate: number },
): PlacementBelief | null {
  if (!rec.belief) return null;
  let belief = placementPrior(nodes, undefined, level);
  for (const a of rec.belief.answers) {
    const item = items.get(a.itemId);
    if (!belief.ids.includes(a.conceptId) || (!item && a.difficulty === undefined)) {
      count.approximate++; // concept or item gone since: the answer can't be replayed
      continue;
    }
    if (a.difficulty === undefined || a.optionCount === undefined) count.approximate++;
    const difficulty = a.difficulty ?? item!.difficulty;
    const optionCount = a.optionCount ?? optionCountOf(item!.format, item!.options);
    belief = placementUpdate(belief, { id: a.itemId, conceptId: a.conceptId, difficulty, optionCount, timesServed: 0 }, a.correct);
  }
  return belief;
}

export async function replayEnrolment(userId: string, courseId: string): Promise<Replay> {
  const { nodes } = await loadGraph(courseId);
  const conceptIds = nodes.map((n) => n.id);
  const [enrolment, profile, course] = await Promise.all([
    db.query.enrollments.findFirst({
      where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId)),
      columns: { placement: true },
    }),
    db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId), columns: { selfRatedLevel: true } }),
    db.query.courses.findFirst({ where: eq(schema.courses.id, courseId), columns: { learningStep: true } }),
  ]);
  const level = profile?.selfRatedLevel ?? 2;
  const record = enrolment?.placement ?? null;
  const rows = conceptIds.length
    ? await db
        .select()
        .from(schema.attempts)
        .where(and(eq(schema.attempts.userId, userId), inArray(schema.attempts.conceptId, conceptIds)))
        .orderBy(asc(schema.attempts.createdAt), asc(schema.attempts.id))
    : [];

  const episodes = [...(record?.history ?? []), ...(record ? [record] : [])];
  const itemIds = new Set([...rows.map((r) => r.itemId), ...episodes.flatMap((e) => e.belief?.answers.map((a) => a.itemId) ?? [])]);
  const items = new Map<string, ItemRow>(
    itemIds.size
      ? (
          await db
            .select({
              id: schema.items.id,
              conceptId: schema.items.conceptId,
              format: schema.items.format,
              options: schema.items.options,
              difficulty: schema.items.difficulty,
              timesServed: schema.items.timesServed,
            })
            .from(schema.items)
            .where(inArray(schema.items.id, [...itemIds]))
        ).map((i) => [i.id, i])
      : [],
  );

  const count = { approximate: 0 };
  // Each placement: its recomputed belief, and when it placed concepts (only placements that finished with answers did).
  const replayed = episodes.map((rec, i) => {
    // A teacher's restart runs placement even for a self-declared newcomer (resetPlacement).
    const lvl = rec.level ?? (i > 0 ? Math.max(level, PLACEMENT_MIN_LEVEL) : level);
    const belief = replayBelief(rec, nodes, lvl, items, count);
    const placesAt = rec.status === 'done' && belief?.answers.length && rec.finishedAt ? new Date(rec.finishedAt) : null;
    return { rec, belief, placesAt };
  });

  const prior = priorFor(level);
  let states: Record<string, ConceptState> = Object.fromEntries(nodes.map((n) => [n.id, stored(newConceptState(n.id, prior))]));

  const place = (belief: PlacementBelief, at: Date) => {
    const placed = placedStates(belief);
    const answered = new Set(belief.answers.map((a) => a.itemId));
    const tags = rows.filter((r) => answered.has(r.itemId) && r.misconceptionId && r.createdAt <= at);
    for (const id of belief.ids) {
      if (!states[id] || states[id].attempts > 0) continue; // practised (or placed) already: its own evidence wins
      const misconceptions: Record<string, number> = {};
      for (const t of tags) if (t.conceptId === id) misconceptions[t.misconceptionId!] = (misconceptions[t.misconceptionId!] ?? 0) + 1;
      states[id] = stored({ ...placed[id]!, misconceptions });
    }
  };

  const finishes = replayed.filter((e) => e.placesAt).sort((a, b) => a.placesAt!.getTime() - b.placesAt!.getTime());
  let next = 0;
  for (const r of rows) {
    while (next < finishes.length && finishes[next]!.placesAt! <= r.createdAt) place(finishes[next]!.belief!, finishes[next++]!.placesAt!);
    if (r.placement) continue; // probes moved the belief, not the states
    const item = items.get(r.itemId);
    if (!item) continue;
    if (r.itemDifficulty === null || r.itemServed === null || r.learningStep === null) count.approximate++;
    const result = applyAttempt(
      states[r.conceptId]!,
      {
        id: item.id,
        conceptId: r.conceptId,
        difficulty: r.itemDifficulty ?? item.difficulty,
        optionCount: optionCountOf(item.format, item.options),
        timesServed: r.itemServed ?? item.timesServed,
      },
      {
        correct: r.correct,
        confidence: r.confidence,
        latencyMs: r.latencyMs,
        hintsUsed: r.hintsUsed,
        misconceptionId: r.misconceptionId,
        expectedLatencyMs: EXPECTED_LATENCY_MS[item.format],
      },
      { nodes, states },
      r.createdAt,
      r.learningStep ?? course?.learningStep,
    );
    states = { ...states, [r.conceptId]: stored(result.state) };
    for (const [cid, p] of Object.entries(result.propagated)) if (states[cid]) states[cid] = stored({ ...states[cid], pKnown: p });
  }
  while (next < finishes.length) place(finishes[next]!.belief!, finishes[next++]!.placesAt!);

  let placement: PlacementRecord | null = null;
  if (record) {
    const recomputed = replayed.map(({ rec, belief }) => (rec.belief ? { ...rec, belief } : rec));
    const current = recomputed.pop()!;
    placement = { ...current, engineVersion: ENGINE_STAMP, ...(recomputed.length ? { history: recomputed.map(({ history: _h, ...r }) => r) } : {}) };
  }

  return {
    states,
    placement,
    inputs: { attempts: rows.length, placement: JSON.stringify(record) },
    approximate: count.approximate,
    level,
  };
}
