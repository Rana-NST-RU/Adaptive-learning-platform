import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRolePage } from '@/server/access';
import { lastNormal, openAlerts, whatChanged } from '@/server/evals/drift';
import { evalHistory, HISTORY_SHOWN } from '@/server/evals/history';
import { AcceptEvalButton } from '@/components/AdminActions';
import { EvalChart } from '@/components/EvalChart';
import { metricValue, when } from '@/lib/format';

const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// One suite over time (Phase J): a chart per metric, then every run.
export default async function AdminEvalSuitePage({ params }: { params: Promise<{ suite: string }> }) {
  await requireRolePage('admin');
  const { suite } = await params;
  const runs = await evalHistory(suite);
  if (!runs.length) notFound();
  const latest = runs.find((r) => !r.partial) ?? runs[0]!;
  // Only runs that measured the same thing belong on one line.
  const charted = latest.partial ? [latest] : runs.filter((r) => !r.partial && r.setup === latest.setup);
  const series = [...charted].reverse();
  const open = openAlerts(latest);
  const metrics = [...latest.metrics].sort((a, b) => Number(!!b.threshold) - Number(!!a.threshold));
  return (
    <main className="space-y-4">
      <p className="text-sm">
        <Link href="/admin/evals" className="underline">
          All evals
        </Link>
      </p>
      <h1 className="text-2xl font-bold">{suite}</h1>
      <p className="muted text-sm">
        {charted.length} comparable {charted.length === 1 ? 'run' : 'runs'}, latest {when(latest.startedAt)}.
        {runs.length > charted.length && ` ${runs.length - charted.length} partial or differently sized runs are only in the list below.`}
      </p>
      {open.length > 0 && (
        <section className="card space-y-2 p-5" data-testid="eval-alerts" style={{ borderColor: 'var(--bad)' }}>
          <h2 className="font-semibold">⚠ Needs a look</h2>
          <ul className="space-y-1 text-sm">
            {open.map((a) => (
              <li key={a.metric}>
                {a.kind === 'gate' ? 'Missed gate' : 'Drift'} · {a.message}
              </li>
            ))}
          </ul>
          <p className="muted text-sm">{whatChanged(latest, lastNormal(open, charted.slice(1)))}</p>
          {open.some((a) => a.kind === 'drift') && <AcceptEvalButton runId={latest.id} suite={suite} />}
        </section>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {metrics.map((m) => (
          <section key={m.name} className="card p-4">
            <h2 className="mb-2 text-sm font-semibold">{m.name}</h2>
            <EvalChart
              name={m.name}
              format={m.format}
              gate={m.gate === false ? undefined : m.threshold}
              points={series.map((r) => ({
                label: day(r.startedAt),
                value: r.metrics.find((x) => x.name === m.name)?.value ?? null,
                alert: r.alerts.find((a) => a.metric === m.name)?.message ?? null,
              }))}
            />
          </section>
        ))}
      </div>
      <details className="card p-4 text-sm">
        <summary className="cursor-pointer font-semibold">The same numbers as a table</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="text-left">
            <thead>
              <tr>
                <th className="p-2">Metric</th>
                {charted.map((r) => (
                  <th key={r.id} className="p-2 whitespace-nowrap">
                    {when(r.startedAt)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => (
                <tr key={m.name} style={{ borderTop: '1px solid var(--line)' }}>
                  <td className="min-w-60 p-2">
                    {m.name}
                    {m.threshold && m.gate !== false && (
                      <span className="muted">
                        {' '}
                        (gate {m.threshold[0] === '>=' ? 'at least' : 'at most'} {metricValue(m.threshold[1], m.format)})
                      </span>
                    )}
                  </td>
                  {charted.map((r) => (
                    <td key={r.id} className="p-2">
                      {metricValue(r.metrics.find((x) => x.name === m.name)?.value ?? null, m.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <section className="space-y-2">
        <h2 className="font-semibold">Runs{runs.length === HISTORY_SHOWN && ` (latest ${HISTORY_SHOWN})`}</h2>
        <div className="overflow-x-auto">
          <table className="card w-full text-left text-sm" data-testid="eval-runs">
            <thead>
              <tr>
                <th className="p-3">Run</th>
                <th className="p-3">Commit</th>
                <th className="p-3">Engine</th>
                <th className="p-3">Model</th>
                <th className="p-3">Result</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
                  <td className="p-3">
                    {when(r.startedAt)}
                    <span className="muted"> {r.ci ? 'CI' : 'local'}</span>
                  </td>
                  <td className="p-3">
                    {r.commit ? r.commit.slice(0, 7) : 'not recorded'}
                    {r.dirty && <span className="muted"> + uncommitted changes</span>}
                  </td>
                  <td className="p-3">{r.engine ?? 'not recorded'}</td>
                  <td className="p-3">{r.models.join(', ') || 'no model'}</td>
                  <td className="p-3">
                    {r.partial
                      ? `partial: ${r.partial}`
                      : r.alerts.some((a) => a.kind !== 'watch')
                        ? `⚠ ${r.alerts.length} alert${r.alerts.length === 1 ? '' : 's'}${r.acceptedAt ? ', level accepted' : ''}`
                        : r.alerts.length
                          ? `${r.alerts.length} off this time`
                          : r.setup !== latest.setup
                            ? 'different size or cases'
                            : 'OK'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
