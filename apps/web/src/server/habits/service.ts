// Daily goal, streaks and goal suggestions (Step 46): the DB side of habits/plan.ts.

import 'server-only';
import { and, eq, gte } from 'drizzle-orm';
import { isDue } from '@alp/engine';
import { db, schema } from '../db';
import { visibleCourses } from '../learner/visibility';
import { localTime, safeTimeZone } from '../reminders/plan';
import { dailyProgress, minutesByDay, streak, suggestGoal, type DailyProgress, type GoalSuggestion, type Streak } from './plan';

/** Streaks look back at most this far. */
const HISTORY_DAYS = 400;

export interface HabitOverview {
  today: DailyProgress;
  streak: Streak;
  /** Reviews due in each enrolled course, most first; courses with none left out. */
  due: { courseId: string; title: string; due: number }[];
  suggestion: GoalSuggestion | null;
}

export async function habitOverview(userId: string, now: Date = new Date()): Promise<HabitOverview> {
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, userId) });
  const tz = safeTimeZone(profile?.timezone);
  const goal = profile?.dailyGoalMinutes ?? 20;
  const today = localTime(now, tz).date;

  const [answers, states] = await Promise.all([
    db
      .select({ at: schema.attempts.createdAt, latencyMs: schema.attempts.latencyMs, format: schema.items.format })
      .from(schema.attempts)
      .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
      .where(and(eq(schema.attempts.userId, userId), gte(schema.attempts.createdAt, new Date(now.getTime() - HISTORY_DAYS * 86_400_000)))),
    db
      .select({ memory: schema.conceptStates.memory, courseId: schema.courses.id, title: schema.courses.title })
      .from(schema.conceptStates)
      .innerJoin(schema.concepts, eq(schema.concepts.id, schema.conceptStates.conceptId))
      .innerJoin(schema.courses, and(eq(schema.courses.id, schema.concepts.courseId), visibleCourses(userId)))
      .innerJoin(schema.enrollments, and(eq(schema.enrollments.userId, schema.conceptStates.userId), eq(schema.enrollments.courseId, schema.concepts.courseId)))
      .where(eq(schema.conceptStates.userId, userId)),
  ]);

  const days = minutesByDay(answers, tz);
  const due = new Map<string, { courseId: string; title: string; due: number }>();
  for (const s of states) {
    if (!isDue(s.memory, now)) continue;
    const c = due.get(s.courseId) ?? { courseId: s.courseId, title: s.title, due: 0 };
    c.due++;
    due.set(s.courseId, c);
  }

  return {
    today: dailyProgress(days.get(today) ?? 0, goal),
    streak: streak(days.keys(), today),
    due: [...due.values()].sort((a, b) => b.due - a.due),
    suggestion: suggestGoal({ goal, days, today, reviewedOn: profile?.goalReviewedAt ? localTime(profile.goalReviewedAt, tz).date : null }),
  };
}
