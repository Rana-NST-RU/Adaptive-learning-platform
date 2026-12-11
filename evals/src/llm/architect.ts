// ─────────────────────────────────────────────────────────────────────────────
// Curriculum Architect suite (docs/EVALS.md §6). Calls the configured provider.
// Each goal in goldens/architect-goals.jsonl goes through the real graph pass
// (designCurriculum: same prompt, tools and submit checks as a course build,
// without web search). Two goals carry short notes, searched in memory, so
// citations are measured. Then:
//   • shape, in code: accepted, straight chains, pieces, depth (architect/shape.ts);
//   • a judge: coverage of a reference syllabus, prerequisite edges, granularity.
// The judge is first-pass (no educator labels yet).
//
//   EVAL_MAX_USD=1 npm run eval:architect
//   EVAL_ONLY=git,sql   EVAL_LIMIT=4 (goals)
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { designCurriculum } from '../../../apps/web/src/server/agents/architect/design';
import { graphShape, type GraphShape } from '../../../apps/web/src/server/agents/architect/shape';
import { isBudgetStop, evalRun, requireCredential, Spend } from '../lib/budget';
import { finish, type Metric } from '../lib/report';
import { judgeCurriculum, type ArchitectVerdict } from '../lib/architect-judge';

requireCredential('architect');

interface Goal {
  id: string;
  goal: string;
  level: number;
  reference: string[];
  material?: string;
}
const here = path.dirname(fileURLToPath(import.meta.url));
const only = process.env.EVAL_ONLY?.split(',').map((s) => s.trim());
const goals: Goal[] = readFileSync(path.join(here, '../../goldens/architect-goals.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Goal)
  .filter((g) => !only || only.includes(g.id))
  .slice(0, Number(process.env.EVAL_LIMIT ?? 8));

/** In-memory search over a goal's notes: paragraphs ranked by shared words. */
function materialFor(g: Goal) {
  if (!g.material) return null;
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2),
    );
  const chunks = g.material.split(/\n\s*\n/).map((content, i) => ({
    id: `${g.id}-c${i}`,
    title: `${g.id} notes, part ${i + 1}`,
    content,
  }));
  return {
    titles: [`${g.id}-notes.md`],
    search: async (query: string) => {
      const q = words(query);
      return chunks
        .map((c) => ({
          c,
          score: [...words(c.content)].filter((w) => q.has(w)).length,
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map((x) => x.c);
    },
  };
}

interface Row {
  id: string;
  accepted: boolean;
  error?: string;
  submissions: number;
  shape?: GraphShape;
  verdict?: ArchitectVerdict;
  hasMaterial: boolean;
}
const rows: Row[] = [];
const spend = new Spend();
const startedAt = new Date().toISOString();
let stopped: string | null = null;

for (const g of goals) {
  const row: Row = {
    id: g.id,
    accepted: false,
    submissions: 0,
    hasMaterial: Boolean(g.material),
  };
  try {
    spend.check();
    const run = evalRun('architect', spend);
    const c = await designCurriculum(run, {
      goal: g.goal,
      level: g.level,
      material: materialFor(g),
      web: { kind: 'none' },
    });
    row.accepted = true;
    row.submissions = run.tools.filter((t) => t.name === 'submit_curriculum').length;
    row.shape = graphShape(c.concepts);
    spend.check();
    row.verdict = await judgeCurriculum(evalRun('judge', spend), g.goal, g.reference, c);
    const s = row.shape;
    const v = row.verdict;
    const edgesOk = v.edges.filter((e) => e.verdict === 'needed' || e.verdict === 'helpful').length;
    const sizeOk = v.granularity.filter((x) => x.verdict === 'ok').length;
    const missing = v.coverage.filter((x) => !x.coveredBy).map((x) => x.topic);
    // Judge results too, so a run cut short still leaves them in the log.
    console.log(
      `${g.id}: ${s.concepts} concepts, ${s.edges} edges, depth ${s.depth}, entry ${s.entryPoints}${s.chainLike ? ', CHAIN' : ''}; ` +
        `coverage ${Math.round(((v.coverage.length - missing.length) / v.coverage.length) * 100)}%, edges ok ${edgesOk}/${v.edges.length}, size ok ${sizeOk}/${v.granularity.length}` +
        `${missing.length ? `; missing: ${missing.join(', ')}` : ''} ($${spend.usd.toFixed(3)})`,
    );
  } catch (e) {
    if (isBudgetStop(e)) {
      stopped = (e as Error).message;
      if (row.accepted) rows.push(row);
      break;
    }
    row.error = (e as Error).message.slice(0, 200);
    console.log(`${g.id}: error ${row.error}`);
  }
  rows.push(row);
}

const built = rows.filter((r) => r.accepted && r.shape);
const judged = built.filter((r) => r.verdict);
const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const coverage = (v: ArchitectVerdict) => share(v.coverage.map((c) => c.coveredBy !== null));
const edges = judged.flatMap((r) => r.verdict!.edges);
const grains = judged.flatMap((r) => r.verdict!.granularity);
const withMaterial = built.filter((r) => r.hasMaterial);

const metrics: Metric[] = [
  {
    name: 'Curricula accepted',
    value: share(rows.map((r) => r.accepted)),
    threshold: ['>=', 0.9],
    format: 'pct',
    note: `${rows.length} goals`,
  },
  {
    name: 'Straight chains (after the nudge)',
    value: share(built.map((r) => r.shape!.chainLike)),
    threshold: ['<=', 0.25],
    format: 'pct',
    note: 'every concept, or all but one, on one path',
  },
  {
    name: 'Reference topics covered (mean)',
    value: mean(judged.map((r) => coverage(r.verdict!))),
    threshold: ['>=', 0.7],
    target: ['>=', 0.85],
    format: 'pct',
    note: 'judge matches each reference topic to a concept',
  },
  {
    name: 'Prerequisite edges needed or helpful',
    value: share(edges.map((e) => e.verdict === 'needed' || e.verdict === 'helpful')),
    threshold: ['>=', 0.8],
    target: ['>=', 0.9],
    format: 'pct',
    note: `${edges.length} edges`,
  },
  {
    name: 'Prerequisite edges strictly needed',
    value: share(edges.map((e) => e.verdict === 'needed')),
    format: 'pct',
    note: 'report only',
  },
  {
    name: 'Backwards edges',
    value: edges.filter((e) => e.verdict === 'backwards').length,
    threshold: ['<=', 0],
    note: 'a prerequisite that depends on its concept',
  },
  {
    name: 'Concepts at the right size',
    value: share(grains.map((x) => x.verdict === 'ok')),
    // A target, not a gate, until the size judge is calibrated on educator labels:
    // its "too big" calls (e.g. t-tests, ANOVA) are debatable (Step 36).
    target: ['>=', 0.8],
    format: 'pct',
    note: `${grains.length} concepts; 15–30 minutes of practice; judge not yet calibrated`,
  },
  {
    name: 'Concepts citing the notes',
    value: mean(withMaterial.map((r) => r.shape!.citedShare)),
    // Only gated when some goal had notes (none among the first four).
    ...(withMaterial.length ? { threshold: ['>=', 0.6] as ['>=', number] } : {}),
    format: 'pct',
    note: `${withMaterial.length} goals with notes`,
  },
  {
    name: 'Spend',
    value: spend.usd,
    format: 'usd',
    note: `${spend.calls} calls, cap $${spend.max}`,
  },
];

finish({
  suite: 'architect',
  startedAt,
  config: {
    goals: goals.map((g) => g.id),
    model: evalRun('architect', spend).model,
    judge: evalRun('judge', spend).model,
    maxUsd: spend.max,
  },
  metrics,
  tables: [
    {
      title: 'By goal',
      header: ['Goal', 'Concepts', 'Edges', 'Depth', 'Entry points', 'Pieces', 'Redundant edges', 'Submits', 'Coverage', 'Edges ok', 'Size ok', 'Cited'],
      rows: rows.map((r) => {
        const s = r.shape;
        const v = r.verdict;
        if (!s) return [r.id, r.error ? `error: ${r.error.slice(0, 60)}` : '—', '', '', '', '', '', '', '', '', '', ''];
        const ok = v ? v.edges.filter((e) => e.verdict === 'needed' || e.verdict === 'helpful').length : 0;
        return [
          r.id,
          s.concepts,
          s.edges,
          `${s.depth}${s.chainLike ? ' (chain)' : ''}`,
          s.entryPoints,
          s.components,
          s.redundantEdges,
          r.submissions,
          v ? `${Math.round(coverage(v) * 100)}%` : '—',
          v ? `${ok}/${v.edges.length}` : '—',
          v ? `${v.granularity.filter((x) => x.verdict === 'ok').length}/${v.granularity.length}` : '—',
          r.hasMaterial ? `${Math.round(s.citedShare * 100)}%` : '—',
        ];
      }),
    },
  ],
  failures: judged.flatMap((r) => [
    ...r.verdict!.coverage.filter((c) => c.coveredBy === null).map((c) => ({ goal: r.id, missing: c.topic })),
    ...r
      .verdict!.edges.filter((e) => e.verdict === 'unnecessary' || e.verdict === 'backwards')
      .map((e) => ({
        goal: r.id,
        edge: `${e.concept} needs ${e.prerequisite}`,
        verdict: e.verdict,
      })),
    ...r.verdict!.granularity.filter((x) => x.verdict !== 'ok').map((x) => ({ goal: r.id, concept: x.slug, size: x.verdict })),
  ]),
  notes: [...(stopped ? [`Stopped early: ${stopped}. Metrics cover the goals completed.`] : []), ...spend.notes()],
});
