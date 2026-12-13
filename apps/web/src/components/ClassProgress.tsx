import Link from 'next/link';
import { Inline } from '@/lib/md';
import type { LearnerRow } from '@/server/cohorts/progress';

// The teacher's view of class progress (Step 52). Server components only.

const PLACEMENT: Record<LearnerRow['placement'], string> = { done: 'placed', skipped: 'skipped', active: 'in progress', none: 'not started' };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'never');

/** A learner's activity line: placement, last practice, minutes this week, streak. */
export function LearnerFacts({ learner: l, total }: { learner: LearnerRow; total: number }) {
  return (
    <section className="card space-y-1 p-5 text-sm">
      <p>
        Mastered {l.mastered} of {total} · placement {PLACEMENT[l.placement]} · last practised {when(l.lastPractised)} · {l.minutesLast7Days} min in the last 7
        days · {l.streak}-day streak
      </p>
      {l.stuck.length > 0 && <p style={{ color: 'var(--bad)' }}>Needs a look: {l.stuck.join('; ')}.</p>}
      {l.repeatedMisconceptions.length > 0 && (
        <p className="muted">
          Repeated mix-ups: <Inline text={l.repeatedMisconceptions.join('; ')} />
        </p>
      )}
    </section>
  );
}

/** Concepts down the side, learners across the top; each cell is effective mastery, as on the learner's map. */
export function ProgressGrid({ cohortId, concepts, learners }: { cohortId: string; concepts: Array<{ id: string; name: string }>; learners: LearnerRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="text-left text-sm" data-testid="progress-grid">
        <thead>
          <tr>
            <th className="p-2">Concept</th>
            {learners.map((l) => (
              <th key={l.userId} className="p-2 font-medium">
                <Link href={`/teach/classes/${cohortId}/learners/${l.userId}`} className="underline">
                  {l.name}
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {concepts.map((c) => (
            <tr key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
              <td className="p-2">{c.name}</td>
              {learners.map((l) => {
                const cell = l.cells[c.id]!;
                const pct = Math.round(cell.mastery * 100);
                return (
                  <td
                    key={l.userId}
                    className="p-2 text-center"
                    title={`${l.name}, ${c.name}: ${pct}% (${cell.status})`}
                    style={{ background: `color-mix(in srgb, var(--good) ${Math.round(cell.mastery * 60)}%, transparent)` }}
                  >
                    {cell.status === 'mastered' ? `${pct}% ✓` : `${pct}%`}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
