// Step 16: one hint ladder per question, shared by the hint button (getHint)
// and the Tutor (revealNextHint), with help counted on the server.

import { describe, expect, it } from 'vitest';
import { countTutorTurn, getHint, helpUsed, revealNextHint, submitAnswer } from '../../src/server/learner/service';
import { db, schema } from '../../src/server/db';
import { eq, ne } from 'drizzle-orm';
import { answer, choiceItemsOnly, itemRow, newLearner, nextItem, sessionRow, wrongOption } from './helpers';


// These tests read option ids and option misconceptions (seed short answers are covered in answer-flow and agents tests).
choiceItemsOnly();

describe('shared hint ladder', () => {
  it('continues where the other caller left off, then reports the ladder used up', async () => {
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    const n = item.hints.length;
    expect(n).toBeGreaterThanOrEqual(2);

    const first = await getHint(userId, sessionId, item.id);
    expect(first).toEqual({ hints: item.hints.slice(0, 1), remaining: n - 1 });
    // The Tutor gets hint 2, not hint 1 again.
    expect(await revealNextHint(sessionId, item.id, n)).toBe(2);
    for (let k = 3; k <= n; k++) expect(await revealNextHint(sessionId, item.id, n)).toBe(k);
    expect(await revealNextHint(sessionId, item.id, n)).toBeNull();
    // The button gets every hint and remaining 0, not an error.
    expect(await getHint(userId, sessionId, item.id)).toEqual({ hints: item.hints, remaining: 0 });
  });

  it('never skips or repeats a level under concurrent reveals', async () => {
    const { sessionId, step } = await newLearner();
    const n = step.item.hintCount;
    const got = await Promise.all(Array.from({ length: 8 }, () => revealNextHint(sessionId, step.item.id, n)));
    expect(got.filter((x) => x !== null).sort()).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    expect((await sessionRow(sessionId)).currentHints).toBe(n);
  });

  it('rejects hints for a question that is not the current one, or another learner\'s session', async () => {
    const a = await newLearner();
    const b = await newLearner();
    // Fresh learners start on the same question, so pick one that isn't A's current one.
    const other = (await db.query.items.findFirst({ where: ne(schema.items.id, a.step.item.id) }))!;
    await expect(getHint(a.userId, a.sessionId, other.id)).rejects.toThrow(/no longer active/);
    await expect(getHint(b.userId, a.sessionId, a.step.item.id)).rejects.toThrow(/Session not found/);
    expect(await revealNextHint(a.sessionId, other.id, 5)).toBeNull();
    expect((await sessionRow(a.sessionId)).currentHints).toBe(0);
  });
});

describe('help counted on the server', () => {
  it('stores hints + tutor turns as hintsUsed, then resets and closes the counters', async () => {
    const { userId, sessionId, step } = await newLearner();
    const item = await itemRow(step.item.id);
    await getHint(userId, sessionId, item.id);
    await revealNextHint(sessionId, item.id, item.hints.length);
    for (let i = 0; i < 3; i++) await countTutorTurn(sessionId, item.id);
    expect(helpUsed(await sessionRow(sessionId))).toBe(5);

    await submitAnswer(userId, sessionId, answer(item.id, item.answer));
    const [attempt] = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(attempt!.hintsUsed).toBe(5);

    const s = await sessionRow(sessionId);
    expect([s.currentItemId, s.currentHints, s.currentTutorTurns]).toEqual([null, 0, 0]);
    // After answering, the ladder and the tutor-turn counter are closed for that item.
    expect(await revealNextHint(sessionId, item.id, item.hints.length)).toBeNull();
    await countTutorTurn(sessionId, item.id);
    expect((await sessionRow(sessionId)).currentTutorTurns).toBe(0);
  });

  it('caps help at 10 and starts each new question at 0', async () => {
    const { userId, sessionId, step } = await newLearner();
    for (let i = 0; i < 14; i++) await countTutorTurn(sessionId, step.item.id);
    await submitAnswer(userId, sessionId, answer(step.item.id, await wrongOption(step.item.id)));

    const next = await nextItem(userId, sessionId);
    expect(next.item.id).not.toBe(step.item.id);
    expect(helpUsed(await sessionRow(sessionId))).toBe(0);
    await submitAnswer(userId, sessionId, answer(next.item.id, await wrongOption(next.item.id)));

    const rows = await db.select().from(schema.attempts).where(eq(schema.attempts.sessionId, sessionId));
    expect(rows.find((r) => r.itemId === step.item.id)!.hintsUsed).toBe(10);
    expect(rows.find((r) => r.itemId === next.item.id)!.hintsUsed).toBe(0);
  });
});
