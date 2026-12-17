import { describe, expect, it } from 'vitest';
import { CODE_EXERCISES } from '../db/seed/dsa-code-exercises';
import { examplesOf, exerciseProblems, gradeCode, verifyExercise, type ExerciseSpec } from './exercise';
import { sandboxAvailable } from './sandbox';

const spec: ExerciseSpec = {
  entry: 'double',
  tests: [
    { args: [1], expected: 2, visible: true },
    { args: [0], expected: 0 },
    { args: [-3], expected: -6 },
    { args: [2.5], expected: 5 },
  ],
};
const starter = 'def double(x):\n    pass\n';
const reference = 'def double(x):\n    return x * 2\n';

describe('exerciseProblems', () => {
  it('accepts a well-formed exercise', () => {
    expect(exerciseProblems(spec, starter, reference)).toEqual([]);
  });

  it('lists what is wrong', () => {
    const bad: ExerciseSpec = { entry: '2x', tests: [{ args: [1], expected: 2 }] };
    expect(exerciseProblems(bad, 'pass', 'pass')).toEqual([
      '"2x" is not a valid Python function name',
      'needs 4–15 tests, has 1',
      'needs at least one visible example test',
      'needs at least 2 hidden tests',
      'every test expects the same value, so a constant would pass',
      'the starter code must define 2x()',
      'the reference solution must define 2x()',
    ]);
  });
});

describe('examplesOf', () => {
  it('shows only the visible tests', () => {
    expect(examplesOf(spec)).toEqual([{ args: [1], expected: 2 }]);
    expect(examplesOf(null)).toEqual([]);
  });
});

describe.skipIf(!sandboxAvailable())('with the sandbox', () => {
  it('passes a correct exercise, and catches a wrong reference and a starter that already passes', async () => {
    expect(await verifyExercise(spec, starter, reference)).toEqual({ ok: true, problems: [] });
    expect((await verifyExercise(spec, starter, 'def double(x):\n    return abs(x) * 2\n')).problems).toEqual(['the reference solution fails test 3']);
    expect((await verifyExercise(spec, reference, reference)).problems).toEqual(['the starter code already passes every test']);
  });

  it('grades a submission with partial credit', async () => {
    const g = await gradeCode(spec, 'def double(x):\n    return abs(x) * 2\n');
    expect(g.score).toMatchObject({ passed: 3, total: 4, correct: false });
    expect(g.status).toBe('ok');
  });

  it('verifies every seed exercise: the reference passes every test, the starter does not', async () => {
    const all = Object.entries(CODE_EXERCISES).flatMap(([slug, items]) => items.map((it) => ({ slug, it })));
    expect(all.length).toBeGreaterThanOrEqual(7);
    for (const { slug, it } of all) {
      const v = await verifyExercise({ entry: it.entry, tests: it.tests }, it.starter, it.reference);
      expect(v.problems, `${slug}: ${it.entry}`).toEqual([]);
    }
  }, 60_000); // one sandbox start after another: about 1 s on a laptop, over 5 s on a CI runner

  it('times out the naive recursion the dynamic-programming exercise warns about', async () => {
    const dp = CODE_EXERCISES['dynamic-programming']![0]!;
    const naive = 'def climb_ways(n):\n    return 1 if n < 2 else climb_ways(n - 1) + climb_ways(n - 2)\n';
    const g = await gradeCode({ entry: dp.entry, tests: dp.tests }, naive);
    expect(g.status).toBe('timeout');
    expect(g.score.passed).toBe(5);
  }, 15_000);
});

describe.skipIf(!sandboxAvailable())('hidden tests', () => {
  it('run apart from visible ones, so code cannot show the hidden inputs in visible feedback', async () => {
    const leaky = 'import json\nINPUTS = json.load(open("/run/spec.json"))["inputs"]\ndef double(x):\n    return INPUTS\n';
    const g = await gradeCode(spec, leaky);
    const shown = g.score.results.find((r) => r.args !== undefined)!;
    expect(shown.got).toEqual([[1]]); // only the visible run's own input
    expect(JSON.stringify(g)).not.toMatch(/-3|2\.5/);
  });

  it('never shows a load error raised on the hidden run', async () => {
    const g = await gradeCode(
      spec,
      'import json\nINPUTS = json.load(open("/run/spec.json"))["inputs"]\nif len(INPUTS) > 1:\n    raise ValueError(INPUTS)\ndef double(x):\n    return x * 2\n',
    );
    expect(g.loadError).toBe('Your code raised an error while loading on the hidden tests.');
    expect(JSON.stringify(g)).not.toMatch(/-3|2\.5/);
    expect(g.score.passed).toBe(1);
  });
});
