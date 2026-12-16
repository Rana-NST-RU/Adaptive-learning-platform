import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { reviewPrecision } from '@/server/admin/console';
import { latestEvalRuns } from '@/server/evals/history';
import { when } from '@/lib/format';

// Eval results (Step 56): the latest stored run of each suite, with the alerts still open (Phase J).
export default async function AdminEvalsPage() {
  await requireRolePage('admin');
  const [runs, review] = await Promise.all([latestEvalRuns(), reviewPrecision()]);
  const alerting = runs.filter((r) => r.open.length);
  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-bold">Evals</h1>
      {alerting.length > 0 && (
        <section className="card p-5" data-testid="eval-alerts" style={{ borderColor: 'var(--bad)' }}>
          <h2 className="mb-1 font-semibold">⚠ Needs a look</h2>
          <ul className="space-y-1 text-sm">
            {alerting.flatMap((r) =>
              r.open.map((a) => (
                <li key={`${r.id}-${a.metric}`}>
                  <Link href={`/admin/evals/${r.suite}`} className="font-medium underline">
                    {r.suite}
                  </Link>{' '}
                  · {a.kind === 'gate' ? 'missed gate' : 'drift'} · {a.message}
                </li>
              )),
            )}
          </ul>
        </section>
      )}
      <section className="card p-5" data-testid="review-precision">
        <h2 className="mb-1 font-semibold">Review-queue precision (last {review.days} days)</h2>
        {review.precision === null ? (
          <p className="muted text-sm">No reviewed questions yet.</p>
        ) : (
          <p className="text-sm">
            {Math.round(review.precision * 100)}% of reviewed questions were changed: {review.edited} edited and {review.retired} retired of {review.decided};{' '}
            {review.approved} approved as they were.
          </p>
        )}
        <p className="muted text-sm">First decision on each Author or seed question. Low means the queue sends reviewers questions that were fine.</p>
      </section>
      {runs.length === 0 ? (
        <p className="muted text-sm">No eval runs stored yet. CI stores them once EVAL_HISTORY_URL is set; locally, run npm run eval:record.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="card w-full text-left text-sm" data-testid="eval-reports">
            <thead>
              <tr>
                <th className="p-3">Suite</th>
                <th className="p-3">Latest run</th>
                <th className="p-3">Model</th>
                <th className="p-3">Gates</th>
                <th className="p-3">Alerts</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} style={{ borderTop: '1px solid var(--line)' }}>
                  <td className="p-3 font-medium">
                    <Link href={`/admin/evals/${r.suite}`} className="underline">
                      {r.suite}
                    </Link>
                  </td>
                  <td className="p-3">
                    {when(r.startedAt)}
                    {r.partial && <span className="muted"> (partial)</span>}
                  </td>
                  <td className="p-3">{r.models.join(', ') || 'no model'}</td>
                  <td className="p-3">{r.gates ? `${r.passed} of ${r.gates} pass` : 'no gates'}</td>
                  <td className="p-3">{r.open.length ? `⚠ ${r.open.length}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
