// Store eval reports in the history (docs/ARCHITECTURE.md §4.24).
// Usage: npm run eval:record
// Reads evals/reports (the latest of each suite, and every run kept in history/).
// With EVAL_HISTORY_URL and EVAL_HISTORY_TOKEN set (CI) it posts them to that
// server; otherwise it writes to DATABASE_URL. Safe to repeat: a run is stored once.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });
config({ path: '.env', quiet: true });

const { reportSchema } = await import('../src/server/evals/drift');
type Report = import('../src/server/evals/drift').EvalReport;
type Result = Awaited<ReturnType<typeof import('../src/server/evals/history').recordEvalReports>>;

const dir = path.resolve(import.meta.dirname, '../../../evals/reports');
const list = async (d: string) => (await readdir(d).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f));
const reports = new Map<string, Report>();
let unreadable = 0;
for (const f of [...(await list(dir)), ...(await list(path.join(dir, 'history')))]) {
  try {
    const r = reportSchema.parse(JSON.parse(await readFile(f, 'utf8')));
    reports.set(`${r.suite} ${r.startedAt}`, r);
  } catch (e) {
    unreadable++;
    console.error(`Skipped ${path.relative(dir, f)}: ${(e as Error).message.slice(0, 200)}`);
  }
}

const all = [...reports.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
const url = process.env.EVAL_HISTORY_URL?.replace(/\/+$/, '');
const send = async (batch: Report[]): Promise<Result> => {
  if (!url) return (await import('../src/server/evals/history')).recordEvalReports(batch);
  const res = await fetch(`${url}/api/evals/reports`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.EVAL_HISTORY_TOKEN ?? ''}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reports: batch }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as Result;
};

const gh = !!process.env.GITHUB_ACTIONS;
let stored = 0;
let emailed = 0;
for (let i = 0; i < all.length; i += 20) {
  const out = await send(all.slice(i, i + 20));
  emailed += out.emailed;
  for (const r of out.runs) {
    if (r.status === 'stored') stored++;
    for (const a of r.alerts)
      console.log(
        `${gh && a.kind !== 'watch' ? '::warning title=Eval alert::' : ''}${r.suite}: ${{ gate: 'missed gate', drift: 'drift', watch: 'off this time, drift if the next run is too' }[a.kind]}: ${a.message}`,
      );
    if (r.context) console.log(`${r.suite}: ${r.context}`);
  }
}
console.log(`${stored} new of ${all.length} reports stored ${url ? 'on the server' : 'in the database'}; ${emailed} alert emails.`);
process.exit(unreadable ? 1 : 0);
