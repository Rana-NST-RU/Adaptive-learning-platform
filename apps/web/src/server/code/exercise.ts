// ─────────────────────────────────────────────────────────────────────────────
// Coding exercises (Step 47): the exercise format, the Verifier's checks and
// grading a learner's submission.
//
// An exercise item (format 'code_exercise', Python) stores:
//   stem      the task
//   code      the starter code the learner edits (defines the function)
//   answer    the reference solution, shown after answering
//   exercise  { entry, tests }: the function name and its tests; visible tests
//             are shown as examples and explained when they fail, hidden ones
//             only count. Never sent to the client except the visible tests.
// ─────────────────────────────────────────────────────────────────────────────

import { scoreRun, type CodeScore, type CodeTest, type Json, type TestOutcome } from './compare';
import { runPython, type RunResult } from './sandbox';

export interface ExerciseSpec {
  entry: string;
  tests: CodeTest[];
}

export const EXERCISE_RULES = {
  minTests: 4,
  maxTests: 15,
  minHidden: 2,
  /** JSON size of one test's arguments plus expected value. */
  maxTestBytes: 4_000,
} as const;

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** Structural checks that need no run. */
export function exerciseProblems(spec: ExerciseSpec, starter: string, reference: string): string[] {
  const problems: string[] = [];
  const { minTests, maxTests, minHidden, maxTestBytes } = EXERCISE_RULES;
  if (!IDENTIFIER.test(spec.entry)) problems.push(`"${spec.entry}" is not a valid Python function name`);
  if (spec.tests.length < minTests || spec.tests.length > maxTests) problems.push(`needs ${minTests}–${maxTests} tests, has ${spec.tests.length}`);
  if (!spec.tests.some((t) => t.visible)) problems.push('needs at least one visible example test');
  if (spec.tests.filter((t) => !t.visible).length < minHidden) problems.push(`needs at least ${minHidden} hidden tests`);
  if (new Set(spec.tests.map((t) => JSON.stringify(t.expected))).size < 2) problems.push('every test expects the same value, so a constant would pass');
  if (spec.tests.some((t) => JSON.stringify([t.args, t.expected]).length > maxTestBytes)) problems.push('a test is too large');
  const defines = new RegExp(`^def\\s+${spec.entry}\\s*\\(`, 'm');
  if (!defines.test(starter)) problems.push(`the starter code must define ${spec.entry}()`);
  if (!defines.test(reference)) problems.push(`the reference solution must define ${spec.entry}()`);
  return problems;
}

export interface Verification {
  ok: boolean;
  problems: string[];
}

/** The Verifier's checks: structure, then the reference passes every test and the starter code doesn't. */
export async function verifyExercise(spec: ExerciseSpec, starter: string, reference: string): Promise<Verification> {
  const problems = exerciseProblems(spec, starter, reference);
  if (problems.length) return { ok: false, problems };
  const inputs = spec.tests.map((t) => t.args);
  const [ref, start] = await Promise.all([runPython({ code: reference, entry: spec.entry, inputs }), runPython({ code: starter, entry: spec.entry, inputs })]);
  if (ref.status === 'unavailable') return { ok: false, problems: ['the Python runtime is not installed (npm run setup:python -w @alp/web)'] };
  const refScore = scoreRun(spec.tests, ref.outcomes);
  if (ref.loadError) problems.push(`the reference solution doesn't load: ${ref.loadError}`);
  else if (!refScore.correct) {
    const failed = refScore.results.map((r, i) => (r.passed ? null : i + 1)).filter((i) => i !== null);
    problems.push(`the reference solution fails test${failed.length > 1 ? 's' : ''} ${failed.join(', ')}${ref.status === 'ok' ? '' : ` (${ref.status})`}`);
  }
  if (scoreRun(spec.tests, start.outcomes).correct) problems.push('the starter code already passes every test');
  return { ok: problems.length === 0, problems };
}

export interface CodeGrade {
  score: CodeScore;
  status: RunResult['status'];
  loadError?: string;
}

/**
 * Runs the visible and the hidden tests in two separate sandboxes. Code can
 * read its own inputs, so in one run it could return the hidden inputs as a
 * visible test's value, which the feedback shows. Split, the hidden inputs
 * never meet anything the learner sees: the hidden run reports pass/fail only,
 * and its load error (which code could also fill with inputs) is never shown.
 */
export async function gradeCode(spec: ExerciseSpec, code: string): Promise<CodeGrade> {
  const shown = spec.tests.map((t, i) => ({ t, i })).filter(({ t }) => t.visible);
  const hidden = spec.tests.map((t, i) => ({ t, i })).filter(({ t }) => !t.visible);
  const run = (group: typeof shown) =>
    group.length
      ? runPython({ code, entry: spec.entry, inputs: group.map(({ t }) => t.args) })
      : Promise.resolve<RunResult>({ status: 'ok', outcomes: [], ms: 0 });
  const [v, h] = await Promise.all([run(shown), run(hidden)]);

  const outcomes: TestOutcome[] = Array.from(spec.tests, () => undefined as unknown as TestOutcome);
  shown.forEach(({ i }, k) => (outcomes[i] = v.outcomes[k]!));
  hidden.forEach(({ i }, k) => (outcomes[i] = h.outcomes[k]!));
  const score = scoreRun(
    spec.tests,
    outcomes.map((o) => o ?? { ok: false, error: 'Did not finish (time limit or crash).' }),
  );

  const status = v.status !== 'ok' ? v.status : h.status;
  const loadError = v.loadError ?? (h.loadError !== undefined ? 'Your code raised an error while loading on the hidden tests.' : undefined);
  return { score, status, ...(loadError && { loadError }) };
}

/** The visible tests, shown to the learner as examples. */
export function examplesOf(spec: ExerciseSpec | null): Array<{ args: Json[]; expected: Json }> {
  return (spec?.tests ?? []).filter((t) => t.visible).map((t) => ({ args: t.args, expected: t.expected }));
}
