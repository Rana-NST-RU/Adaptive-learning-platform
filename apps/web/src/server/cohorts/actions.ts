// Teacher actions on learners (Step 55): a focus (concepts, optionally by a
// date) for the class or one learner, resetting a learner's placement, and a
// note for the Tutor and Coach. All scoped to the teacher's own class and its
// course, and recorded in teacher_actions.
//
// Privacy: a teacher's note goes into the learner's memory, marked as the
// teacher's; the learner sees and can delete it on "Your data". Teachers never
// read memory back, only the notes they wrote themselves (from this log).

import 'server-only';
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { loadGraph } from '../learner/repo';
import { appendMemory } from '../learner/memory';
import { initialPlacement, PLACEMENT_MIN_LEVEL } from '../learner/placement';
import { cohortForTeacher } from './service';

const MAX_FOCUS = 5;
export const MAX_NOTE = 500;

type Action = (typeof schema.teacherActions.$inferInsert)['action'];
const record = (cohortId: string, userId: string | null, teacher: CurrentUser, action: Action, detail: Record<string, unknown>) =>
  db.insert(schema.teacherActions).values({ cohortId, userId, teacherId: teacher.id, action, detail });

const today = (now: Date) => now.toISOString().slice(0, 10);

async function activeMember(cohortId: string, userId: string) {
  const m = await db.query.cohortMembers.findFirst({
    where: and(eq(schema.cohortMembers.cohortId, cohortId), eq(schema.cohortMembers.userId, userId), eq(schema.cohortMembers.status, 'active')),
  });
  if (!m) throw new HttpError(404, 'Not in this class');
}

/** Sets the focus for the class (userId null) or one learner, replacing the one before. */
export async function setGoal(
  teacher: CurrentUser,
  cohortId: string,
  input: { userId: string | null; conceptIds: string[]; deadline: string | null },
  now = new Date(),
) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  if (cohort.closedAt) throw new HttpError(409, 'This class is closed');
  if (input.userId) await activeMember(cohortId, input.userId);
  const ids = [...new Set(input.conceptIds)];
  if (!ids.length || ids.length > MAX_FOCUS) throw new HttpError(400, `Choose 1 to ${MAX_FOCUS} concepts`);
  const { concepts } = await loadGraph(cohort.courseId);
  if (!ids.every((id) => concepts.some((c) => c.id === id))) throw new HttpError(400, 'Those concepts aren’t in this class’s course');
  if (input.deadline !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(input.deadline) || input.deadline < today(now))) {
    throw new HttpError(400, 'The deadline must be a date from today on');
  }
  const target = input.userId ? eq(schema.teacherGoals.userId, input.userId) : isNull(schema.teacherGoals.userId);
  const [goal] = await db.transaction(async (tx) => {
    await tx
      .update(schema.teacherGoals)
      .set({ clearedAt: now })
      .where(and(eq(schema.teacherGoals.cohortId, cohortId), target, isNull(schema.teacherGoals.clearedAt)));
    return tx
      .insert(schema.teacherGoals)
      .values({ cohortId, userId: input.userId, conceptIds: ids, deadline: input.deadline, createdBy: teacher.id })
      .returning();
  });
  await record(cohortId, input.userId, teacher, 'set_goal', { goalId: goal!.id, conceptIds: ids, deadline: input.deadline });
  return { id: goal!.id };
}

export async function clearGoal(teacher: CurrentUser, cohortId: string, goalId: string, now = new Date()) {
  await cohortForTeacher(teacher, cohortId);
  const [goal] = await db
    .update(schema.teacherGoals)
    .set({ clearedAt: now })
    .where(and(eq(schema.teacherGoals.id, goalId), eq(schema.teacherGoals.cohortId, cohortId), isNull(schema.teacherGoals.clearedAt)))
    .returning();
  if (!goal) throw new HttpError(404, 'No such focus');
  await record(cohortId, goal.userId, teacher, 'clear_goal', { goalId });
  return { ok: true };
}

/** The class's current focuses (class-wide and per learner), for its teacher. */
export async function cohortGoals(teacher: CurrentUser, cohortId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  const { concepts } = await loadGraph(cohort.courseId);
  const rows = await db
    .select({ goal: schema.teacherGoals, learner: schema.users.name })
    .from(schema.teacherGoals)
    .leftJoin(schema.users, eq(schema.users.id, schema.teacherGoals.userId))
    .where(
      and(
        eq(schema.teacherGoals.cohortId, cohortId),
        isNull(schema.teacherGoals.clearedAt),
        or(isNull(schema.teacherGoals.deadline), sql`${schema.teacherGoals.deadline} >= ${today(now)}`),
      ),
    )
    .orderBy(desc(schema.teacherGoals.createdAt));
  const name = new Map(concepts.map((c) => [c.id, c.name]));
  return rows.map((r) => ({
    id: r.goal.id,
    userId: r.goal.userId,
    learner: r.learner,
    concepts: r.goal.conceptIds.map((id) => name.get(id) ?? 'a removed concept'),
    deadline: r.goal.deadline,
  }));
}

/**
 * The focus a learner has on a course: every live goal for them or their
 * whole class (active membership in an open class), merged, with the earliest
 * deadline. Null when there is none.
 */
export async function teacherFocusFor(userId: string, courseId: string, now = new Date()) {
  const rows = await db
    .select({ conceptIds: schema.teacherGoals.conceptIds, deadline: schema.teacherGoals.deadline })
    .from(schema.teacherGoals)
    .innerJoin(schema.cohorts, eq(schema.cohorts.id, schema.teacherGoals.cohortId))
    .innerJoin(
      schema.cohortMembers,
      and(eq(schema.cohortMembers.cohortId, schema.cohorts.id), eq(schema.cohortMembers.userId, userId), eq(schema.cohortMembers.status, 'active')),
    )
    .where(
      and(
        eq(schema.cohorts.courseId, courseId),
        isNull(schema.cohorts.closedAt),
        isNull(schema.teacherGoals.clearedAt),
        or(isNull(schema.teacherGoals.userId), eq(schema.teacherGoals.userId, userId)),
        or(isNull(schema.teacherGoals.deadline), sql`${schema.teacherGoals.deadline} >= ${today(now)}`),
      ),
    );
  if (!rows.length) return null;
  const deadlines = rows.map((r) => r.deadline).filter((d): d is string => d !== null);
  return { conceptIds: [...new Set(rows.flatMap((r) => r.conceptIds))], deadline: deadlines.length ? deadlines.sort()[0]! : null };
}

/** Starts the learner's placement on the class's course again (their answers so far stay). */
export async function resetPlacement(teacher: CurrentUser, cohortId: string, userId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  await activeMember(cohortId, userId);
  const { nodes } = await loadGraph(cohort.courseId);
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId), columns: { selfRatedLevel: true } });
  // A teacher asking for placement means it should run, even for someone who said they were new to the topic.
  const placement = initialPlacement(Math.max(profile?.selfRatedLevel ?? 2, PLACEMENT_MIN_LEVEL), nodes, now);
  if (placement.status !== 'active') throw new HttpError(409, 'This course is too small for placement');
  // The placement being replaced is kept: its answers may have placed concepts, and replay (§4.21) needs it.
  const old = await db.query.enrollments.findFirst({
    where: and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, cohort.courseId)),
    columns: { placement: true },
  });
  const prev = old?.placement;
  if (prev?.belief) {
    const { history = [], ...rest } = prev;
    placement.history = [...history, rest];
  }
  const done = await db
    .update(schema.enrollments)
    .set({ placement })
    .where(and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, cohort.courseId)))
    .returning({ userId: schema.enrollments.userId });
  if (!done.length) throw new HttpError(409, 'This learner hasn’t started the course yet');
  await record(cohortId, userId, teacher, 'reset_placement', {});
  return { ok: true };
}

/** A note for the Tutor and Coach, stored in the learner's memory as the teacher's. */
export async function addTeacherNote(teacher: CurrentUser, cohortId: string, userId: string, note: string) {
  await cohortForTeacher(teacher, cohortId);
  await activeMember(cohortId, userId);
  const text = note.trim();
  if (!text) throw new HttpError(400, 'Write a note first');
  if (text.length > MAX_NOTE) throw new HttpError(400, `Keep notes under ${MAX_NOTE} characters`);
  await appendMemory(userId, 'teacher', text);
  await record(cohortId, userId, teacher, 'note', { note: text });
  return { ok: true };
}

/** What this teacher did for one learner in the class (their own notes included), newest first. */
export async function actionsFor(teacher: CurrentUser, cohortId: string, userId: string) {
  await cohortForTeacher(teacher, cohortId);
  return db
    .select({ action: schema.teacherActions.action, detail: schema.teacherActions.detail, at: schema.teacherActions.createdAt })
    .from(schema.teacherActions)
    .where(and(eq(schema.teacherActions.cohortId, cohortId), eq(schema.teacherActions.userId, userId)))
    .orderBy(desc(schema.teacherActions.createdAt))
    .limit(20);
}
