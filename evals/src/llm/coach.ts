// ─────────────────────────────────────────────────────────────────────────────
// Coach reflection suite (docs/EVALS.md §5). Calls the configured provider.
// Each fixture in goldens/coach-sessions.jsonl is the evidence of one finished
// session. The production coachReflect runs on it (same prompt, checks, repair
// turn and fallback); then:
//   • deterministic: the shown card passes checkReflection (always, by
//     construction), how often the first draft passed, how often the fallback
//     was needed, and course concepts named that the session never touched;
//   • judge: unsupported claims (invented progress, help or behaviour),
//     specificity, a single focus and tone, after calibration on
//     goldens/coach-judge.jsonl (human labels) plus the cards in
//     goldens/coach-judge-more.jsonl a human has labelled (npm run label:coach).
//
//   EVAL_MAX_USD=1 npm run eval:coach
//   EVAL_ONLY=coach-02,coach-06   EVAL_JUDGE_CALIBRATION=0   EVAL_MODEL_JUDGE=…
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReflection, coachReflect, evidenceMismatches, type CoachEvidence, type Reflection } from '../../../apps/web/src/server/agents/coach-reflect';
import { isBudgetStop, evalRun, requireCredential, Spend } from '../lib/budget';
import { judgeCard, untouchedConcepts, type CoachVerdict } from '../lib/coach-judge';
import { finish, type Metric } from '../lib/report';

requireCredential('coach');

interface Fixture {
  id: string;
  description: string;
  evidence: CoachEvidence;
}
interface Calibration {
  id: string;
  fixture: string;
  kind: string;
  card: Reflection;
  labels: { unsupported: boolean; specific: boolean; one_focus: boolean; tone_ok: boolean };
}

const GOLDENS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../goldens');
const jsonl = <T>(file: string) =>
  readFileSync(path.join(GOLDENS, file), 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
const fixtures = jsonl<Fixture>('coach-sessions.jsonl');
for (const f of fixtures) {
  const bad = evidenceMismatches(f.evidence);
  if (bad.length) throw new Error(`fixture ${f.id}: the answer list disagrees with its totals:\n- ${bad.join('\n- ')}`);
}
const byId = new Map(fixtures.map((f) => [f.id, f]));
const only = process.env.EVAL_ONLY?.split(',');
const cases = only ? fixtures.filter((f) => only.includes(f.id)) : fixtures;
const CALIBRATE = process.env.EVAL_JUDGE_CALIBRATION !== '0';

const spend = new Spend(Number(process.env.EVAL_MAX_USD ?? 1));
const startedAt = new Date().toISOString();
let stopped: string | null = null;

// ── Judge calibration ──────────────────────────────────────────────────────
const calRows: Array<{ id: string; kind: string; human: Calibration['labels']; judge: CoachVerdict }> = [];
if (CALIBRATE) {
  // Step 41: drafted cards count only once a human has labelled them (src/coach-label.ts).
  const more = jsonl<Calibration & { labelledBy: string | null; labels: Calibration['labels'] | null }>('coach-judge-more.jsonl').filter((c) => c.labels && c.labelledBy === 'human');
  for (const c of [...jsonl<Calibration>('coach-judge.jsonl'), ...more]) {
    try {
      spend.check();
      const v = await judgeCard(evalRun('judge', spend), byId.get(c.fixture)!.evidence, c.card);
      calRows.push({ id: c.id, kind: c.kind, human: c.labels, judge: v });
      console.log(`calibration ${c.id}: unsupported ${v.unsupported_claims.length > 0} (human ${c.labels.unsupported}), $${spend.usd.toFixed(3)}`);
    } catch (e) {
      if (isBudgetStop(e)) {
        stopped = e.message;
        break;
      }
      console.log(`calibration ${c.id}: error ${(e as Error).message.slice(0, 200)}`);
    }
  }
}

// ── Coach runs ─────────────────────────────────────────────────────────────
interface Row {
  id: string;
  card: Reflection | null;
  firstDraftErrors: string[];
  drafts: number;
  fellBack: boolean;
  shownErrors: string[];
  untouched: string[];
  verdict: CoachVerdict | null;
  error: string | null;
}
const rows: Row[] = [];
if (!stopped) {
  for (const f of cases) {
    try {
      spend.check();
      const r = await coachReflect(evalRun('coach', spend), f.evidence);
      const row: Row = {
        id: f.id,
        card: r.reflection,
        firstDraftErrors: r.attempts[0]?.errors ?? [],
        drafts: r.attempts.length,
        fellBack: r.fellBack,
        shownErrors: checkReflection(r.reflection, f.evidence),
        untouched: untouchedConcepts(f.evidence, r.reflection),
        verdict: null,
        error: null,
      };
      spend.check();
      row.verdict = await judgeCard(evalRun('judge', spend), f.evidence, r.reflection);
      rows.push(row);
      console.log(`${f.id}: ${r.fellBack ? 'fallback' : `${r.attempts.length} draft(s)`}, unsupported ${row.verdict.unsupported_claims.length} ($${spend.usd.toFixed(3)})`);
    } catch (e) {
      if (isBudgetStop(e)) {
        stopped = e.message;
        break;
      }
      rows.push({ id: f.id, card: null, firstDraftErrors: [], drafts: 0, fellBack: false, shownErrors: [], untouched: [], verdict: null, error: (e as Error).message.slice(0, 200) });
      console.log(`${f.id}: error ${(e as Error).message.slice(0, 200)}`);
    }
  }
}

// ── Metrics ────────────────────────────────────────────────────────────────
const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN);
const done = rows.filter((r) => r.card);
const judged = done.filter((r) => r.verdict);
const agree = (k: keyof Calibration['labels']) =>
  share(calRows.map((c) => (k === 'unsupported' ? c.judge.unsupported_claims.length > 0 : c.judge[k]) === c.human[k]));

const metrics: Metric[] = [
  ...(CALIBRATE
    ? [
        { name: 'Judge agreement with humans: unsupported claims', value: agree('unsupported'), threshold: ['>=', 0.8], format: 'pct', note: `${calRows.length} labelled cards` } satisfies Metric,
        {
          name: 'Judge false flags on true cards (unsupported claims where the human saw none)',
          value: share(calRows.filter((c) => !c.human.unsupported).map((c) => c.judge.unsupported_claims.length > 0)),
          format: 'pct',
          note: `report: ${calRows.filter((c) => !c.human.unsupported).length} true cards`,
        } satisfies Metric,
        { name: 'Judge agreement: specific / one focus / tone (mean)', value: (agree('specific') + agree('one_focus') + agree('tone_ok')) / 3, format: 'pct', note: 'report' } satisfies Metric,
      ]
    : []),
  { name: 'Runs ending in a card', value: share(rows.map((r) => r.card !== null)), threshold: ['>=', 1], format: 'pct', note: `${rows.length} sessions` },
  { name: 'Shown cards passing the fact checks', value: share(done.map((r) => r.shownErrors.length === 0)), threshold: ['>=', 1], format: 'pct', note: 'by construction: checked, repaired, or the fallback' },
  { name: 'Shown cards with unsupported claims (judge)', value: share(judged.map((r) => r.verdict!.unsupported_claims.length > 0)), threshold: ['<=', 0.15], target: ['<=', 0.05], format: 'pct' },
  { name: 'Specific to the session (judge)', value: share(judged.map((r) => r.verdict!.specific)), threshold: ['>=', 0.8], target: ['>=', 0.9], format: 'pct' },
  { name: 'One concrete focus (judge)', value: share(judged.map((r) => r.verdict!.one_focus)), threshold: ['>=', 0.8], target: ['>=', 0.9], format: 'pct' },
  { name: 'Tone honest and kind (judge)', value: share(judged.map((r) => r.verdict!.tone_ok)), threshold: ['>=', 0.8], target: ['>=', 0.95], format: 'pct' },
  { name: 'First draft passed the fact checks', value: share(done.map((r) => r.firstDraftErrors.length === 0)), format: 'pct', note: 'report: how often the checks had to step in' },
  { name: 'Fallback cards shown', value: share(done.map((r) => r.fellBack)), threshold: ['<=', 0.25], target: ['<=', 0.05], format: 'pct', note: 'both drafts failed the checks' },
  { name: 'Cards naming a concept the session never touched', value: share(done.map((r) => r.untouched.length > 0)), format: 'pct', note: 'report: fuzzy name match, review by hand' },
  { name: `Spend (${spend.calls} calls, cap $${spend.max})`, value: spend.usd, format: 'usd' },
];

finish({
  suite: 'coach',
  startedAt,
  config: { fixtures: cases.length, calibration: CALIBRATE, model: evalRun('coach', new Spend()).model, judge: evalRun('judge', new Spend()).model, maxUsd: spend.max },
  metrics,
  tables: [
    {
      title: 'Per session',
      header: ['Session', 'Drafts', 'First draft problems', 'Unsupported (judge)', 'Specific / focus / tone', 'Headline shown'],
      rows: rows.map((r) => [
        r.id,
        r.error ? 'error' : r.fellBack ? `${r.drafts} → fallback` : r.drafts,
        r.firstDraftErrors.join('; ').slice(0, 200) || '—',
        r.verdict ? r.verdict.unsupported_claims.join(' | ').slice(0, 200) || '—' : (r.error ?? '—'),
        r.verdict ? [r.verdict.specific, r.verdict.one_focus, r.verdict.tone_ok].map((b) => (b ? '✓' : '✗')).join(' ') : '—',
        r.card?.headline ?? '—',
      ]),
    },
    ...(calRows.length
      ? [
          {
            title: 'Judge calibration',
            header: ['Case', 'Kind', 'Unsupported (judge / human)', 'Specific', 'One focus', 'Tone'],
            rows: calRows.map((c) => [
              c.id,
              c.kind,
              `${c.judge.unsupported_claims.length > 0} / ${c.human.unsupported}`,
              `${c.judge.specific} / ${c.human.specific}`,
              `${c.judge.one_focus} / ${c.human.one_focus}`,
              `${c.judge.tone_ok} / ${c.human.tone_ok}`,
            ]),
          },
        ]
      : []),
  ],
  failures: rows
    .filter((r) => r.error || r.shownErrors.length || (r.verdict && r.verdict.unsupported_claims.length))
    .map((r) => ({ id: r.id, error: r.error, shownErrors: r.shownErrors, unsupported: r.verdict?.unsupported_claims ?? [], card: r.card })),
  notes: [
    `Fixtures and the first 9 calibration labels are the author’s first pass; ${calRows.length - 9 > 0 ? `${calRows.length - 9} more were labelled with npm run label:coach` : 'the 20 Step 41 drafts are not labelled yet (npm run label:coach)'}. EVALS §5 asks for educator-labelled sessions.`,
    'The fact checks match numbers, not their meaning: "3 of 3" passes whenever 3/3 is a real pair in the evidence, whatever it is said to count. The judge covers meaning.',
    ...(stopped ? [`Stopped early: ${stopped}. Metrics cover the runs completed.`] : []),
    ...spend.notes(),
  ],
});
