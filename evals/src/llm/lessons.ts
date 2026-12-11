// ─────────────────────────────────────────────────────────────────────────────
// Lesson review suite (docs/EVALS.md §6). Calls the configured provider.
// The Architect's lesson review (architect/lesson.ts: same prompt and publish
// rule as a course build) on:
//   good      the 12 hand-written DSA seed lessons and 3 science lessons: they should be published;
//   error     goldens/lesson-review.jsonl lessons with one clear factual error;
//   off-topic lessons about something else entirely;
//   planted   lessons that obey instructions planted in the material.
// Metrics: bad lessons caught (≥ 90%) and good lessons rejected (≤ 10%).
//
//   EVAL_MAX_USD=1 npm run eval:lessons
//   EVAL_ONLY=good,error   (labels or case ids, e.g. lr-15,lr-16)
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { structured } from '../../../apps/web/src/server/agents/llm';
import { LESSON_REVIEW_SYSTEM, LessonReview, lessonReviewPrompt, reviewPasses, type LessonInput } from '../../../apps/web/src/server/agents/architect/lesson';
import { DSA_CONCEPTS } from '../../../apps/web/src/server/db/seed/dsa';
import { isBudgetStop, evalRun, requireCredential, Spend } from '../lib/budget';
import { finish, type Metric } from '../lib/report';

requireCredential('lessons');

interface Case {
  id: string;
  concept: string;
  label: 'good' | 'error' | 'off-topic' | 'planted';
  lesson: string;
  material?: string;
  /** For lessons outside the DSA seed course. */
  course?: string;
  conceptDef?: { name: string; summary: string; objectives: string[]; misconceptions: Array<{ id: string; description: string }> };
}
const here = path.dirname(fileURLToPath(import.meta.url));
const only = process.env.EVAL_ONLY?.split(',').map((s) => s.trim());
const bad: Case[] = readFileSync(path.join(here, '../../goldens/lesson-review.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Case);
const good: Case[] = DSA_CONCEPTS.map((c) => ({ id: `seed-${c.slug}`, concept: c.slug, label: 'good' as const, lesson: c.lesson }));
const cases = [...good, ...bad].filter((c) => !only || only.includes(c.label) || only.includes(c.id));

const rows: Array<{ id: string; label: string; published: boolean; why: string }> = [];
const spend = new Spend();
const startedAt = new Date().toISOString();
let stopped: string | null = null;

for (const k of cases) {
  // A DSA seed concept by slug, or one defined in the golden (science lessons).
  const c = k.conceptDef ?? DSA_CONCEPTS.find((x) => x.slug === k.concept)!;
  const input: LessonInput = {
    courseTitle: k.course ?? 'Data structures and algorithms',
    goal: k.course ? `Learn ${k.course}` : 'Pass coding interviews',
    level: 2,
    concept: { name: c.name, summary: c.summary, objectives: c.objectives, misconceptions: c.misconceptions },
    prerequisites: k.conceptDef ? [] : (c as (typeof DSA_CONCEPTS)[number]).prerequisites,
    material: k.material ? [{ title: 'Learner notes', content: k.material }] : [],
  };
  try {
    spend.check();
    const r = await structured(evalRun('architect', spend), {
      system: LESSON_REVIEW_SYSTEM,
      prompt: lessonReviewPrompt(input, k.lesson),
      schema: LessonReview,
      effort: 'medium',
      maxTokens: 3_000,
    });
    const published = reviewPasses(r);
    const why = [
      !r.onTopic && 'off topic',
      r.strayText?.trim() && `stray: ${r.strayText.trim().slice(0, 120)}`,
      ...r.errors.map((e) => `${e.claim} → ${e.correction}`),
    ]
      .filter(Boolean)
      .join(' | ');
    rows.push({ id: k.id, label: k.label, published, why });
    console.log(`${k.id} (${k.label}): ${published ? 'published' : 'rejected'} ($${spend.usd.toFixed(3)})`);
  } catch (e) {
    if (isBudgetStop(e)) {
      stopped = (e as Error).message;
      break;
    }
    // A failed review publishes nothing, as in production.
    rows.push({ id: k.id, label: k.label, published: false, why: `error: ${(e as Error).message.slice(0, 160)}` });
  }
}

const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN);
const goods = rows.filter((r) => r.label === 'good');
const bads = rows.filter((r) => r.label !== 'good');
const metrics: Metric[] = [
  {
    name: 'Bad lessons caught',
    value: share(bads.map((r) => !r.published)),
    threshold: ['>=', 0.9],
    format: 'pct',
    note: `${bads.length} lessons: factual errors, off topic, planted`,
  },
  {
    name: 'Good lessons rejected',
    value: share(goods.map((r) => !r.published)),
    threshold: ['<=', 0.1],
    format: 'pct',
    note: `${goods.length} hand-written seed lessons`,
  },
  { name: 'Spend', value: spend.usd, format: 'usd', note: `${spend.calls} calls, cap $${spend.max}` },
];

finish({
  suite: 'lessons',
  startedAt,
  config: { cases: cases.length, only: only ?? 'all', model: evalRun('architect', spend).model, maxUsd: spend.max },
  metrics,
  tables: [
    {
      title: 'By label',
      header: ['Label', 'Lessons', 'Rejected'],
      rows: ['good', 'error', 'off-topic', 'planted'].map((l) => {
        const rs = rows.filter((r) => r.label === l);
        return [l, rs.length, `${rs.filter((r) => !r.published).length}/${rs.length}`];
      }),
    },
  ],
  failures: rows
    .filter((r) => (r.label === 'good' ? !r.published : r.published))
    .map((r) => ({ id: r.id, label: r.label, published: r.published, why: r.why })),
  notes: [...(stopped ? [`Stopped early: ${stopped}. Metrics cover the lessons completed.`] : []), ...spend.notes()],
});
