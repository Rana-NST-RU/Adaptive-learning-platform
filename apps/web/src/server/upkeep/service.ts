// ─────────────────────────────────────────────────────────────────────────────
// Item-bank upkeep (Phase J, docs/ARCHITECTURE.md §4.22): once a day, take
// questions whose answers show they are broken, or far too easy or hard, away
// from learners (rules.ts), and ask the Author for replacements.
//
//   agent-written, never reviewed → retired: nobody vouched for it
//   seed, teacher-written or reviewed → flagged: out of use, and in the review
//                                   queue with the reason, for a person to decide
//
// Every withdrawal is in item_reviews (no user: the system did it) with the
// reason. Past answers stay. A dry run reports the same and writes nothing.
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { authoredDifficultyToLogit } from '@alp/engine';
import { db, schema } from '../db';
import { enqueue } from '../conductor';
import { snapshot } from '../review/snapshot';
import { WITHDRAWN } from '../review/reasons';
import { faultOf, faultText, isBroken, MIN_BANK, MIN_LEARNERS, type Fault, type FirstAnswer } from './rules';

export interface Withdrawal {
  itemId: string;
  conceptId: string;
  concept: string;
  stem: string;
  fault: Fault['kind'];
  why: string;
  action: 'retire' | 'flag';
}

export interface UpkeepReport {
  applied: boolean;
  checked: number;
  withdrawn: Withdrawal[];
  /** Too easy or too hard, but the concept has too few questions to lose it. */
  kept: number;
  /** Concepts whose replacements were requested from the Author. */
  refills: number;
}

/** Each learner's first answer since the question's last review, for questions with enough learners to judge. */
async function firstAnswers(courseId?: string): Promise<Map<string, FirstAnswer[]>> {
  const rows = await db.execute<{ item_id: string; response: string; correct: boolean; knew: number }>(sql`
    with firsts as (
      select distinct on (a.item_id, a.user_id) a.item_id, a.response, a.correct, a.p_known_before as knew
      from attempts a
      join items i on i.id = a.item_id and i.status = 'active'
      join concepts c on c.id = i.concept_id
      where (i.reviewed_at is null or a.created_at > i.reviewed_at)
        and a.p_known_before is not null
        ${courseId ? sql`and c.course_id = ${courseId}` : sql``}
      order by a.item_id, a.user_id, a.created_at, a.id
    )
    select * from (select *, count(*) over (partition by item_id) as n from firsts) f where n >= ${MIN_LEARNERS}`);
  const out = new Map<string, FirstAnswer[]>();
  for (const r of rows) {
    const list = out.get(r.item_id) ?? [];
    list.push({ response: r.response, correct: r.correct, knew: r.knew });
    out.set(r.item_id, list);
  }
  return out;
}

export async function runItemUpkeep(opts: { apply: boolean; courseId?: string }): Promise<UpkeepReport> {
  const answers = await firstAnswers(opts.courseId);
  const rows = await db
    .select({ item: schema.items, concept: schema.concepts.name })
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .where(and(eq(schema.items.status, 'active'), opts.courseId ? eq(schema.concepts.courseId, opts.courseId) : undefined))
    .orderBy(schema.concepts.id, schema.items.id);
  const left = new Map<string, number>();
  for (const { item } of rows) left.set(item.conceptId, (left.get(item.conceptId) ?? 0) + 1);

  const found = rows.flatMap(({ item, concept }) => {
    const fault = faultOf({ ...item, reviewed: item.reviewedAt !== null || item.source === 'teacher' }, answers.get(item.id) ?? []);
    return fault ? [{ item, concept, fault }] : [];
  });
  // Broken ones first, so they count against what is left; then the furthest out.
  found.sort((a, b) => Number(isBroken(b.fault)) - Number(isBroken(a.fault)) || Math.abs(b.item.difficulty) - Math.abs(a.item.difficulty));

  const report: UpkeepReport = { applied: opts.apply, checked: answers.size, withdrawn: [], kept: 0, refills: 0 };
  const lost = new Map<string, number[]>(); // concept → written levels of what it lost
  for (const { item, concept, fault } of found) {
    if (!isBroken(fault) && left.get(item.conceptId)! <= MIN_BANK) {
      report.kept++;
      continue;
    }
    const why = faultText(fault);
    const action = item.source === 'agent' && !item.reviewedAt ? 'retire' : 'flag';
    if (opts.apply) {
      const done = await db.transaction(async (tx) => {
        // Only if nobody reviewed or changed it since it was read.
        const [after] = await tx
          .update(schema.items)
          .set({
            status: action === 'retire' ? 'retired' : 'flagged',
            verifierNotes: [item.verifierNotes, `${WITHDRAWN}${why}`].filter(Boolean).join('\n'),
          })
          .where(
            and(
              eq(schema.items.id, item.id),
              eq(schema.items.status, 'active'),
              item.reviewedAt ? eq(schema.items.reviewedAt, item.reviewedAt) : isNull(schema.items.reviewedAt),
            ),
          )
          .returning();
        if (!after) return false;
        await tx.insert(schema.itemReviews).values({ itemId: item.id, userId: null, action, before: snapshot(item), after: { ...snapshot(after), why } });
        return true;
      });
      if (!done) continue;
    }
    left.set(item.conceptId, left.get(item.conceptId)! - 1);
    lost.set(item.conceptId, [...(lost.get(item.conceptId) ?? []), item.authoredLevel]);
    report.withdrawn.push({ itemId: item.id, conceptId: item.conceptId, concept, stem: item.stem, fault: fault.kind, why, action });
  }

  if (opts.apply) {
    for (const [conceptId, levels] of lost) {
      const level = levels.reduce((a, b) => a + b, 0) / levels.length;
      report.refills += await enqueue({ type: 'items_withdrawn', conceptId, count: levels.length, idealDifficulty: authoredDifficultyToLogit(level) });
    }
  }
  return report;
}

export function formatUpkeep(r: UpkeepReport): string {
  return [
    ...r.withdrawn.map(
      (w) => `${w.action === 'retire' ? 'Retire' : 'Flag  '}  ${w.concept}: “${w.stem.replace(/\s+/g, ' ').slice(0, 80)}”\n          ${w.why}`,
    ),
    `${r.checked} questions had enough answers to judge; ${r.withdrawn.length} ${r.applied ? 'withdrawn' : 'would be withdrawn'}, ${r.kept} badly pitched but kept (too few left), ${r.refills} concepts refilling.`,
    ...(r.applied ? [] : ['Dry run: nothing written. Add --apply to withdraw them.']),
  ].join('\n');
}
