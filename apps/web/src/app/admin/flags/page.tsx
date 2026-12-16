import { requireRolePage } from '@/server/access';
import { adminLog, flagsView } from '@/server/admin/console';
import { FlagSelect } from '@/components/AdminActions';
import { compact, when } from '@/lib/format';

// Feature flags (Step 56). They only narrow what the server's environment allows.
export default async function AdminFlagsPage() {
  await requireRolePage('admin');
  const [v, log] = await Promise.all([flagsView(), adminLog()]);
  const rows = [
    {
      key: 'agents',
      label: 'AI assistants',
      help: 'Off: no agent runs; learners practise from the existing question bank, and course building and the tutor are hidden.',
      env: v.env.providers.length ? `Configured: ${v.env.providers.join(', ')}` : 'No provider key set, so they are off whatever this says.',
    },
    {
      key: 'provider',
      label: 'AI provider',
      help: 'Auto uses the first configured (Groq, then Anthropic). Choosing one uses only that one.',
      env: `Configured: ${v.env.providers.join(', ') || 'none'}`,
    },
    {
      key: 'web_search',
      label: 'Web search',
      help: 'Off: course building uses uploads and the model’s own knowledge only.',
      env: v.env.webSearch ? 'Configured' : 'Not configured on this server',
    },
    {
      key: 'reminders',
      label: 'Reminder emails',
      help: 'Off: the daily reminder run sends nothing.',
      env: v.env.mail === 'resend' ? 'Email provider configured' : 'No email provider: reminders are only logged',
    },
  ] as const;
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold">Feature flags</h1>
      <ul className="card divide-y text-sm" data-testid="flags">
        {rows.map((r) => {
          const changed = v.changed[r.key];
          return (
            <li key={r.key} className="flex items-start justify-between gap-4 p-4">
              <span>
                <span className="font-medium">{r.label}</span>
                <span className="muted block">{r.help}</span>
                <span className="muted block text-xs">
                  {r.env}
                  {changed ? ` · changed ${when(changed.at)}${changed.by ? ` by ${changed.by}` : ''}` : ''}
                </span>
              </span>
              <FlagSelect flag={r.key} label={r.label} value={v.flags[r.key]} options={v.options[r.key]} />
            </li>
          );
        })}
      </ul>
      <p className="muted text-sm">
        Budgets come from the server’s settings: {compact(v.env.userBudget)} tokens per person per day;{' '}
        {v.env.globalBudget === null ? 'no server-wide daily budget' : `${compact(v.env.globalBudget)} tokens per day for the whole server`}. Keys are never
        shown here.
      </p>
      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Recent admin actions</h2>
        {log.length === 0 ? (
          <p className="muted text-sm">None yet.</p>
        ) : (
          <ul className="space-y-1 text-sm" data-testid="admin-log">
            {log.map((a, i) => (
              <li key={i}>
                {when(a.at)} · {a.by ?? 'a removed admin'} ·{' '}
                {a.action === 'set_flag'
                  ? `set ${a.target} from ${String(a.detail.from)} to ${String(a.detail.to)}`
                  : a.action === 'requeue_job'
                    ? `re-queued a ${String(a.detail.kind)} job`
                    : a.action === 'accept_eval'
                      ? `accepted the new level of ${String(a.detail.suite)}`
                      : `opened a ${String(a.detail.agent)} run`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
