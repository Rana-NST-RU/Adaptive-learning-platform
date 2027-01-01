import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { RUN_STATUSES, runHealth, runLog } from '@/server/admin/console';
import { compact, usd, when } from '@/lib/format';

// The agent-run log (Step 56): metadata only. Opening a run shows its full
// input and output and is recorded.
export default async function AdminRunsPage({ searchParams }: { searchParams: Promise<{ agent?: string; status?: string; before?: string }> }) {
  await requireRolePage('admin');
  const q = await searchParams;
  const before = q.before ? new Date(q.before) : undefined;
  const [runs, health] = await Promise.all([
    runLog({ agent: q.agent || undefined, status: q.status || undefined, before: before && !isNaN(+before) ? before : undefined }),
    runHealth(),
  ]);
  const older = runs.length === 50 ? runs[runs.length - 1]!.at.toISOString() : null;
  const params = (extra: Record<string, string>) =>
    new URLSearchParams({ ...(q.agent ? { agent: q.agent } : {}), ...(q.status ? { status: q.status } : {}), ...extra }).toString();

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold">Agent runs</h1>
      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Last 24 hours</h2>
        {health.length === 0 ? (
          <p className="muted text-sm">No runs.</p>
        ) : (
          <table className="w-full text-left text-sm" data-testid="run-health">
            <thead>
              <tr>
                <th className="py-1">Agent</th>
                <th>Runs</th>
                <th>Failed</th>
                <th>Skipped (budget or switched off)</th>
                <th>Median time</th>
                <th>95% within</th>
              </tr>
            </thead>
            <tbody>
              {health.map((h) => (
                <tr key={h.agent}>
                  <td className="py-1">{h.agent}</td>
                  <td>{h.runs}</td>
                  <td style={{ color: h.failed ? 'var(--bad)' : undefined }}>{h.failed}</td>
                  <td>{h.skipped}</td>
                  <td>{h.p50Ms === null ? '—' : `${(h.p50Ms / 1000).toFixed(1)} s`}</td>
                  <td>{h.p95Ms === null ? '—' : `${(h.p95Ms / 1000).toFixed(1)} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <form className="flex flex-wrap gap-2" action="/admin/runs">
        <input name="agent" defaultValue={q.agent ?? ''} placeholder="Agent (e.g. tutor)" aria-label="Agent" className="input" />
        <select name="status" defaultValue={q.status ?? ''} aria-label="Status" className="input">
          <option value="">Any status</option>
          {RUN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button className="btn btn-ghost">Filter</button>
      </form>

      <table className="card w-full text-left text-sm" data-testid="run-log">
        <thead>
          <tr>
            <th className="p-3">When</th>
            <th className="p-3">Agent</th>
            <th className="p-3">Status</th>
            <th className="p-3">For</th>
            <th className="p-3">Tokens</th>
            <th className="p-3">Tools</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
              <td className="p-3">{when(r.at)}</td>
              <td className="p-3">
                {r.agent}
                <span className="muted block text-xs">
                  {r.trigger} · {r.model ?? 'no model'}
                </span>
              </td>
              <td className="p-3" style={{ color: r.status === 'failed' ? 'var(--bad)' : undefined }}>
                {r.status}
                {r.latencyMs !== null && <span className="muted block text-xs">{(r.latencyMs / 1000).toFixed(1)} s</span>}
                {r.error && <span className="block text-xs">{r.error}</span>}
              </td>
              <td className="p-3">{r.user ?? <span className="muted">system</span>}</td>
              <td className="p-3">
                {compact(r.inputTokens + r.outputTokens)}
                <span className="muted block text-xs">{usd(r.usd)}</span>
              </td>
              <td className="p-3 text-xs">
                {r.tools.map((t, i) => (
                  <span key={i} className="block">{`${t.name}${t.ok ? '' : ' ✗'}`}</span>
                ))}
              </td>
              <td className="p-3">
                <Link href={`/admin/runs/${r.id}`} prefetch={false} className="text-sm underline">
                  Open
                </Link>
              </td>
            </tr>
          ))}
          {runs.length === 0 && (
            <tr>
              <td className="muted p-3" colSpan={7}>
                No runs match.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {older && (
        <Link href={`/admin/runs?${params({ before: older })}`} className="btn btn-ghost">
          Older runs
        </Link>
      )}
      <p className="muted text-sm">Opening a run shows what the agent was sent and replied. Each opening is recorded.</p>
    </main>
  );
}
