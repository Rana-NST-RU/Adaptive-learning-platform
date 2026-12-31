// Staging data (docs/RELEASING.md): the two seed courses, demo accounts for
// each role, a class, and learners with some practice behind them, so every
// page has something to show. Never real people: staging must not hold a copy
// of production (learners include children). Progress goes through the real
// answer path (startSession, submitAnswer), so the learner model is what a
// learner answering those questions would get. Safe to run again: accounts
// are updated, and learners who already practised are left as they are.

import { and, count, eq, inArray, notLike } from 'drizzle-orm';
import type { CurrentUser } from '../../auth';
import { hashPassword } from '../../auth';
import { formatCode, normaliseCode } from '../../cohorts/codes';
import { createCohort, joinCohort } from '../../cohorts/service';
import { endSession, enroll, nextStep, startSession, submitAnswer } from '../../learner/service';
import { db, schema } from '../index';
import { DSA_COURSE } from './dsa';
import { seedDsaCourse, seedProbabilityCourse } from './load';
import { PROB_COURSE } from './probability';

export const DEMO_DOMAIN = 'demo.test'; // reserved (RFC 2606): no mail can reach it
export const STAGING_PASSWORD_MIN = 12;
const CLASS_NAME = 'Demo class';

type Role = 'learner' | 'teacher' | 'admin';
interface DemoAccount {
  email: string;
  name: string;
  role: Role;
  /** Questions to answer in each seed course, and how often correctly. */
  practice?: { answers: number; accuracy: number };
  inClass?: boolean;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { email: `admin@${DEMO_DOMAIN}`, name: 'Demo Admin', role: 'admin' },
  { email: `teacher@${DEMO_DOMAIN}`, name: 'Demo Teacher', role: 'teacher' },
  { email: `learner.new@${DEMO_DOMAIN}`, name: 'Nita New', role: 'learner' },
  { email: `learner.steady@${DEMO_DOMAIN}`, name: 'Sam Steady', role: 'learner', practice: { answers: 24, accuracy: 0.8 }, inClass: true },
  { email: `learner.struggling@${DEMO_DOMAIN}`, name: 'Ravi Struggling', role: 'learner', practice: { answers: 16, accuracy: 0.35 }, inClass: true },
];

export interface StagingSummary {
  coursesSeeded: string[];
  accounts: number;
  answered: Record<string, number>;
  classCode: string;
}

/** A small seeded random generator (mulberry32), so a re-seeded staging looks the same. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const asUser = (u: typeof schema.users.$inferSelect): CurrentUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  birthYear: u.birthYear,
  birthMonth: u.birthMonth,
  consent: 'ok',
  emailVerified: true,
});

async function practise(userId: string, courseId: string, answers: number, accuracy: number, rnd: () => number) {
  await enroll(userId, courseId);
  await db
    .update(schema.enrollments)
    .set({ placement: { status: 'skipped', belief: null } })
    .where(and(eq(schema.enrollments.userId, userId), eq(schema.enrollments.courseId, courseId)));
  let step = await startSession(userId, courseId);
  let done = 0;
  for (let guard = 0; done < answers && guard < answers * 4; guard++) {
    if (!step.item) {
      if (step.questions) break; // nothing left to ask without agents
      step = await nextStep(userId, step.sessionId);
      continue;
    }
    const item = (await db.query.items.findFirst({ where: eq(schema.items.id, step.item.id) }))!;
    const right = rnd() < accuracy;
    const wrong = item.options.find((o) => o.id !== item.answer)?.id ?? 'not sure';
    await submitAnswer(userId, step.sessionId, {
      itemId: item.id,
      response: right ? item.answer : wrong,
      confidence: right ? 4 : 2,
      latencyMs: 6_000 + Math.round(rnd() * 30_000),
    });
    done++;
    step = await nextStep(userId, step.sessionId);
  }
  await endSession(userId, step.sessionId);
  return done;
}

export async function seedStaging(opts: { password: string; allowOtherAccounts?: boolean }): Promise<StagingSummary> {
  if (opts.password.length < STAGING_PASSWORD_MIN)
    throw new Error(`the demo password must be at least ${STAGING_PASSWORD_MIN} characters (staging is on the internet)`);
  if (!opts.allowOtherAccounts) {
    const [{ n }] = (await db
      .select({ n: count() })
      .from(schema.users)
      .where(notLike(schema.users.email, `%@${DEMO_DOMAIN}`))) as [{ n: number }];
    if (n > 0)
      throw new Error(
        `refusing: this database has ${n} account${n === 1 ? '' : 's'} outside @${DEMO_DOMAIN}, so it looks like a real one. Staging gets seeded data only.`,
      );
  }

  const coursesSeeded: string[] = [];
  const courseIds: string[] = [];
  for (const [course, seed] of [
    [DSA_COURSE, seedDsaCourse],
    [PROB_COURSE, seedProbabilityCourse],
  ] as const) {
    let row = await db.query.courses.findFirst({ where: eq(schema.courses.slug, course.slug), columns: { id: true } });
    if (!row) {
      row = { id: (await seed(db)).courseId };
      coursesSeeded.push(course.title);
    }
    courseIds.push(row.id);
  }

  const passwordHash = await hashPassword(opts.password);
  const users = new Map<string, typeof schema.users.$inferSelect>();
  for (const a of DEMO_ACCOUNTS) {
    const [u] = await db
      .insert(schema.users)
      .values({ email: a.email, name: a.name, role: a.role, passwordHash, birthYear: 1995, birthMonth: 6, emailVerifiedAt: new Date() })
      .onConflictDoUpdate({ target: schema.users.email, set: { name: a.name, role: a.role, passwordHash } })
      .returning();
    users.set(a.email, u!);
  }

  // The class: the teacher's, on the first course, with the practising learners in it.
  const teacher = users.get(`teacher@${DEMO_DOMAIN}`)!;
  let cohort = await db.query.cohorts.findFirst({ where: and(eq(schema.cohorts.teacherId, teacher.id), eq(schema.cohorts.name, CLASS_NAME)) });
  if (!cohort) cohort = await createCohort(asUser(teacher), { name: CLASS_NAME, courseId: courseIds[0]! });
  for (const a of DEMO_ACCOUNTS.filter((x) => x.inClass)) await joinCohort(asUser(users.get(a.email)!), cohort.joinCode, true);

  const answered: Record<string, number> = {};
  const rnd = random(20261231);
  for (const a of DEMO_ACCOUNTS.filter((x) => x.practice)) {
    const u = users.get(a.email)!;
    const [{ n }] = (await db.select({ n: count() }).from(schema.attempts).where(eq(schema.attempts.userId, u.id))) as [{ n: number }];
    answered[a.email] = 0;
    if (n > 0) continue;
    for (const courseId of courseIds) answered[a.email]! += await practise(u.id, courseId, a.practice!.answers, a.practice!.accuracy, rnd);
  }

  const [{ n: accounts }] = (await db
    .select({ n: count() })
    .from(schema.users)
    .where(
      inArray(
        schema.users.email,
        DEMO_ACCOUNTS.map((a) => a.email),
      ),
    )) as [{ n: number }];
  return { coursesSeeded, accounts, answered, classCode: formatCode(normaliseCode(cohort.joinCode)) };
}
