// Classes (Step 51). A teacher opens a cohort on a course and shares its join
// code; a learner joins with the code after reading what the teacher will see.
//
// Consent (your choices): an under-16 waits in the class until the teacher
// confirms them, and that confirmation records the school's consent. When the
// membership ends (the learner leaves, the teacher removes them or closes the
// class), that consent is withdrawn: with no other approval the account pauses,
// and retention deletes it 30 days later. 16-and-overs join at once.

import 'server-only';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { hasRole } from '../access';
import { consentNeeded } from '../privacy/age';
import { grantSchoolConsent } from '../privacy/consent';
import { NOTICE_VERSION } from '../privacy/notice';
import { enroll } from '../learner/service';
import { formatCode, newJoinCode, normaliseCode } from './codes';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// ── Teacher side ───────────────────────────────────────────────────────────

/** Courses a teacher can open a class on: ready ones that are ready-made or theirs and published (Step 54); any ready course for an admin. */
export async function cohortCourseChoices(user: CurrentUser) {
  return db
    .select({ id: schema.courses.id, title: schema.courses.title })
    .from(schema.courses)
    .where(
      and(
        eq(schema.courses.status, 'ready'),
        user.role === 'admin' ? undefined : sql`((${schema.courses.ownerId} is null and ${schema.courses.source} = 'seed') or (${schema.courses.ownerId} = ${user.id} and ${schema.courses.publishedAt} is not null))`,
      ),
    )
    .orderBy(asc(schema.courses.title));
}

export async function createCohort(teacher: CurrentUser, input: { name: string; courseId: string }) {
  if (!hasRole(teacher, 'teacher')) throw new HttpError(403, 'Not allowed');
  const choices = await cohortCourseChoices(teacher);
  if (!choices.some((c) => c.id === input.courseId)) throw new HttpError(404, 'Course not available');
  for (let tries = 0; tries < 3; tries++) {
    const [row] = await db
      .insert(schema.cohorts)
      .values({ teacherId: teacher.id, courseId: input.courseId, name: input.name.trim(), joinCode: newJoinCode() })
      .onConflictDoNothing({ target: schema.cohorts.joinCode })
      .returning();
    if (row) return { ...row, joinCode: formatCode(row.joinCode) };
  }
  throw new HttpError(503, 'Could not make a join code, please try again');
}

/** The class, if this teacher runs it (or the user is an admin); 404 otherwise, so other classes stay invisible. */
export async function cohortForTeacher(user: CurrentUser, cohortId: string) {
  if (!hasRole(user, 'teacher')) throw new HttpError(403, 'Not allowed');
  const cohort = await db.query.cohorts.findFirst({ where: eq(schema.cohorts.id, cohortId) });
  if (!cohort || (user.role !== 'admin' && cohort.teacherId !== user.id)) throw new HttpError(404, 'Class not found');
  return cohort;
}

/** A teacher's classes (every class for an admin), newest first, with member counts. */
export async function portalCohorts(user: CurrentUser) {
  const members = db
    .select({
      cohortId: schema.cohortMembers.cohortId,
      active: sql<number>`count(*) filter (where ${schema.cohortMembers.status} = 'active')`.mapWith(Number).as('active'),
      pending: sql<number>`count(*) filter (where ${schema.cohortMembers.status} = 'pending')`.mapWith(Number).as('pending'),
    })
    .from(schema.cohortMembers)
    .groupBy(schema.cohortMembers.cohortId)
    .as('m');
  const rows = await db
    .select({
      id: schema.cohorts.id,
      name: schema.cohorts.name,
      joinCode: schema.cohorts.joinCode,
      closedAt: schema.cohorts.closedAt,
      teacherId: schema.cohorts.teacherId,
      courseTitle: schema.courses.title,
      active: members.active,
      pending: members.pending,
    })
    .from(schema.cohorts)
    .innerJoin(schema.courses, eq(schema.courses.id, schema.cohorts.courseId))
    .leftJoin(members, eq(members.cohortId, schema.cohorts.id))
    .where(user.role === 'admin' ? undefined : eq(schema.cohorts.teacherId, user.id))
    .orderBy(desc(schema.cohorts.createdAt));
  return rows.map((r) => ({ ...r, joinCode: formatCode(r.joinCode), active: r.active ?? 0, pending: r.pending ?? 0 }));
}

/** One class for its teacher: the code and the learners (names only; teachers don't see emails or birth dates). */
export async function cohortDetail(user: CurrentUser, cohortId: string) {
  const cohort = await cohortForTeacher(user, cohortId);
  const course = await db.query.courses.findFirst({ where: eq(schema.courses.id, cohort.courseId), columns: { title: true } });
  const members = await db
    .select({ userId: schema.users.id, name: schema.users.name, status: schema.cohortMembers.status, joinedAt: schema.cohortMembers.joinedAt })
    .from(schema.cohortMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.cohortMembers.userId))
    .where(eq(schema.cohortMembers.cohortId, cohortId))
    .orderBy(asc(schema.users.name));
  return {
    id: cohort.id,
    name: cohort.name,
    joinCode: formatCode(cohort.joinCode),
    closedAt: cohort.closedAt,
    courseTitle: course?.title ?? '',
    members,
  };
}

/** The teacher confirms a waiting under-16 is in their class: that records the school's consent. */
export async function approveMember(teacher: CurrentUser, cohortId: string, userId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  if (cohort.closedAt) throw new HttpError(409, 'This class is closed');
  await db.transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(schema.cohortMembers)
      .where(and(eq(schema.cohortMembers.cohortId, cohortId), eq(schema.cohortMembers.userId, userId)))
      .for('update');
    if (!m) throw new HttpError(404, 'Not in this class');
    if (m.status === 'active') return;
    const consentId = await grantSchoolConsent(userId, teacher, now, tx);
    await tx
      .update(schema.cohortMembers)
      .set({ status: 'active', consentId, approvedAt: now })
      .where(and(eq(schema.cohortMembers.cohortId, cohortId), eq(schema.cohortMembers.userId, userId)));
  });
  await enroll(userId, cohort.courseId);
  return { ok: true };
}

/** Ends a membership and withdraws the school consent it gave, if any. */
async function endMembership(tx: Tx, cohortId: string, userId: string, now: Date) {
  const [gone] = await tx
    .delete(schema.cohortMembers)
    .where(and(eq(schema.cohortMembers.cohortId, cohortId), eq(schema.cohortMembers.userId, userId)))
    .returning({ consentId: schema.cohortMembers.consentId });
  if (gone?.consentId) await tx.update(schema.consents).set({ status: 'withdrawn', decidedAt: now }).where(eq(schema.consents.id, gone.consentId));
  return !!gone;
}

/** The teacher removes a learner (or declines a waiting one). */
export async function removeMember(teacher: CurrentUser, cohortId: string, userId: string, now = new Date()) {
  await cohortForTeacher(teacher, cohortId);
  const removed = await db.transaction((tx) => endMembership(tx, cohortId, userId, now));
  if (!removed) throw new HttpError(404, 'Not in this class');
  return { ok: true };
}

/** The school's agreement ends: the class closes, every learner leaves it and its consents are withdrawn. */
export async function closeCohort(teacher: CurrentUser, cohortId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  if (cohort.closedAt) return { removed: 0 };
  return db.transaction(async (tx) => {
    await tx.update(schema.cohorts).set({ closedAt: now }).where(eq(schema.cohorts.id, cohortId));
    const members = await tx.select({ userId: schema.cohortMembers.userId }).from(schema.cohortMembers).where(eq(schema.cohortMembers.cohortId, cohortId));
    for (const m of members) await endMembership(tx, cohortId, m.userId, now);
    return { removed: members.length };
  });
}

// ── Learner side ───────────────────────────────────────────────────────────

/** Joins the open class with this code. Needs `agreed`: the learner has read what the teacher will see. */
export async function joinCohort(user: CurrentUser, code: string, agreed: boolean, now = new Date()) {
  if (!agreed) throw new HttpError(400, 'Please read and accept what your teacher will see');
  const cohort = await db.query.cohorts.findFirst({ where: and(eq(schema.cohorts.joinCode, normaliseCode(code)), isNull(schema.cohorts.closedAt)) });
  if (!cohort) throw new HttpError(404, 'No open class has that code');
  if (cohort.teacherId === user.id) throw new HttpError(409, 'This is your own class');
  const status = consentNeeded(user, now) ? ('pending' as const) : ('active' as const);
  const [row] = await db
    .insert(schema.cohortMembers)
    .values({ cohortId: cohort.id, userId: user.id, status, agreedNotice: NOTICE_VERSION, joinedAt: now, approvedAt: status === 'active' ? now : null })
    .onConflictDoNothing()
    .returning({ status: schema.cohortMembers.status });
  const current =
    row?.status ??
    (await db.query.cohortMembers.findFirst({ where: and(eq(schema.cohortMembers.cohortId, cohort.id), eq(schema.cohortMembers.userId, user.id)) }))!.status;
  if (current === 'active') await enroll(user.id, cohort.courseId);
  return { cohortId: cohort.id, name: cohort.name, courseId: cohort.courseId, status: current };
}

/** The classes a learner is in or waiting for. `consentFromClass` means leaving withdraws the school's approval. */
export async function myCohorts(userId: string) {
  const rows = await db
    .select({
      id: schema.cohorts.id,
      name: schema.cohorts.name,
      courseId: schema.cohorts.courseId,
      courseTitle: schema.courses.title,
      teacherName: schema.users.name,
      status: schema.cohortMembers.status,
      consentId: schema.cohortMembers.consentId,
    })
    .from(schema.cohortMembers)
    .innerJoin(schema.cohorts, eq(schema.cohorts.id, schema.cohortMembers.cohortId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.cohorts.courseId))
    .innerJoin(schema.users, eq(schema.users.id, schema.cohorts.teacherId))
    .where(eq(schema.cohortMembers.userId, userId))
    .orderBy(asc(schema.cohorts.name));
  return rows.map(({ consentId, ...r }) => ({ ...r, consentFromClass: consentId !== null }));
}

export async function leaveCohort(user: CurrentUser, cohortId: string, now = new Date()) {
  const left = await db.transaction((tx) => endMembership(tx, cohortId, user.id, now));
  if (!left) throw new HttpError(404, 'You’re not in that class');
  return { ok: true };
}
