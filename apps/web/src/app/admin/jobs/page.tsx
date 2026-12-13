import { requireRolePage } from '@/server/access';
import { jobQueue } from '@/server/admin/console';
import { RequeueButton } from '@/components/AdminActions';
import { when } from '@/lib/format';

// The job queue (Step 56): counts, failed jobs with re-queueing.
export default async function AdminJobsPage() {
  await requireRolePage('admin');
  const q = await jobQueue();
  const kinds = [...new Set(q.counts.map((c) => c.kind))];
  const count = (kind: string, status: string) => q.counts.find((c) => c.kind === kind && c.status === status)?.n ?? 0;
  const STATUSES = ['queued', 'running', 'done', 'failed'] as const;
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold">Job queue</h1>
      <table className="card w-full text-left text-sm" data-testid="job-counts">
        <thead>
          <tr>
            <th className="p-3">Kind</th>
            {STATUSES.map((s) => (
              <th key={s} className="p-3 capitalize">
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k} style={{ borderTop: '1px solid var(--line)' }}>
              <td className="p-3">{k}</td>
              {STATUSES.map((s) => (
                <td key={s} className="p-3" style={{ color: s === 'failed' && count(k, s) ? 'var(--bad)' : undefined }}>
                  {count(k, s)}
                </td>
              ))}
            </tr>
          ))}
          {kinds.length === 0 && (
            <tr>
              <td className="muted p-3" colSpan={5}>
                No jobs yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {q.staleRunning > 0 && (
        <p className="text-sm">
          {q.staleRunning} running job{q.staleRunning === 1 ? '' : 's'} passed their lease; the queue picks them up again on its next run.
        </p>
      )}
      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Failed jobs</h2>
        {q.failed.length === 0 ? (
          <p className="muted text-sm">None.</p>
        ) : (
          <ul className="space-y-3 text-sm" data-testid="failed-jobs">
            {q.failed.map((j) => (
              <li key={j.id} className="flex items-start justify-between gap-3">
                <span>
                  <span className="font-medium">{j.kind}</span> · {j.attempts} attempt{j.attempts === 1 ? '' : 's'} · {when(j.at)}
                  {j.error && <span className="muted block text-xs">{j.error.slice(0, 300)}</span>}
                </span>
                <RequeueButton jobId={j.id} kind={j.kind} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
