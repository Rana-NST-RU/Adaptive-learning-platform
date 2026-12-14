// ─────────────────────────────────────────────────────────────────────────────
// Engine migration (docs/ARCHITECTURE.md §4.21). When an engine constant
// changes, the stamp changes, and every enrolment with a state or placement
// belief stamped otherwise is stale. For each one:
//
//   dry run (default) → replay it under today's engine and report what would
//                       change: concepts, pKnown and ability before → after,
//                       mastery gained or lost. Nothing is written.
//   apply             → the same, then write the replayed states and placement
//                       and stamp them, one enrolment per transaction. If the
//                       learner answered since the replay read their history,
//                       it's skipped as busy (run again).
//   adopt             → stamp the stored values as current without recomputing:
//                       for rolling out versioning itself, when the constants
//                       haven't changed since the states were written.
//
// Run with `npm run engine:migrate -w @alp/web [-- --apply | --adopt]`.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { effectiveMastery, MASTERY_THRESHOLD, newConceptState, stableJson, type ConceptState } from '@alp/engine';
import { db, schema } from '../db';
import { ENGINE_STAMP } from './engine-version';
import { priorFor, toState } from './repo';
import { replayEnrolment, type Replay } from './replay';

export type MigrationMode = 'dry-run' | 'apply' | 'adopt';

export interface ConceptChange {
  conceptId: string;
  concept: string;
  pKnown: [number, number];
  ability: [number, number];
  attempts: [number, number];
  mastery: 'gained' | 'lost' | null;
}

export interface EnrolmentPlan {
  userId: string;
  courseId: string;
  course: string;
  staleStates: number;
  stalePlacement: boolean;
  changes: ConceptChange[];
  approximate: number;
  outcome: 'planned' | 'applied' | 'adopted' | 'busy';
}

export interface MigrationReport {
  stamp: string;
  mode: MigrationMode;
  enrolments: number;
  changed: number;
  approximate: number;
  applied: number;
  busy: number;
  plans: EnrolmentPlan[];
}

const TOLERANCE = 1e-6;

const staleState = (userId: SQL | string, courseId: SQL | string) => sql`exists (
  select 1 from ${schema.conceptStates} cs join ${schema.concepts} c on c.id = cs.concept_id
  where cs.user_id = ${userId} and c.course_id = ${courseId} and cs.engine_version is distinct from ${ENGINE_STAMP})`;
const stalePlacementSql = sql`(jsonb_typeof(${schema.enrollments.placement}->'belief') = 'object'
  and ${schema.enrollments.placement}->>'engineVersion' is distinct from ${ENGINE_STAMP})`;

/** Enrolments holding anything computed under another engine (or before versioning). */
export async function staleEnrolments(filter: { userId?: string; courseId?: string } = {}) {
  return db
    .select({ userId: schema.enrollments.userId, courseId: schema.enrollments.courseId })
    .from(schema.enrollments)
    .where(
      and(
        filter.userId ? eq(schema.enrollments.userId, filter.userId) : undefined,
        filter.courseId ? eq(schema.enrollments.courseId, filter.courseId) : undefined,
        sql`(${stalePlacementSql} or ${staleState(sql`${schema.enrollments.userId}`, sql`${schema.enrollments.courseId}`)})`,
      ),
    )
    .orderBy(schema.enrollments.userId, schema.enrollments.courseId);
}

async function storedStates(userId: string, conceptIds: string[]) {
  if (!conceptIds.length) return [];
  return db
    .select()
    .from(schema.conceptStates)
    .where(and(eq(schema.conceptStates.userId, userId), inArray(schema.conceptStates.conceptId, conceptIds)));
}

function differs(a: ConceptState, b: ConceptState): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= TOLERANCE;
  return (
    !near(a.pKnown, b.pKnown) ||
    !near(a.ability, b.ability) ||
    !near(a.trend ?? 0, b.trend ?? 0) ||
    !near(a.velocity ?? 0, b.velocity ?? 0) ||
    a.attempts !== b.attempts ||
    a.correct !== b.correct ||
    a.streak !== b.streak ||
    stableJson(a.misconceptions) !== stableJson(b.misconceptions) ||
    stableJson(a.memory) !== stableJson(b.memory)
  );
}

/** Replay one enrolment and compare it with what is stored. */
export async function planEnrolment(userId: string, courseId: string, now = new Date()): Promise<{ plan: EnrolmentPlan; replay: Replay }> {
  const replay = await replayEnrolment(userId, courseId);
  const concepts = await db
    .select({ id: schema.concepts.id, name: schema.concepts.name })
    .from(schema.concepts)
    .where(eq(schema.concepts.courseId, courseId))
    .orderBy(schema.concepts.orderIndex);
  const [course, enrolment, rows] = await Promise.all([
    db.query.courses.findFirst({ where: eq(schema.courses.id, courseId), columns: { title: true } }),
    db.query.enrollments.findFirst({
      where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId)),
      columns: { placement: true },
    }),
    storedStates(
      userId,
      concepts.map((c) => c.id),
    ),
  ]);
  const byId = new Map(rows.map((r) => [r.conceptId, r]));
  const prior = priorFor(replay.level);
  const mastered = (s: ConceptState) => effectiveMastery(s, now) >= MASTERY_THRESHOLD;

  const changes: ConceptChange[] = [];
  for (const c of concepts) {
    const row = byId.get(c.id);
    // A concept with no row yet would be created from the prior on first use.
    const before = row ? toState(row) : newConceptState(c.id, prior);
    const after = replay.states[c.id];
    if (!after || !differs(before, after)) continue;
    const [m0, m1] = [mastered(before), mastered(after)];
    changes.push({
      conceptId: c.id,
      concept: c.name,
      pKnown: [before.pKnown, after.pKnown],
      ability: [before.ability, after.ability],
      attempts: [before.attempts, after.attempts],
      mastery: m0 === m1 ? null : m1 ? 'gained' : 'lost',
    });
  }
  const placement = enrolment?.placement;
  return {
    replay,
    plan: {
      userId,
      courseId,
      course: course?.title ?? courseId,
      staleStates: rows.filter((r) => r.engineVersion !== ENGINE_STAMP).length,
      stalePlacement: !!placement?.belief && placement.engineVersion !== ENGINE_STAMP,
      changes,
      approximate: replay.approximate,
      outcome: 'planned',
    },
  };
}

const enrolmentWhere = (userId: string, courseId: string) => and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId));

/**
 * Write a replay: every concept's state, stamped, and the placement record.
 * Locks the enrolment and checks nothing was answered since the replay read
 * the history; if something was, writes nothing and returns 'busy'.
 */
export async function applyReplay(userId: string, courseId: string, replay: Replay): Promise<'applied' | 'busy'> {
  const conceptIds = Object.keys(replay.states);
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ placement: schema.enrollments.placement })
      .from(schema.enrollments)
      .where(enrolmentWhere(userId, courseId))
      .for('update');
    const [{ n }] = conceptIds.length
      ? await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.attempts)
          .where(and(eq(schema.attempts.userId, userId), inArray(schema.attempts.conceptId, conceptIds)))
      : [{ n: 0 }];
    if (!locked || n !== replay.inputs.attempts || JSON.stringify(locked.placement) !== replay.inputs.placement) return 'busy';

    for (const s of Object.values(replay.states)) {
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
        engineVersion: ENGINE_STAMP,
        updatedAt: new Date(),
      };
      await tx
        .insert(schema.conceptStates)
        .values({ userId, conceptId: s.conceptId, ...values })
        .onConflictDoUpdate({ target: [schema.conceptStates.userId, schema.conceptStates.conceptId], set: values });
    }
    if (replay.placement) await tx.update(schema.enrollments).set({ placement: replay.placement }).where(enrolmentWhere(userId, courseId));
    return 'applied';
  });
}

/** Stamp what is stored as computed by today's engine, without recomputing it. */
export async function adoptEnrolment(userId: string, courseId: string) {
  await db.transaction(async (tx) => {
    await tx
      .update(schema.conceptStates)
      .set({ engineVersion: ENGINE_STAMP })
      .where(
        and(
          eq(schema.conceptStates.userId, userId),
          sql`${schema.conceptStates.conceptId} in (select id from ${schema.concepts} where course_id = ${courseId})`,
          sql`${schema.conceptStates.engineVersion} is distinct from ${ENGINE_STAMP}`,
        ),
      );
    await tx
      .update(schema.enrollments)
      .set({ placement: sql`jsonb_set(${schema.enrollments.placement}, '{engineVersion}', ${JSON.stringify(ENGINE_STAMP)}::jsonb)` })
      .where(and(enrolmentWhere(userId, courseId), sql`jsonb_typeof(${schema.enrollments.placement}->'belief') = 'object'`));
  });
}

export async function migrateEngine(opts: { mode?: MigrationMode; userId?: string; courseId?: string; now?: Date } = {}): Promise<MigrationReport> {
  const mode = opts.mode ?? 'dry-run';
  const plans: EnrolmentPlan[] = [];
  for (const { userId, courseId } of await staleEnrolments(opts)) {
    const { plan, replay } = await planEnrolment(userId, courseId, opts.now);
    if (mode === 'apply') plan.outcome = await applyReplay(userId, courseId, replay);
    if (mode === 'adopt') {
      await adoptEnrolment(userId, courseId);
      plan.outcome = 'adopted';
    }
    plans.push(plan);
  }
  return {
    stamp: ENGINE_STAMP,
    mode,
    enrolments: plans.length,
    changed: plans.filter((p) => p.changes.length).length,
    approximate: plans.filter((p) => p.approximate).length,
    applied: plans.filter((p) => p.outcome === 'applied' || p.outcome === 'adopted').length,
    busy: plans.filter((p) => p.outcome === 'busy').length,
    plans,
  };
}

const n3 = (x: number) => x.toFixed(3);

/** The report as text: one block per enrolment that changes, then totals. */
export function formatReport(r: MigrationReport): string {
  const lines = [`Engine ${r.stamp}: ${r.mode}`];
  for (const p of r.plans) {
    if (!p.changes.length && p.outcome !== 'busy') continue;
    const notes = [p.approximate ? `${p.approximate} answers without recorded inputs` : '', p.outcome === 'busy' ? 'BUSY, run again' : '']
      .filter(Boolean)
      .join('; ');
    lines.push('', `${p.userId} · ${p.course}: ${p.changes.length} concepts change${notes ? ` (${notes})` : ''}`);
    for (const c of p.changes) {
      const mastery = c.mastery ? `  mastery ${c.mastery}` : '';
      lines.push(
        `  ${c.concept}: pKnown ${n3(c.pKnown[0])} → ${n3(c.pKnown[1])}, ability ${n3(c.ability[0])} → ${n3(c.ability[1])}, answers ${c.attempts[0]} → ${c.attempts[1]}${mastery}`,
      );
    }
  }
  const done = r.mode === 'dry-run' ? 'nothing written' : `${r.applied} ${r.mode === 'adopt' ? 'adopted' : 'applied'}, ${r.busy} busy`;
  lines.push('', `${r.enrolments} stale enrolments, ${r.changed} with changes, ${r.approximate} approximate; ${done}.`);
  return lines.join('\n');
}
