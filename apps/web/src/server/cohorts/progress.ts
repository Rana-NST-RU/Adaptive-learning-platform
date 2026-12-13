// Class progress for the teacher (Step 52): a concept × learner mastery grid,
// who looks stuck, the class's common mix-ups, placement, activity and streaks,
// and a per-learner drill-down with the same numbers as the learner's own
// insights page.
//
// Privacy (the notice in privacy/notice.ts): only active members of the
// teacher's own class, only answers on the class's course, nothing written
// (states are peeked, not created), and never tutor chats, memory notes,
// emails or birth dates.

import 'server-only';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { detectAffect, effectiveMastery, statusOf, type AffectState, type AttemptSignal, type ConceptState } from '@alp/engine';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { loadGraph, peekStates } from '../learner/repo';
import { conceptViewsOf } from '../learner/service';
import { localTime, safeTimeZone } from '../reminders/plan';
import { minutesByDay, streak, addDays } from '../habits/plan';
import { cohortForTeacher } from './service';

const DAY = 86_400_000;
/** Streaks look back this far (as on the learner's dashboard). */
const HISTORY_DAYS = 400;
/** Affect is read from answers in this window only: an old bad patch isn't "stuck now". */
const AFFECT_DAYS = 14;
/** No practice for this long, after starting, counts as drifting away. */
const IDLE_DAYS = 7;
/** A mix-up seen this often on one concept is flagged. */
const REPEATED_MISCONCEPTION = 2;
const STUCK_AFFECT: AffectState[] = ['frustrated', 'confused', 'disengaged'];

export interface LearnerRow {
  userId: string;
  name: string;
  /** Effective mastery per concept id, and the status the learner's map shows. */
  cells: Record<string, { mastery: number; status: string }>;
  mastered: number;
  placement: 'done' | 'skipped' | 'active' | 'none';
  lastPractised: string | null;
  minutesLast7Days: number;
  streak: number;
  affect: AffectState;
  repeatedMisconceptions: string[];
  stuck: string[];
}

type Graph = Awaited<ReturnType<typeof loadGraph>>;
type CourseAnswer = {
  userId: string;
  conceptId: string;
  at: Date;
  latencyMs: number;
  format: string;
  correct: boolean;
  confidence: number | null;
  hintsUsed: number;
  placement: boolean;
};

async function activeMembers(cohortId: string) {
  return db
    .select({ userId: schema.users.id, name: schema.users.name })
    .from(schema.cohortMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.cohortMembers.userId))
    .where(and(eq(schema.cohortMembers.cohortId, cohortId), eq(schema.cohortMembers.status, 'active')))
    .orderBy(schema.users.name);
}

/** Answers on this course's concepts only (never other courses). */
async function courseAnswers(userIds: string[], conceptIds: string[], since: Date): Promise<CourseAnswer[]> {
  if (!userIds.length || !conceptIds.length) return [];
  return db
    .select({
      userId: schema.attempts.userId,
      conceptId: schema.attempts.conceptId,
      at: schema.attempts.createdAt,
      latencyMs: schema.attempts.latencyMs,
      format: schema.items.format,
      correct: schema.attempts.correct,
      confidence: schema.attempts.confidence,
      hintsUsed: schema.attempts.hintsUsed,
      placement: schema.attempts.placement,
    })
    .from(schema.attempts)
    .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
    .where(and(inArray(schema.attempts.userId, userIds), inArray(schema.attempts.conceptId, conceptIds), gte(schema.attempts.createdAt, since)))
    .orderBy(schema.attempts.createdAt);
}

function learnerRow(
  member: { userId: string; name: string },
  graph: Graph,
  states: Record<string, ConceptState>,
  answers: CourseAnswer[],
  placement: LearnerRow['placement'],
  tz: string,
  now: Date,
): LearnerRow {
  const cells: LearnerRow['cells'] = {};
  for (const n of graph.nodes) {
    const s = states[n.id]!;
    cells[n.id] = { mastery: effectiveMastery(s, now), status: statusOf(n, states, (x) => effectiveMastery(x, now)) };
  }

  const days = minutesByDay(answers, tz);
  const today = localTime(now, tz).date;
  const weekAgo = addDays(today, -6);
  let minutesLast7Days = 0;
  for (const [d, m] of days) if (d >= weekAgo) minutesLast7Days += m;
  const last = answers.at(-1)?.at ?? null;

  const recent: AttemptSignal[] = answers
    .filter((a) => !a.placement && a.at.getTime() >= now.getTime() - AFFECT_DAYS * DAY)
    .map((a) => ({
      conceptId: a.conceptId,
      correct: a.correct,
      confidence: a.confidence,
      latencyMs: a.latencyMs,
      hintsUsed: a.hintsUsed,
      at: a.at.toISOString(),
    }));
  const affect = detectAffect(recent).state;

  const repeatedMisconceptions: string[] = [];
  for (const c of graph.concepts) {
    for (const [id, n] of Object.entries(states[c.id]?.misconceptions ?? {})) {
      if (n >= REPEATED_MISCONCEPTION) repeatedMisconceptions.push(c.misconceptions.find((m) => m.id === id)?.description ?? id);
    }
  }

  const stuck: string[] = [];
  if (STUCK_AFFECT.includes(affect)) stuck.push(`seems ${affect} lately`);
  if (repeatedMisconceptions.length) stuck.push(`repeats ${repeatedMisconceptions.length === 1 ? 'a mix-up' : `${repeatedMisconceptions.length} mix-ups`}`);
  if (!last) stuck.push('hasn’t started');
  else if (now.getTime() - last.getTime() >= IDLE_DAYS * DAY) stuck.push(`no practice for ${Math.floor((now.getTime() - last.getTime()) / DAY)} days`);

  return {
    userId: member.userId,
    name: member.name,
    cells,
    mastered: Object.values(cells).filter((c) => c.status === 'mastered').length,
    placement,
    lastPractised: last?.toISOString() ?? null,
    minutesLast7Days: Math.round(minutesLast7Days),
    streak: streak(days.keys(), today).current,
    affect,
    repeatedMisconceptions,
    stuck,
  };
}

async function contextFor(userIds: string[], courseId: string) {
  if (!userIds.length) return { placement: new Map<string, LearnerRow['placement']>(), tz: new Map<string, string>() };
  const [enrolments, profiles] = await Promise.all([
    db
      .select({ userId: schema.enrollments.userId, placement: schema.enrollments.placement })
      .from(schema.enrollments)
      .where(and(eq(schema.enrollments.courseId, courseId), inArray(schema.enrollments.userId, userIds))),
    db
      .select({ userId: schema.learnerProfiles.userId, timezone: schema.learnerProfiles.timezone })
      .from(schema.learnerProfiles)
      .where(inArray(schema.learnerProfiles.userId, userIds)),
  ]);
  return {
    placement: new Map(enrolments.map((e) => [e.userId, (e.placement?.status ?? 'none') as LearnerRow['placement']])),
    tz: new Map(profiles.map((p) => [p.userId, safeTimeZone(p.timezone)])),
  };
}

/** The whole class at a glance. */
export async function classProgress(teacher: CurrentUser, cohortId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  const graph = await loadGraph(cohort.courseId);
  const members = await activeMembers(cohortId);
  const ids = members.map((m) => m.userId);
  const answers = await courseAnswers(
    ids,
    graph.nodes.map((n) => n.id),
    new Date(now.getTime() - HISTORY_DAYS * DAY),
  );
  const ctx = await contextFor(ids, cohort.courseId);
  const conceptIds = graph.nodes.map((n) => n.id);
  const states = await Promise.all(members.map(async (m) => (await peekStates(m.userId, conceptIds)).states));
  const learners = members.map((m, i) =>
    learnerRow(
      m,
      graph,
      states[i]!,
      answers.filter((a) => a.userId === m.userId),
      ctx.placement.get(m.userId) ?? 'none',
      ctx.tz.get(m.userId) ?? safeTimeZone(null),
      now,
    ),
  );

  // The class's common mix-ups: how many learners have each, from the same counts as their "Watch out for".
  const common = new Map<string, { concept: string; description: string; learners: number }>();
  for (const st of states) {
    for (const c of graph.concepts) {
      for (const [id, n] of Object.entries(st[c.id]?.misconceptions ?? {})) {
        if (n <= 0) continue;
        const key = `${c.id}:${id}`;
        const e = common.get(key) ?? { concept: c.name, description: c.misconceptions.find((x) => x.id === id)?.description ?? id, learners: 0 };
        e.learners++;
        common.set(key, e);
      }
    }
  }

  return {
    cohort: { id: cohort.id, name: cohort.name },
    concepts: graph.nodes.map((n) => ({ id: n.id, name: n.name })),
    learners,
    misconceptions: [...common.values()].sort((a, b) => b.learners - a.learners || a.concept.localeCompare(b.concept)).slice(0, 8),
  };
}

/** One learner, as their own insights page shows them, for this course only. */
export async function learnerProgress(teacher: CurrentUser, cohortId: string, userId: string, now = new Date()) {
  const cohort = await cohortForTeacher(teacher, cohortId);
  const member = (await activeMembers(cohortId)).find((m) => m.userId === userId);
  if (!member) throw new HttpError(404, 'Not in this class');
  const graph = await loadGraph(cohort.courseId);
  const conceptIds = graph.nodes.map((n) => n.id);
  const { states } = await peekStates(userId, conceptIds);
  const answers = await courseAnswers([userId], conceptIds, new Date(now.getTime() - HISTORY_DAYS * DAY));
  const ctx = await contextFor([userId], cohort.courseId);
  const summary = learnerRow(member, graph, states, answers, ctx.placement.get(userId) ?? 'none', ctx.tz.get(userId) ?? safeTimeZone(null), now);
  const concepts = conceptViewsOf(graph.concepts, graph.nodes, states, now).map(({ summary: _s, prerequisites: _p, order: _o, ...c }) => c);
  return { cohort: { id: cohort.id, name: cohort.name }, learner: summary, concepts };
}
