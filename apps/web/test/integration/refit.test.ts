// The refit's log loader (Phase J) on answers given through the real learner
// flow: each log holds exactly what the engine saw, so scoring today's
// constants on it reproduces the predictions made live.

import { and, asc, eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { eloUpdate, guessFor, PLACEMENT, startAbility } from '@alp/engine';
import { db, schema } from '../../src/server/db';
import { enroll, nextStep, startSession, submitAnswer } from '../../src/server/learner/service';
import { priorFor } from '../../src/server/learner/repo';
import { refitLogs } from '../../src/server/refit/logs';
import { answer, choiceItemsOnly, courseId, itemRow, newUser, untilItem } from './helpers';

choiceItemsOnly();

async function learner(level: number) {
  const user = await newUser();
  await db.insert(schema.learnerProfiles).values({ userId: user.id, selfRatedLevel: level });
  await enroll(user.id, courseId());
  let step = await startSession(user.id, courseId());
  const reply = async (itemId: string, i: number) => {
    const it = await itemRow(itemId);
    return submitAnswer(user.id, step.sessionId, answer(itemId, i % 3 === 1 ? it.options.find((o) => o.id !== it.answer)!.id : it.answer));
  };
  for (let i = 0; step.kind === 'placement' && i <= PLACEMENT.maxQuestions; i++) {
    await reply(step.item!.id, i);
    step = await nextStep(user.id, step.sessionId);
  }
  for (let i = 0; i < 6; i++) {
    const s = await untilItem(user.id, step);
    await reply(s.item.id, i);
    step = await nextStep(user.id, s.sessionId);
  }
  return user.id;
}

const practised = (userId: string) =>
  db
    .select()
    .from(schema.attempts)
    .where(and(eq(schema.attempts.userId, userId), eq(schema.attempts.placement, false)))
    .orderBy(asc(schema.attempts.conceptId), asc(schema.attempts.createdAt));

it.each([
  ['a newcomer, from the self-rating', 1],
  ['a placed learner, from the placement', 3],
])('reads %s, exactly as the engine saw it', async (_name, level) => {
  const userId = await learner(level);
  const logs = await refitLogs();
  const mine = logs.practice.filter((p) => p.learner === userId);
  const rows = await practised(userId);
  expect(mine.flatMap((p) => p.answers)).toHaveLength(rows.length);
  expect(logs.placements.filter((p) => p.learner === userId).map((p) => p.level)).toEqual(level === 1 ? [] : [3]);

  const predicted: number[] = [];
  for (const run of mine) {
    if (level === 1) expect(run.start).toEqual({ prior: priorFor(1) });
    else expect(run.start).toHaveProperty('ability');
    let ability = 'prior' in run.start ? startAbility(run.start.prior) : run.start.ability;
    let tracking = { trend: 0, velocity: 0 };
    run.answers.forEach((a, i) => {
      // The course's step moves by a hair between answers; today's value is close enough to compare to 2 decimals.
      const u = eloUpdate(ability, a.difficulty, a.correct, run.earlier + i, 0, guessFor(a.optionCount), tracking, rows[0]!.learningStep!);
      predicted.push(u.expected);
      ability = u.ability;
      tracking = { trend: u.trend, velocity: u.velocity };
    });
  }
  expect(predicted).toHaveLength(rows.length);
  predicted.forEach((p, i) => expect(p).toBeCloseTo(rows[i]!.expected!, 2));
});

it('leaves out teachers, and runs with an answer recorded before inputs were kept', async () => {
  const teacher = await learner(1);
  await db.update(schema.users).set({ role: 'teacher' }).where(eq(schema.users.id, teacher));
  const older = await learner(1);
  await db.update(schema.attempts).set({ itemDifficulty: null }).where(eq(schema.attempts.userId, older));
  const { practice, placements } = await refitLogs();
  expect([...practice, ...placements].filter((l) => l.learner === teacher || l.learner === older)).toEqual([]);
});
