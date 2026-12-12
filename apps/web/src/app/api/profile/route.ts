import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/server/db';
import { requireUser } from '@/server/auth';
import { handler, body } from '@/server/http';
import { newUnsubscribeToken } from '@/server/reminders/send';
import { safeTimeZone } from '@/server/reminders/plan';

const Input = z.object({
  goal: z.string().trim().max(500).optional(),
  interests: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  selfRatedLevel: z.number().int().min(1).max(5).optional(),
  dailyGoalMinutes: z.number().int().min(5).max(180).optional(),
  remindersEnabled: z.boolean().optional(),
  timezone: z.string().trim().max(64).optional(),
  /** "Keep my goal": declines the Coach's goal suggestion for a week (Step 46). */
  keepGoal: z.literal(true).optional(),
});

export const PUT = handler(async (req: Request) => {
  const user = await requireUser();
  const { timezone, keepGoal, ...input } = await body(req, Input);
  const set = {
    ...input,
    ...(timezone !== undefined && { timezone: safeTimeZone(timezone) }),
    // Setting the goal or keeping it restarts the week before the next suggestion.
    ...((keepGoal || input.dailyGoalMinutes !== undefined) && { goalReviewedAt: new Date() }),
  };
  await db
    .insert(schema.learnerProfiles)
    .values({ userId: user.id, ...set })
    .onConflictDoUpdate({ target: schema.learnerProfiles.userId, set: { ...set, updatedAt: new Date() } });
  // Turning reminders on needs an unsubscribe link; mint the token once and keep it.
  if (input.remindersEnabled) {
    await db
      .update(schema.learnerProfiles)
      .set({ unsubscribeToken: newUnsubscribeToken() })
      .where(and(eq(schema.learnerProfiles.userId, user.id), isNull(schema.learnerProfiles.unsubscribeToken)));
  }
  return { ok: true };
});
