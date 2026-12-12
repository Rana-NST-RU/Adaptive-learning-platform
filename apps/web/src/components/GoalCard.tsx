import Link from 'next/link';
import type { HabitOverview } from '@/server/habits/service';
import { HABITS } from '@/server/habits/plan';
import { GoalPicker, GoalSuggestionActions } from './DashboardActions';

/** Today's goal, the streak, reviews due across courses and the Coach's goal suggestion (Step 46). */
export function GoalCard({ h, courseId }: { h: HabitOverview; courseId: string }) {
  const { today, streak, due, suggestion } = h;
  const totalDue = due.reduce((n, c) => n + c.due, 0);
  const elsewhere = due.filter((c) => c.courseId !== courseId);
  return (
    <section className="card space-y-3 p-5" data-testid="goal-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{today.met ? 'Today’s goal: done' : 'Today’s goal'}</h2>
        <p className="text-sm" data-testid="goal-progress">
          {today.minutes} of {today.goal} min
        </p>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full"
        style={{ background: 'var(--accent-soft)' }}
        role="progressbar"
        aria-label="Practice today"
        aria-valuemin={0}
        aria-valuemax={today.goal}
        aria-valuenow={today.minutes}
      >
        <div className="h-full rounded-full" style={{ width: `${Math.round(today.share * 100)}%`, background: today.met ? 'var(--good)' : 'var(--accent)' }} />
      </div>

      <div className="muted flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {streak.current > 0 && (
          <span title="One missed day doesn’t break a streak; two in a row do." data-testid="streak">
            {streak.current}-day streak{streak.keepItToday ? ' · practise today to keep it going' : ''}
          </span>
        )}
        {streak.best > streak.current && streak.best > 1 && <span>Best: {streak.best} days</span>}
        {totalDue > 0 && (
          <span data-testid="due-prompt">
            You have {totalDue} review{totalDue > 1 ? 's' : ''} due
            {elsewhere.length > 0 && (
              <>
                {' '}
                (
                {elsewhere.map((c, i) => (
                  <span key={c.courseId}>
                    {i > 0 && ', '}
                    <Link className="underline" href={`/learn?course=${c.courseId}`}>
                      {c.due} in {c.title}
                    </Link>
                  </span>
                ))}
                )
              </>
            )}
          </span>
        )}
      </div>

      {suggestion && (
        <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--accent-soft)' }} data-testid="goal-suggestion">
          <p>
            <span className="font-medium">Your coach: </span>
            {suggestion.reason}
          </p>
          <GoalSuggestionActions minutes={suggestion.minutes} goal={today.goal} />
        </div>
      )}

      <GoalPicker goal={today.goal} options={HABITS.goalOptions} />
    </section>
  );
}
