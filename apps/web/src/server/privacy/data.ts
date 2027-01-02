// A learner's own data (Step 50): download everything, delete one of the
// assistants' memory notes, or delete the account. Work for accounts still
// waiting for consent too, so nobody is stuck with data they can't remove.

import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, verifyPassword, type CurrentUser } from '../auth';

/** Everything stored about the user, as JSON. Secrets (password hash, tokens) are left out. */
export async function exportData(userId: string) {
  const by = <T extends { userId: unknown }>(t: T) => eq(t.userId as never, userId);
  const [user] = await db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      email: schema.users.email,
      role: schema.users.role,
      birthYear: schema.users.birthYear,
      birthMonth: schema.users.birthMonth,
      emailVerifiedAt: schema.users.emailVerifiedAt,
      termsVersion: schema.users.termsVersion,
      termsAcceptedAt: schema.users.termsAcceptedAt,
      createdAt: schema.users.createdAt,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!user) throw new HttpError(404, 'No such user');
  const [profile] = await db.select().from(schema.learnerProfiles).where(by(schema.learnerProfiles));
  const { unsubscribeToken: _secret, ...profileOut } = profile ?? ({} as Record<string, unknown>);
  const consents = await db
    .select({
      kind: schema.consents.kind,
      parentEmail: schema.consents.parentEmail,
      status: schema.consents.status,
      noticeVersion: schema.consents.noticeVersion,
      createdAt: schema.consents.createdAt,
      decidedAt: schema.consents.decidedAt,
    })
    .from(schema.consents)
    .where(by(schema.consents));
  return {
    exportedAt: new Date().toISOString(),
    user,
    profile: profile ? profileOut : null,
    consents,
    roleChanges: await db.select().from(schema.roleChanges).where(by(schema.roleChanges)),
    enrollments: await db.select().from(schema.enrollments).where(by(schema.enrollments)),
    conceptStates: await db.select().from(schema.conceptStates).where(by(schema.conceptStates)),
    sessions: await db.select().from(schema.sessions).where(by(schema.sessions)),
    attempts: await db.select().from(schema.attempts).where(by(schema.attempts)),
    tutorMessages: await db.select().from(schema.tutorMessages).where(by(schema.tutorMessages)),
    reminders: await db.select().from(schema.reminderLog).where(by(schema.reminderLog)),
    uploads: await db.select().from(schema.documents).where(eq(schema.documents.ownerId, userId)),
    agentRuns: await db.select().from(schema.agentRuns).where(by(schema.agentRuns)),
    // Phase J privacy: classes, what teachers set for or noted about the learner,
    // and what the user made or changed as a teacher. Join codes are left out
    // (class secrets). server/privacy/coverage.ts lists every user column.
    classes: await db
      .select({
        cohortId: schema.cohortMembers.cohortId,
        className: schema.cohorts.name,
        status: schema.cohortMembers.status,
        agreedNotice: schema.cohortMembers.agreedNotice,
        joinedAt: schema.cohortMembers.joinedAt,
        approvedAt: schema.cohortMembers.approvedAt,
      })
      .from(schema.cohortMembers)
      .innerJoin(schema.cohorts, eq(schema.cohorts.id, schema.cohortMembers.cohortId))
      .where(by(schema.cohortMembers)),
    teacherGoals: await db
      .select({ cohortId: schema.teacherGoals.cohortId, conceptIds: schema.teacherGoals.conceptIds, deadline: schema.teacherGoals.deadline, clearedAt: schema.teacherGoals.clearedAt, createdAt: schema.teacherGoals.createdAt })
      .from(schema.teacherGoals)
      .where(by(schema.teacherGoals)),
    teacherActions: await db
      .select({ cohortId: schema.teacherActions.cohortId, action: schema.teacherActions.action, detail: schema.teacherActions.detail, createdAt: schema.teacherActions.createdAt })
      .from(schema.teacherActions)
      .where(by(schema.teacherActions)),
    coursesBuilt: await db
      .select({
        id: schema.courses.id,
        title: schema.courses.title,
        goal: schema.courses.goal,
        source: schema.courses.source,
        status: schema.courses.status,
        publishedAt: schema.courses.publishedAt,
        createdAt: schema.courses.createdAt,
      })
      .from(schema.courses)
      .where(eq(schema.courses.ownerId, userId)),
    courseEdits: await db.select().from(schema.courseEdits).where(by(schema.courseEdits)),
    classesTaught: await db
      .select({ id: schema.cohorts.id, name: schema.cohorts.name, courseId: schema.cohorts.courseId, closedAt: schema.cohorts.closedAt, createdAt: schema.cohorts.createdAt })
      .from(schema.cohorts)
      .where(eq(schema.cohorts.teacherId, userId)),
    itemReviews: await db.select().from(schema.itemReviews).where(by(schema.itemReviews)),
    // Phase J: where the account is signed in (no tokens, which aren't stored in the clear anyway).
    signIns: await db
      .select({ createdAt: schema.authSessions.createdAt, lastSeenAt: schema.authSessions.lastSeenAt, userAgent: schema.authSessions.userAgent, revokedAt: schema.authSessions.revokedAt })
      .from(schema.authSessions)
      .where(by(schema.authSessions)),
  };
}

/** Correct the account's name (Phase J privacy: the right to correction). Email changes go through the privacy contact for now. */
export async function updateName(userId: string, name: string) {
  const [row] = await db.update(schema.users).set({ name }).where(eq(schema.users.id, userId)).returning({ name: schema.users.name });
  if (!row) throw new HttpError(404, 'No such user');
  return row;
}

/** Delete one memory note, identified by when it was written. */
export async function deleteMemoryNote(userId: string, at: string) {
  const [profile] = await db.select({ memory: schema.learnerProfiles.memory }).from(schema.learnerProfiles).where(eq(schema.learnerProfiles.userId, userId));
  const memory = profile?.memory ?? [];
  const kept = memory.filter((n) => n.at !== at);
  if (kept.length === memory.length) throw new HttpError(404, 'That note is already gone');
  await db.update(schema.learnerProfiles).set({ memory: kept }).where(eq(schema.learnerProfiles.userId, userId));
  return { remaining: kept.length };
}

/**
 * Delete the account and everything linked to it (the foreign keys cascade),
 * plus jobs that name the user. Courses the user built stay for their other
 * learners, without an owner. Admins are removed from the command line first,
 * so the last admin can't vanish by accident.
 */
export async function deleteAccount(user: CurrentUser, password: string) {
  if (user.role === 'admin') throw new HttpError(403, 'Admins can’t delete their own account here. Change your role from the server’s command line first.');
  const [row] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, user.id));
  if (!row || !(await verifyPassword(password, row.hash))) throw new HttpError(401, 'Wrong password');
  await db.transaction(async (tx) => {
    await tx.delete(schema.jobs).where(sql`${schema.jobs.payload}->>'userId' = ${user.id}`);
    await tx.delete(schema.users).where(eq(schema.users.id, user.id));
  });
}
