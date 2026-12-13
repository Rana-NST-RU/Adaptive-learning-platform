import { requireRolePage } from '@/server/access';
import { usage } from '@/server/admin/console';
import { compact, usd } from '@/lib/format';

// Token use and estimated cost against the budgets (Step 56).
export default async function AdminUsagePage() {
  await requireRolePage('admin');
  const u = await usage(14);
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-bold">Usage and budgets</h1>
      <section className="card space-y-1 p-5" data-testid="usage-today">
        <h2 className="font-semibold">Today</h2>
        <p className="text-sm">
          {compact(u.today.tokens)} tokens
          {u.today.globalBudget !== null
            ? ` of the server’s daily budget of ${compact(u.today.globalBudget)} (${pct(u.today.tokens / u.today.globalBudget)})`
            : ' (no server-wide daily budget: set ALP_GLOBAL_DAILY_TOKEN_BUDGET)'}
          .
        </p>
        <p className="muted text-sm">Each person’s daily budget: {compact(u.userBudget)} tokens. Days restart at the server’s midnight.</p>
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Top users today</h2>
        {u.topUsers.length === 0 ? (
          <p className="muted text-sm">No AI use today.</p>
        ) : (
          <table className="w-full text-left text-sm" data-testid="usage-users">
            <thead>
              <tr>
                <th className="py-1">User</th>
                <th>Tokens</th>
                <th>Of their budget</th>
              </tr>
            </thead>
            <tbody>
              {u.topUsers.map((r) => (
                <tr key={r.userId}>
                  <td className="py-1">{r.name}</td>
                  <td>{compact(r.tokens)}</td>
                  <td style={{ color: r.share >= 1 ? 'var(--bad)' : undefined }}>{pct(r.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">By agent, last {u.days} days</h2>
        <table className="w-full text-left text-sm" data-testid="usage-agents">
          <thead>
            <tr>
              <th className="py-1">Agent</th>
              <th>Runs</th>
              <th>Tokens</th>
              <th>Estimated cost</th>
            </tr>
          </thead>
          <tbody>
            {u.agents.map((a) => (
              <tr key={a.agent}>
                <td className="py-1">{a.agent}</td>
                <td>{a.runs}</td>
                <td>{compact(a.tokens)}</td>
                <td>
                  {usd(a.usd)}
                  {a.unpriced > 0 && <span className="muted"> + {compact(a.unpriced)} unpriced</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">By day (UTC) and provider</h2>
        <table className="w-full text-left text-sm" data-testid="usage-daily">
          <thead>
            <tr>
              <th className="py-1">Day</th>
              <th>Provider</th>
              <th>Runs</th>
              <th>Tokens</th>
              <th>Estimated cost</th>
            </tr>
          </thead>
          <tbody>
            {u.daily.map((d) => (
              <tr key={`${d.day}-${d.provider}`}>
                <td className="py-1">{d.day}</td>
                <td>{d.provider === 'none' ? 'skipped (no model)' : d.provider}</td>
                <td>{d.runs}</td>
                <td>{compact(d.tokens)}</td>
                <td>{usd(d.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="muted text-sm">
        Costs are estimates from list prices; cached input is billed at the full input rate, so Claude figures are an upper bound.
      </p>
    </main>
  );
}
