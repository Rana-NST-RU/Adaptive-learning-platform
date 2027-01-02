import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { ANALYTICS_RANGES, analyticsView } from '@/server/admin/analytics';
import { MIN_GROUP, RETURN_WINDOWS, type Rate } from '@/server/analytics/funnel';

// Analytics (Phase J product analytics): the pilot's funnel, return rates by
// sign-up week, where learners stop, and reminders. Totals only, derived from
// records the app already keeps.

const pct = (r: Rate) => (r.share === null ? (r.of === 0 ? '—' : 'too few') : `${Math.round(r.share * 100)}%`);
const frac = (r: Rate) => `${r.did} of ${r.of}`;

function Bar({ r }: { r: Rate }) {
  if (r.share === null) return null;
  return (
    <div className="h-2 w-full rounded" style={{ background: 'var(--accent-soft)' }} aria-hidden>
      <div className="h-2 rounded" style={{ width: `${Math.round(r.share * 100)}%`, background: 'var(--accent)' }} />
    </div>
  );
}

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireRolePage('admin');
  const q = await searchParams;
  const range = ANALYTICS_RANGES.find((d) => String(d) === q.days) ?? 90;
  const a = await analyticsView(range);

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Analytics</h1>
        <nav aria-label="Sign-up period" className="flex gap-1">
          {ANALYTICS_RANGES.map((d) => (
            <Link key={d} href={`/admin/analytics?days=${d}`} className="btn btn-ghost text-sm" aria-current={d === range ? 'page' : undefined}>
              {d === range ? <strong>Last {d} days</strong> : `Last ${d} days`}
            </Link>
          ))}
        </nav>
      </header>
      <p className="muted text-sm">
        Learners who signed up in the last {range} days ({a.learners}), in their own time zones. Worked out from accounts, answers and reminders already stored:
        nothing extra is tracked. Shares of fewer than {MIN_GROUP} learners aren’t shown. A return counts only once its days have passed.
      </p>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">From sign-up to coming back</h2>
        <table className="w-full text-left text-sm" data-testid="funnel">
          <thead>
            <tr>
              <th className="py-1">Step</th>
              <th>Learners</th>
              <th>Share</th>
              <th className="w-1/4">
                <span className="sr-only">Bar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {a.funnel.map((s) => (
              <tr key={s.key}>
                <td className="py-1">{s.label}</td>
                <td>{s.key === 'signedUp' ? s.rate.did : frac(s.rate)}</td>
                <td>{s.key === 'signedUp' ? '' : pct(s.rate)}</td>
                <td>{s.key !== 'signedUp' && <Bar r={s.rate} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted mt-2 text-sm">
          Each of the first steps is a share of the step before it. The returns are shares of learners who answered a first question.
        </p>
      </section>

      <section className="card p-5">
        <h2 className="mb-2 font-semibold">Coming back, by sign-up week</h2>
        {a.weeks.length === 0 ? (
          <p className="muted text-sm">No sign-ups in this period.</p>
        ) : (
          <table className="w-full text-left text-sm" data-testid="weeks">
            <thead>
              <tr>
                <th className="py-1">Week of</th>
                <th>Signed up</th>
                <th>Answered</th>
                {RETURN_WINDOWS.map((w) => (
                  <th key={w.key}>{w.key === 'day1' ? 'Next day' : w.key === 'day7' ? 'Around day 7' : 'Around day 30'}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.weeks.map((w) => (
                <tr key={w.week}>
                  <td className="py-1">{w.week}</td>
                  <td>{w.signedUp}</td>
                  <td>{w.answered}</td>
                  {RETURN_WINDOWS.map((r) => (
                    <td key={r.key} title={frac(w.returns[r.key])}>
                      {pct(w.returns[r.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-5" data-testid="drop-offs">
        <h2 className="mb-2 font-semibold">Where learners stop</h2>
        <ul className="space-y-1 text-sm">
          <li>
            Practice sessions opened without answering anything: {a.dropOffs.empty} of {a.dropOffs.sessions}
            {a.dropOffs.sessions >= MIN_GROUP ? ` (${Math.round((a.dropOffs.empty / a.dropOffs.sessions) * 100)}%)` : ''}.
          </li>
          <li>
            Placements left unfinished for over a day: {a.dropOffs.unfinished} of {a.dropOffs.placements}
            {a.dropOffs.placements >= MIN_GROUP ? ` (${Math.round((a.dropOffs.unfinished / a.dropOffs.placements) * 100)}%)` : ''}.
          </li>
          <li>Between steps: the biggest fall in the table above.</li>
        </ul>
      </section>

      <section className="card p-5" data-testid="reminders">
        <h2 className="mb-2 font-semibold">Review reminders</h2>
        <p className="text-sm">
          Reminders followed by an answer within 24 hours: {frac(a.reminders.followedUp)} ({pct(a.reminders.followedUp)}).
        </p>
        <table className="mt-2 w-full text-left text-sm">
          <thead>
            <tr>
              <th className="py-1">Reminders</th>
              {RETURN_WINDOWS.map((w) => (
                <th key={w.key}>{w.label.replace('Came back ', '')}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['On', a.reminders.on],
                ['Off', a.reminders.off],
              ] as const
            ).map(([label, r]) => (
              <tr key={label}>
                <td className="py-1">{label}</td>
                {RETURN_WINDOWS.map((w) => (
                  <td key={w.key} title={frac(r[w.key])}>
                    {pct(r[w.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted mt-2 text-sm">
          Learners choose whether to get reminders, and keener learners may turn them on, so the gap is a hint, not proof. A fair test needs an A/B split (Phase
          K).
        </p>
      </section>
    </main>
  );
}
