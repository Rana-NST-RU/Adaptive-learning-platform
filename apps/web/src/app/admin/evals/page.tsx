import { requireRolePage } from '@/server/access';
import { evalReports, reviewPrecision } from '@/server/admin/console';
import { when } from '@/lib/format';

// Eval results (Step 56): the latest report of each suite. Stored history over time comes in Phase J.
export default async function AdminEvalsPage() {
  await requireRolePage('admin');
  const [reports, review] = await Promise.all([evalReports(), reviewPrecision()]);
  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-bold">Evals</h1>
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
      <p className="muted text-sm">The latest report of each suite on this server (evals/reports). History over time and drift alerts come later (Phase J).</p>
      {reports.length === 0 ? (
        <p className="muted text-sm">No eval reports on this server.</p>
      ) : (
        <table className="card w-full text-left text-sm" data-testid="eval-reports">
          <thead>
            <tr>
              <th className="p-3">Suite</th>
              <th className="p-3">Run</th>
              <th className="p-3">Gates</th>
              <th className="p-3">Failing</th>
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.file} style={{ borderTop: '1px solid var(--line)' }}>
                <td className="p-3 font-medium">{r.file.replace(/\.json$/, '')}</td>
                <td className="p-3">{r.finishedAt ? when(r.finishedAt) : '—'}</td>
                <td className="p-3">{r.gates ? `${r.passed} of ${r.gates} pass` : 'no gates'}</td>
                <td className="p-3" style={{ color: r.failing.length ? 'var(--bad)' : undefined }}>
                  {r.failing.join('; ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
