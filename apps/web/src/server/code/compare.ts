// ─────────────────────────────────────────────────────────────────────────────
// Coding exercises (Step 47): scoring a run. Pure.
//
// The sandbox only ever sees the test inputs. It reports what the learner's
// function returned for each one, and the expected values are compared here,
// outside the sandbox, so code that tampers with the harness can't award itself
// credit: to score, it has to produce the right outputs.
//
// Credit is the share of tests passed. For knowledge tracing an answer is
// correct only when every test passes (partial credit counts as incorrect, the
// same conservative rule as the Grader's).
// ─────────────────────────────────────────────────────────────────────────────

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface CodeTest {
  /** Positional arguments for the function. */
  args: Json[];
  expected: Json;
  /** Shown to the learner when it fails (the first tests are examples); hidden tests only report pass/fail. */
  visible?: boolean;
}

/** What the sandbox reports for one test, in order. Missing entries (timeout, crash) fail. */
export type TestOutcome = { ok: true; value: Json } | { ok: false; error: string };

export interface TestResult {
  passed: boolean;
  /** Details only for visible tests. */
  args?: Json[];
  expected?: Json;
  got?: Json;
  error?: string;
}

export interface CodeScore {
  passed: number;
  total: number;
  credit: number;
  correct: boolean;
  results: TestResult[];
}

const REL_TOL = 1e-9;
const ABS_TOL = 1e-9;

/** Deep equality on JSON values; non-integer numbers match within a small tolerance (so 0.1 + 0.2 equals 0.3). */
export function sameValue(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
    if (a === b || (Number.isInteger(a) && Number.isInteger(b))) return a === b; // integers (counts, indices) must match exactly
    return Math.abs(a - b) <= Math.max(ABS_TOL, REL_TOL * Math.max(Math.abs(a), Math.abs(b)));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]!));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameValue(a[k]!, b[k]!));
  }
  return a === b;
}

export function scoreRun(tests: CodeTest[], outcomes: TestOutcome[]): CodeScore {
  const results = tests.map((t, i): TestResult => {
    const o = outcomes[i];
    const passed = !!o && o.ok && sameValue(o.value, t.expected);
    if (!t.visible) return { passed };
    return {
      passed,
      args: t.args,
      expected: t.expected,
      ...(o?.ok ? { got: o.value } : {}),
      ...(o && !o.ok ? { error: o.error } : {}),
      ...(!o ? { error: 'Did not finish (time limit or crash).' } : {}),
    };
  });
  const passed = results.filter((r) => r.passed).length;
  const total = tests.length;
  return { passed, total, credit: total ? passed / total : 0, correct: total > 0 && passed === total, results };
}
