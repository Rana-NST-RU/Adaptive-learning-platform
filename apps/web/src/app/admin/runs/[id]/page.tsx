import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { runTrace } from '@/server/admin/console';
import { HttpError } from '@/server/auth';
import { compact, usd, when } from '@/lib/format';

// One agent run in full (Step 56). Opening it is recorded in admin_actions.
export default async function AdminRunPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireRolePage('admin');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const run = await runTrace(admin, id.data).catch((e) => {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  });
  const block = (title: string, value: unknown) => (
    <section className="card p-5">
      <h2 className="mb-2 font-semibold">{title}</h2>
      <pre className="overflow-x-auto text-xs whitespace-pre-wrap">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
    </section>
  );
  return (
    <main className="space-y-4">
      <Link href="/admin/runs" className="text-sm underline">
        All runs
      </Link>
      <h1 className="text-2xl font-bold">
        {run.agent}: {run.status}
      </h1>
      <p className="muted text-sm" data-testid="run-meta">
        {when(run.createdAt)} · {run.trigger} · {run.model ?? 'no model'} · {run.user ?? 'system'} · {compact(run.inputTokens)} in, {compact(run.outputTokens)}{' '}
        out · {usd(run.usd)}
        {run.latencyMs !== null ? ` · ${(run.latencyMs / 1000).toFixed(1)} s` : ''}
      </p>
      <p className="muted text-sm">You opening this run has been recorded.</p>
      {run.error && block('Error', run.error)}
      {run.summary && block('Summary shown to the learner', run.summary)}
      {block('Input', run.input ?? '(none, or removed after the retention period)')}
      {block('Output', run.output ?? '(none)')}
      {run.toolCalls.length > 0 && block('Tool calls', run.toolCalls)}
    </main>
  );
}
