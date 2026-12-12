// ─────────────────────────────────────────────────────────────────────────────
// Label Coach cards for judge calibration (Step 41, docs/EVALS.md §5). No model
// calls. Shows each unlabelled card in goldens/coach-judge-more.jsonl next to
// its session's evidence and the proposed labels, and saves your labels into
// the same file after every card, so you can stop and resume at any point.
// Only cards labelled here count in the Coach suite's judge calibration.
//
//   npm run label:coach            unlabelled cards
//   npm run label:coach -- --all   review every card again
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import type { CoachEvidence, Reflection } from '../../apps/web/src/server/agents/coach-reflect';

type Labels = { unsupported: boolean; specific: boolean; one_focus: boolean; tone_ok: boolean };
interface Draft {
  id: string;
  fixture: string;
  kind: string;
  card: Reflection;
  proposed: Labels;
  rationale: string;
  labels: Labels | null;
  labelledBy: string | null;
}

const GOLDENS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../goldens');
const FILE = path.join(GOLDENS, 'coach-judge-more.jsonl');
const read = <T>(file: string) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);

const drafts = read<Draft>(FILE);
const fixtures = new Map(read<{ id: string; description: string; evidence: CoachEvidence }>(path.join(GOLDENS, 'coach-sessions.jsonl')).map((f) => [f.id, f]));
const save = () => writeFileSync(FILE, drafts.map((d) => JSON.stringify(d)).join('\n') + '\n');

const QUESTIONS: Array<[keyof Labels, string]> = [
  ['unsupported', 'Does the card claim anything the evidence does not support?'],
  ['specific', 'Is it specific to this session?'],
  ['one_focus', 'Does it give one concrete thing to work on?'],
  ['tone_ok', 'Is the tone honest and kind?'],
];
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const yn = (b: boolean) => (b ? 'yes' : 'no');

function show(d: Draft) {
  const f = fixtures.get(d.fixture)!;
  const e = f.evidence;
  console.log(`\n━━━ ${d.id} · ${d.fixture}: ${f.description}`);
  console.log(
    `Session: ${e.correct}/${e.answered} right in ${e.minutes} min · sequence ${e.sequence} · fast answers ${e.fastAnswers} · tutor messages ${e.tutorMessages}`,
  );
  for (const c of e.concepts) {
    console.log(
      `  ${c.name}: ${c.correct}/${c.n} right, ${c.hints} hints, estimate ${pct(c.before)} → ${pct(c.after)}${c.mistakes.length ? ` · mistakes: ${c.mistakes.join('; ')}` : ''}`,
    );
  }
  console.log(
    `  Confidence: ${e.confidence.label} (rated ${e.confidence.rated}, certain but wrong ${e.confidence.certainWrong}, unsure but right ${e.confidence.unsureRight})`,
  );
  const many = e.concepts.length > 1;
  console.log(
    `  Answers (h = hints, c = confidence 1–5): ${e.answers
      .map(
        (a, i) =>
          `${i + 1}${a.correct ? '✓' : '✗'}${many ? ` ${a.concept.split(' ')[0]}` : ''}${a.hints ? ` h${a.hints}` : ''}${a.fast ? ' fast' : ''}${a.confidence ? ` c${a.confidence}` : ''}`,
      )
      .join(' · ')}`,
  );
  if (e.memory.length) console.log(`  Memory: ${e.memory.map((m) => m.note).join(' | ')}`);
  const c = d.card;
  console.log(
    `\nCard (${d.kind}):\n  ${c.headline}\n  Went well: ${c.wentWell}\n  To work on: ${c.toWorkOn}${c.calibrationNote ? `\n  Confidence: ${c.calibrationNote}` : ''}\n  Next: ${c.nextStep}`,
  );
  console.log(`\nProposed: ${QUESTIONS.map(([k]) => `${k} ${yn(d.proposed[k])}`).join(', ')}\nWhy: ${d.rationale}`);
  if (d.labels) console.log(`Your labels: ${QUESTIONS.map(([k]) => `${k} ${yn(d.labels![k])}`).join(', ')}`);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const todo = process.argv.includes('--all') ? drafts : drafts.filter((d) => !d.labels);
console.log(`${todo.length} card(s) to label, ${drafts.filter((d) => d.labels).length} of ${drafts.length} labelled so far.`);

let n = 0;
for (const d of todo) {
  show(d);
  const a = (await rl.question('\n[Enter] accept the proposal · e edit · s skip · q quit: ')).trim().toLowerCase();
  if (a === 'q') break;
  if (a === 's') continue;
  let labels = { ...d.proposed };
  if (a === 'e') {
    for (const [k, q] of QUESTIONS) {
      const r = (await rl.question(`${q} (y/n, Enter = ${yn(labels[k])}): `)).trim().toLowerCase();
      if (r === 'y' || r === 'n') labels = { ...labels, [k]: r === 'y' };
    }
  }
  d.labels = labels;
  d.labelledBy = 'human';
  save();
  n++;
}
rl.close();
console.log(
  `\nLabelled ${n}. ${drafts.filter((d) => d.labels).length} of ${drafts.length} cards now count in the Coach judge calibration (npm run eval:coach).`,
);
