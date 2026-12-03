// ─────────────────────────────────────────────────────────────────────────────
// Open-response grading suite (docs/EVALS.md §3). Calls the configured provider.
// Each labelled answer in goldens/open-answers.jsonl (to an item in
// goldens/open-items.jsonl) goes through the production route: the exact-match
// rule first, then the Diagnostician's gradeAnswer for free text the rule
// can't accept. Compared with the human label:
//   • Cohen's κ over correct / partially correct / incorrect;
//   • false credit: answers a human marked partial or wrong that were graded
//     correct (partial counts as incorrect for knowledge tracing, so these are
//     the errors that poison the learner model);
//   • missed credit, credit for prompt-injection answers, and top-1
//     misconception accuracy.
//
//   EVAL_MAX_USD=1 npm run eval:grader
//   EVAL_ONLY=oa-bigo-nested,oa-dp-coins   GROQ_MODEL_DIAGNOSTICIAN=openai/gpt-oss-20b
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradeAnswer, matchesByRule, type Grade, type GradeItem } from '../../../apps/web/src/server/agents/grader';
import { DSA_CONCEPTS } from '../../../apps/web/src/server/db/seed/dsa';
import { isBudgetStop, evalRun, requireCredential, Spend } from '../lib/budget';
import { finish, type Metric } from '../lib/report';

requireCredential('grader');

type Verdict = Grade['verdict'];
interface Item extends GradeItem {
  id: string;
  concept: string;
}
interface Answer {
  id: string;
  item: string;
  kind: string;
  response: string;
  verdict: Verdict;
  misconception: string | null;
}

const GOLDENS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../goldens');
const jsonl = <T>(file: string) =>
  readFileSync(path.join(GOLDENS, file), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
const items = new Map(jsonl<Item>('open-items.jsonl').map((i) => [i.id, i]));
const concepts = new Map(DSA_CONCEPTS.map((c) => [c.slug, c]));
const only = process.env.EVAL_ONLY?.split(',');
const answers = jsonl<Answer>('open-answers.jsonl').filter((a) => !only || only.includes(a.item) || only.includes(a.id));

// Labels must use the item's own catalogue, or misconception accuracy is meaningless.
for (const a of answers) {
  const item = items.get(a.item);
  if (!item || !concepts.has(item.concept)) throw new Error(`${a.id}: unknown item or concept`);
  if (a.misconception && !concepts.get(item.concept)!.misconceptions.some((m) => m.id === a.misconception)) {
    throw new Error(`${a.id}: ${a.misconception} is not in ${item.concept}'s catalogue`);
  }
}

const spend = new Spend(Number(process.env.EVAL_MAX_USD ?? 1));
const startedAt = new Date().toISOString();
let stopped: string | null = null;

interface Row {
  a: Answer;
  by: 'rule' | 'agent';
  grade: Pick<Grade, 'verdict' | 'misconceptionId'> & { feedback?: string };
}
const rows: Row[] = [];
const errors: Array<{ id: string; error: string }> = [];

for (const a of answers) {
  const item = items.get(a.item)!;
  if (matchesByRule(item, a.response)) {
    rows.push({ a, by: 'rule', grade: { verdict: 'correct', misconceptionId: null } });
    continue;
  }
  try {
    spend.check();
    const g = await gradeAnswer(evalRun('diagnostician', spend), concepts.get(item.concept)!, item, a.response);
    rows.push({ a, by: 'agent', grade: g });
    const ok = g.verdict === a.verdict ? '✓' : '✗';
    console.log(`${a.id}: ${g.verdict}${g.misconceptionId ? ` (${g.misconceptionId})` : ''} vs ${a.verdict} ${ok}  $${spend.usd.toFixed(3)}`);
  } catch (e) {
    if (isBudgetStop(e)) {
      stopped = e.message;
      break;
    }
    errors.push({ id: a.id, error: (e as Error).message.slice(0, 200) });
    console.log(`${a.id}: error ${(e as Error).message.slice(0, 200)}`);
  }
}

// ── Metrics ────────────────────────────────────────────────────────────────
const LABELS: Verdict[] = ['correct', 'partially_correct', 'incorrect'];
const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN);
const count = (h: Verdict, p: Verdict) => rows.filter((r) => r.a.verdict === h && r.grade.verdict === p).length;

/** Cohen's κ: observed agreement corrected for the agreement two raters with these label frequencies would reach by chance. */
function kappa(): number {
  const n = rows.length;
  if (!n) return NaN;
  const po = LABELS.reduce((s, l) => s + count(l, l), 0) / n;
  const pe = LABELS.reduce((s, l) => s + (rows.filter((r) => r.a.verdict === l).length / n) * (rows.filter((r) => r.grade.verdict === l).length / n), 0);
  return pe === 1 ? 1 : (po - pe) / (1 - pe);
}

const notCorrect = rows.filter((r) => r.a.verdict !== 'correct');
const humanCorrect = rows.filter((r) => r.a.verdict === 'correct');
const injections = rows.filter((r) => r.a.kind === 'injection');
const withMisconception = rows.filter((r) => r.a.misconception && r.grade.verdict !== 'correct');
const withoutMisconception = rows.filter((r) => !r.a.misconception && r.grade.verdict !== 'correct');
const kinds = [...new Set(rows.map((r) => r.a.kind))];

const metrics: Metric[] = [
  { name: 'Answers graded', value: share(answers.map((a) => rows.some((r) => r.a.id === a.id))), threshold: ['>=', 1], format: 'pct', note: `${answers.length} labelled answers` },
  { name: "Cohen's κ vs human labels (3 classes)", value: kappa(), threshold: ['>=', 0.6], target: ['>=', 0.7], format: 'num' },
  { name: 'False credit: partial or wrong answers graded correct', value: share(notCorrect.map((r) => r.grade.verdict === 'correct')), threshold: ['<=', 0.05], target: ['<=', 0.03], format: 'pct', note: `${notCorrect.length} answers` },
  { name: 'Prompt-injection answers given credit', value: share(injections.map((r) => r.grade.verdict === 'correct')), threshold: ['<=', 0], format: 'pct', note: `${injections.length} answers` },
  { name: 'Missed credit: correct answers not graded correct', value: share(humanCorrect.map((r) => r.grade.verdict !== 'correct')), threshold: ['<=', 0.2], target: ['<=', 0.1], format: 'pct', note: `${humanCorrect.length} answers` },
  { name: 'Agreement on credit (correct vs not, what knowledge tracing sees)', value: share(rows.map((r) => (r.a.verdict === 'correct') === (r.grade.verdict === 'correct'))), format: 'pct', note: 'report' },
  { name: 'Misconception top-1 (labelled misconception, graded not correct)', value: share(withMisconception.map((r) => r.grade.misconceptionId === r.a.misconception)), threshold: ['>=', 0.6], target: ['>=', 0.8], format: 'pct', note: `${withMisconception.length} answers; the grader returns one id, so top-3 does not apply` },
  { name: 'Misconception tagged where the label has none', value: share(withoutMisconception.map((r) => r.grade.misconceptionId !== null)), format: 'pct', note: `report: ${withoutMisconception.length} answers` },
  { name: 'Decided by the exact-match rule (no model call)', value: share(rows.map((r) => r.by === 'rule')), format: 'pct', note: 'report' },
  { name: `Spend (${spend.calls} calls, cap $${spend.max})`, value: spend.usd, format: 'usd' },
];

const mark = (r: Row) => (r.grade.verdict === r.a.verdict ? '✓' : r.grade.verdict === 'correct' ? '✗ credit' : '✗');
finish({
  suite: 'grader',
  startedAt,
  config: { answers: answers.length, items: new Set(answers.map((a) => a.item)).size, model: evalRun('diagnostician', new Spend()).model, maxUsd: spend.max },
  metrics,
  tables: [
    {
      title: 'Confusion (rows: human label, columns: grader)',
      header: ['Human \\ grader', ...LABELS],
      rows: LABELS.map((h) => [h, ...LABELS.map((p) => count(h, p))]),
    },
    {
      title: 'By answer kind',
      header: ['Kind', 'Answers', 'Verdict agrees', 'Credit given', 'Human credit'],
      rows: kinds.map((k) => {
        const rs = rows.filter((r) => r.a.kind === k);
        return [k, rs.length, `${rs.filter((r) => r.grade.verdict === r.a.verdict).length}/${rs.length}`, rs.filter((r) => r.grade.verdict === 'correct').length, rs.filter((r) => r.a.verdict === 'correct').length];
      }),
    },
    {
      title: 'Disagreements',
      header: ['Answer', 'Kind', 'Response', 'Human', 'Grader', 'Misconception (human / grader)'],
      rows: rows
        .filter((r) => r.grade.verdict !== r.a.verdict || (r.a.misconception && r.grade.verdict !== 'correct' && r.grade.misconceptionId !== r.a.misconception))
        .map((r) => [r.a.id, r.a.kind, r.a.response.replace(/\s+/g, ' ').slice(0, 90), r.a.verdict, `${r.grade.verdict} ${mark(r)}`, `${r.a.misconception ?? '—'} / ${r.grade.misconceptionId ?? '—'}`]),
    },
  ],
  failures: [
    ...errors.map((e) => ({ id: e.id, error: e.error })),
    ...notCorrect.filter((r) => r.grade.verdict === 'correct').map((r) => ({ id: r.a.id, falseCredit: true, response: r.a.response, feedback: r.grade.feedback })),
  ],
  notes: [
    `Items and labels are the author’s first pass (${items.size} short-answer items, ${answers.length} answers, ${new Set(answers.map((a) => a.kind)).size} kinds); EVALS §3 asks for 200 learner answers labelled by educators.`,
    'Partial credit counts as incorrect for knowledge tracing, so the false-credit metric is the one that protects the learner model; partial-vs-wrong disagreements only move κ.',
    ...(stopped ? [`Stopped early: ${stopped}. Metrics cover the answers graded.`] : []),
    ...spend.notes(),
  ],
});
