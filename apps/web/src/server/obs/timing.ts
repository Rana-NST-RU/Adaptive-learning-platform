// Server time of learner steps (Phase J observability): how long choosing the
// next question and taking an answer take, engine and database included. One
// row per step in `timings`; the admin console shows percentiles and the hourly
// monitor alerts when they get slow. Recording is fire-and-forget and never
// delays or fails the step.

import { db, schema } from '../db';

/** The step kinds: answers split by how they were graded, since agent grading and code runs take longer. */
export type StepOp = 'next' | 'answer:rule' | 'answer:agent' | 'answer:run';

export function recordTiming(op: StepOp, ms: number, at = new Date()): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  db.insert(schema.timings)
    .values({ op, ms: Math.round(ms), at })
    .catch((e: Error) => console.error('[timings] could not record:', e.message));
}

/** Run `fn` and record how long it took under the op it names (only when it succeeds). */
export async function timed<T>(fn: () => Promise<T>, opOf: (out: T) => StepOp): Promise<T> {
  const started = performance.now();
  const out = await fn();
  recordTiming(opOf(out), performance.now() - started);
  return out;
}
