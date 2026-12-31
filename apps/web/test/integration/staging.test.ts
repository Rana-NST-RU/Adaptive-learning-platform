// Staging data (Phase J release process): demo accounts for each role, a class
// and learners with practice through the real answer path; it refuses a
// database with real accounts, and running it again changes no progress.

import { count, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { verifyPassword } from '../../src/server/auth';
import { db, schema } from '../../src/server/db';
import { normaliseCode } from '../../src/server/cohorts/codes';
import { DEMO_ACCOUNTS, seedStaging } from '../../src/server/db/seed/staging';
import { newUser } from './helpers';

const PASSWORD = 'staging-demo-password-1';
const emails = DEMO_ACCOUNTS.map((a) => a.email);
const attemptsOf = async (email: string) => {
  const u = (await db.query.users.findFirst({ where: eq(schema.users.email, email) }))!;
  const rows = await db.select({ correct: schema.attempts.correct }).from(schema.attempts).where(eq(schema.attempts.userId, u.id));
  return { n: rows.length, right: rows.filter((r) => r.correct).length };
};

describe('seedStaging', () => {
  it('refuses a database with real accounts, and a short password', async () => {
    await newUser();
    await expect(seedStaging({ password: PASSWORD })).rejects.toThrow(/outside @demo\.test, so it looks like a real one/);
    await expect(seedStaging({ password: 'short', allowOtherAccounts: true })).rejects.toThrow(/at least 12 characters/);
    expect((await db.select({ n: count() }).from(schema.users).where(inArray(schema.users.email, emails)))[0]!.n).toBe(0);
  });

  it('makes demo accounts, a class and learners with practice, and changes no progress when run again', async () => {
    const first = await seedStaging({ password: PASSWORD, allowOtherAccounts: true });
    expect(first.accounts).toBe(DEMO_ACCOUNTS.length);

    const users = await db.query.users.findMany({ where: inArray(schema.users.email, emails) });
    for (const a of DEMO_ACCOUNTS) {
      const u = users.find((x) => x.email === a.email)!;
      expect(u.role).toBe(a.role);
      expect(u.emailVerifiedAt).not.toBeNull();
      expect(await verifyPassword(PASSWORD, u.passwordHash)).toBe(true);
    }

    const steady = await attemptsOf('learner.steady@demo.test');
    const struggling = await attemptsOf('learner.struggling@demo.test');
    expect(steady.n).toBe(first.answered['learner.steady@demo.test']);
    expect(steady.n).toBeGreaterThan(20);
    expect(struggling.n).toBeGreaterThan(10);
    expect(steady.right / steady.n).toBeGreaterThan(struggling.right / struggling.n);
    expect((await attemptsOf('learner.new@demo.test')).n).toBe(0);

    const cohort = (await db.query.cohorts.findFirst({ where: eq(schema.cohorts.joinCode, normaliseCode(first.classCode)) }))!;
    const members = await db.query.cohortMembers.findMany({ where: eq(schema.cohortMembers.cohortId, cohort.id) });
    expect(members.map((m) => m.status)).toEqual(['active', 'active']);

    const again = await seedStaging({ password: PASSWORD, allowOtherAccounts: true });
    expect(again.coursesSeeded).toEqual([]);
    expect(Object.values(again.answered)).toEqual([0, 0]);
    expect(again.classCode).toBe(first.classCode);
    expect(await attemptsOf('learner.steady@demo.test')).toEqual(steady);
    expect((await db.select({ n: count() }).from(schema.cohorts).where(eq(schema.cohorts.teacherId, cohort.teacherId)))[0]!.n).toBe(1);
  }, 120_000);
});
