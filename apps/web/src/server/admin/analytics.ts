// The admin console's analytics page (Phase J product analytics): the pilot's
// funnel from sign-up to coming back, return rates by sign-up week, where
// learners stop, and what reminders do. Everything is derived from records the
// app already keeps, gathered here and summarised by the pure functions in
// analytics/funnel.ts; only totals leave this module.

import 'server-only';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import { consentCovers, consentNeeded } from '../privacy/age';
import { byWeek, funnel, rate, returnRates, type LearnerFacts } from '../analytics/funnel';

export const ANALYTICS_RANGES = [30, 90, 365] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

type LearnerRow = {
  id: string;
  birth_year: number | null;
  birth_month: number | null;
  signed_up: string;
  today: string;
  enrolled: boolean;
  granted: Array<'parent' | 'school'> | null;
  active_days: string[] | null;
  first_session_answers: number;
  reminders_on: boolean;
};

/** One row per learner who signed up in the range, with local dates in their own time zone (UTC when it's unknown to Postgres). */
async function learnerRows(since: Date, now: Date) {
  return db.execute<LearnerRow>(sql`
    with l as (
      select u.id, u.birth_year, u.birth_month, u.created_at,
        coalesce(p.reminders_enabled, false) as reminders_on,
        case when p.timezone in (select name from pg_timezone_names) then p.timezone else 'UTC' end as tz
      from users u left join learner_profiles p on p.user_id = u.id
      where u.role = 'learner' and u.created_at >= ${since.toISOString()}::timestamptz and u.created_at <= ${now.toISOString()}::timestamptz
    ),
    first_session as (
      select distinct on (a.user_id) a.user_id, a.session_id
      from attempts a join l on l.id = a.user_id
      where a.session_id is not null and a.created_at <= ${now.toISOString()}::timestamptz
      order by a.user_id, a.created_at
    )
    select l.id, l.birth_year, l.birth_month,
      to_char(l.created_at at time zone l.tz, 'YYYY-MM-DD') as signed_up,
      to_char(${now.toISOString()}::timestamptz at time zone l.tz, 'YYYY-MM-DD') as today,
      exists (select 1 from enrollments e where e.user_id = l.id) as enrolled,
      (select array_agg(c.kind) from consents c where c.user_id = l.id and c.status = 'granted') as granted,
      (select array_agg(distinct to_char(a.created_at at time zone l.tz, 'YYYY-MM-DD')) from attempts a
        where a.user_id = l.id and a.created_at <= ${now.toISOString()}::timestamptz) as active_days,
      (select count(*)::int from attempts a join first_session f on f.session_id = a.session_id where a.user_id = l.id) as first_session_answers,
      l.reminders_on
    from l
  `);
}

/** Sessions opened in the range with no answer at all, and placements started over a day ago and never finished. */
async function dropOffs(since: Date, now: Date) {
  const [row] = await db.execute<{ sessions: number; empty: number; placements: number; unfinished: number }>(sql`
    select
      (select count(*)::int from sessions s join users u on u.id = s.user_id
        where u.role = 'learner' and s.started_at >= ${since.toISOString()}::timestamptz and s.started_at < ${now.toISOString()}::timestamptz - interval '1 hour') as sessions,
      (select count(*)::int from sessions s join users u on u.id = s.user_id
        where u.role = 'learner' and s.started_at >= ${since.toISOString()}::timestamptz and s.started_at < ${now.toISOString()}::timestamptz - interval '1 hour'
          and not exists (select 1 from attempts a where a.session_id = s.id)) as empty,
      (select count(*)::int from enrollments e join users u on u.id = e.user_id
        where u.role = 'learner' and e.placement->>'startedAt' is not null
          and (e.placement->>'startedAt')::timestamptz >= ${since.toISOString()}::timestamptz
          and (e.placement->>'startedAt')::timestamptz < ${now.toISOString()}::timestamptz - interval '1 day') as placements,
      (select count(*)::int from enrollments e join users u on u.id = e.user_id
        where u.role = 'learner' and e.placement->>'status' = 'active' and e.placement->>'startedAt' is not null
          and (e.placement->>'startedAt')::timestamptz >= ${since.toISOString()}::timestamptz
          and (e.placement->>'startedAt')::timestamptz < ${now.toISOString()}::timestamptz - interval '1 day') as unfinished
  `);
  return row!;
}

/** Reminders sent in the range that were followed by an answer within 24 hours (only reminders at least a day old count). */
async function reminderFollowUps(since: Date, now: Date) {
  const [row] = await db.execute<{ sent: number; answered: number }>(sql`
    select count(*)::int as sent,
      count(*) filter (where exists (
        select 1 from attempts a where a.user_id = r.user_id and a.created_at > r.sent_at and a.created_at <= r.sent_at + interval '24 hours'
      ))::int as answered
    from reminder_log r
    where r.status = 'sent' and r.sent_at >= ${since.toISOString()}::timestamptz and r.sent_at <= ${now.toISOString()}::timestamptz - interval '24 hours'
  `);
  return row!;
}

export async function analyticsView(range: AnalyticsRange = 90, now = new Date()) {
  const since = new Date(now.getTime() - range * 86_400_000);
  const rows = [...(await learnerRows(since, now))];
  const facts: LearnerFacts[] = rows.map((r) => {
    const needed = consentNeeded({ birthYear: r.birth_year, birthMonth: r.birth_month }, now);
    return {
      signedUp: r.signed_up,
      allowed: !needed || (r.granted ?? []).some((k) => consentCovers(k, needed)),
      enrolled: r.enrolled,
      activeDays: r.active_days ?? [],
      firstSessionAnswers: r.first_session_answers,
      today: r.today,
    };
  });
  const followUps = await reminderFollowUps(since, now);
  return {
    range,
    learners: facts.length,
    funnel: funnel(facts),
    weeks: byWeek(facts),
    dropOffs: await dropOffs(since, now),
    reminders: {
      followedUp: rate(followUps.answered, followUps.sent),
      // Self-chosen groups: learners who turn reminders on may be keener anyway.
      on: returnRates(facts.filter((_, i) => rows[i]!.reminders_on)),
      off: returnRates(facts.filter((_, i) => !rows[i]!.reminders_on)),
    },
  };
}
