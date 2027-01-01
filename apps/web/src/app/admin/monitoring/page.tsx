import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { ERROR_VIEWS, monitoringView } from '@/server/admin/monitoring';
import { ResolveErrorButton } from '@/components/AdminActions';
import { compact, usd, when } from '@/lib/format';

// Monitoring (Phase J observability): errors, learner-step times, spend against
// the budgets and the hourly monitor's alerts. Agent health is on Agent runs.

const STEP_NAMES: Record<string, string> = {
  next: 'Choose the next question',
  'answer:rule': 'Take an answer (graded by rule)',
  'answer:agent': 'Take an answer (graded by the AI grader)',
  'answer:run': 'Take an answer (code run)',
};
const ms = (n: number | null) => (n === null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`);
const share = (used: number, cap: number | null) => (cap ? ` (${Math.round((used / cap) * 100)}%)` : '');

export default async function AdminMonitoringPage({ searchParams }: { searchParams: Promise<{ errors?: string }> }) {
  await requireRolePage('admin');
  const q = await searchParams;
  const view = ERROR_VIEWS.find((v) => v === q.errors) ?? 'open';
  const m = await monitoringView(view);
  const overDay = m.spend.globalBudget !== null && m.spend.tokensToday >= m.spend.globalBudget;

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold">Monitoring</h1>

      <section className="card p-5" data-testid="spend">
        <h2 className="mb-2 font-semibold">Spend</h2>
        <ul className="space-y-1 text-sm">
          <li style={{ color: overDay ? 'var(--bad)' : undefined }}>
            Today: {compact(m.spend.tokensToday)} tokens
            {m.spend.globalBudget === null
              ? ' (no server-wide daily budget set)'
              : ` of ${compact(m.spend.globalBudget)}${share(m.spend.tokensToday, m.spend.globalBudget)}`}
          </li>
          <li>
            This month (UTC): {usd(m.spend.monthUsd)} estimated, on course for {usd(m.spend.projectedUsd)}
            {m.spend.monthlyBudget === null
              ? ' (no monthly limit set)'
              : ` against a limit of ${usd(m.spend.monthlyBudget)}${share(m.spend.monthUsd, m.spend.monthlyBudget)}`}
          </li>
          {m.spend.unpricedTokens > 0 && <li className="muted">{compact(m.spend.unpricedTokens)} tokens from models without a price are not counted.</li>}
        </ul>
        <p className="muted mt-2 text-sm">
          By day and agent: <Link href="/admin/usage">Usage</Link>. Failures and times per agent: <Link href="/admin/runs">Agent runs</Link>.
        </p>
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Learner steps, last 24 hours</h2>
        {m.steps.length === 0 ? (
          <p className="muted text-sm">No steps.</p>
        ) : (
          <table className="w-full text-left text-sm" data-testid="step-times">
            <thead>
              <tr>
                <th className="py-1">Step</th>
                <th>Count</th>
                <th>Median</th>
                <th>95% within</th>
                <th>Slowest</th>
              </tr>
            </thead>
            <tbody>
              {m.steps.map((s) => (
                <tr key={s.op}>
                  <td className="py-1">{STEP_NAMES[s.op] ?? s.op}</td>
                  <td>{s.n}</td>
                  <td>{ms(s.p50Ms)}</td>
                  <td>{ms(s.p95Ms)}</td>
                  <td>{ms(s.maxMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {m.byDay.length > 0 && (
          <details className="mt-3 text-sm">
            <summary>95% within, by day (14 days)</summary>
            <table className="mt-2 w-full text-left">
              <tbody>
                {m.byDay.map((d) => (
                  <tr key={`${d.day}-${d.op}`}>
                    <td className="py-0.5">{d.day}</td>
                    <td>{STEP_NAMES[d.op] ?? d.op}</td>
                    <td>{ms(d.p95Ms)}</td>
                    <td className="muted">{d.n} steps</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <section className="card p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Errors</h2>
          <nav className="flex gap-1 text-sm" aria-label="Which errors">
            {ERROR_VIEWS.map((v) => (
              <Link key={v} href={`/admin/monitoring?errors=${v}`} className="btn btn-ghost text-sm" aria-current={v === view ? 'page' : undefined}>
                {v === 'open' ? 'Open' : 'Resolved'}
              </Link>
            ))}
          </nav>
        </div>
        {m.errors.length === 0 ? (
          <p className="muted text-sm">{view === 'open' ? 'No open errors.' : 'No resolved errors.'}</p>
        ) : (
          <ul className="space-y-3" data-testid="errors">
            {m.errors.map((e) => (
              <li key={e.fingerprint} style={{ borderTop: '1px solid var(--line)' }} className="pt-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <strong>{e.name}</strong>: {e.message}
                    <div className="muted">
                      {e.source === 'client' ? 'Browser' : 'Server'}
                      {e.route ? ` · ${e.route}` : ''} · {e.count}× · first {when(e.firstSeen)} · last {when(e.lastSeen)}
                      {e.release ? ` · release ${e.release}` : ''}
                      {e.digest ? ` · code ${e.digest}` : ''}
                      {e.reopenedAt && !e.resolvedAt ? ' · came back after being resolved' : ''}
                    </div>
                  </div>
                  <ResolveErrorButton fingerprint={e.fingerprint} resolved={e.resolvedAt !== null} />
                </div>
                {e.stack && (
                  <details>
                    <summary className="muted">Stack</summary>
                    <pre className="mt-1 overflow-x-auto text-xs">{e.stack}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Alerts</h2>
        <p className="muted mb-2 text-sm">
          The hourly monitor (<code>/api/cron/monitor</code>) raises these.{' '}
          {m.webhook ? 'They are also sent to the alert webhook.' : 'No alert webhook is set (ALP_ALERT_WEBHOOK), so they only show here.'}
        </p>
        {m.alerts.length === 0 ? (
          <p className="muted text-sm">No alerts.</p>
        ) : (
          <ul className="space-y-1 text-sm" data-testid="alerts">
            {m.alerts.map((a) => (
              <li key={a.id} style={{ color: a.severity === 'critical' ? 'var(--bad)' : undefined }}>
                {when(a.createdAt)}: {a.message}
                {m.webhook && !a.sent ? ' (not delivered)' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
