// The teacher's question review (Step 53): the queue, approving, editing,
// retiring and writing questions. Every action is recorded in item_reviews
// with the question before and after.
//
// Scope: a teacher reviews questions in courses they own; an admin reviews
// every course, including the ready-made ones (an edit there reaches every
// learner). Edits and new questions pass the same structural checks as the
// Author's (items/rules.ts). Coding exercises can be approved or retired, not
// edited here (their tests need the sandbox).

import 'server-only';
import { and, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { authoredDifficultyToLogit } from '@alp/engine';
import { db, schema } from '../db';
import type { ItemOption } from '../db/schema';
import { HttpError, type CurrentUser } from '../auth';
import { hasRole } from '../access';
import { DraftItem, DraftShortAnswer, shuffledOptions, validateDraft, validateShortAnswer } from '../agents/items/rules';
import { reasonText, reviewReasons, type AnswerStats, type Reason } from './reasons';

type Item = typeof schema.items.$inferSelect;
const LETTERS = ['a', 'b', 'c', 'd', 'e'];
const CHOICE = ['mcq', 'true_false', 'code_output'];

/** Courses this person reviews: their own, or every course for an admin. */
function courseScope(user: CurrentUser) {
  if (!hasRole(user, 'teacher')) throw new HttpError(403, 'Not allowed');
  return user.role === 'admin' ? undefined : eq(schema.courses.ownerId, user.id);
}

/** The question with its concept and course, if this person may review it; 404 otherwise. */
async function reviewable(user: CurrentUser, itemId: string) {
  const [row] = await db
    .select({ item: schema.items, concept: schema.concepts, courseTitle: schema.courses.title })
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.concepts.courseId))
    .where(and(eq(schema.items.id, itemId), courseScope(user)));
  if (!row) throw new HttpError(404, 'Question not found');
  return row;
}

/** Answers per item since its last review (practice and placement), by chosen response. */
async function answerStats(items: Pick<Item, 'id' | 'reviewedAt'>[]): Promise<Map<string, AnswerStats>> {
  const out = new Map<string, AnswerStats>(items.map((i) => [i.id, { answers: 0, picks: {} }]));
  if (!items.length) return out;
  const rows = await db
    .select({ itemId: schema.attempts.itemId, response: schema.attempts.response, n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.attempts)
    .innerJoin(schema.items, eq(schema.items.id, schema.attempts.itemId))
    .where(
      and(
        inArray(
          schema.attempts.itemId,
          items.map((i) => i.id),
        ),
        or(isNull(schema.items.reviewedAt), gt(schema.attempts.createdAt, schema.items.reviewedAt)),
      ),
    )
    .groupBy(schema.attempts.itemId, schema.attempts.response);
  for (const r of rows) {
    const s = out.get(r.itemId)!;
    s.answers += r.n;
    s.picks[r.response] = (s.picks[r.response] ?? 0) + r.n;
  }
  return out;
}

const reasonsOf = (item: Item, stats: AnswerStats | undefined) => reviewReasons(item, stats ?? { answers: 0, picks: {} });

/** Questions needing a look, in the courses this person reviews. */
export async function reviewQueue(user: CurrentUser) {
  const rows = await db
    .select({ item: schema.items, concept: schema.concepts.name, courseTitle: schema.courses.title })
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.concepts.courseId))
    .where(and(courseScope(user), inArray(schema.items.status, ['active', 'flagged', 'rejected'])))
    .orderBy(schema.courses.title, schema.concepts.orderIndex, desc(schema.items.createdAt));
  const stats = await answerStats(rows.map((r) => r.item));
  return rows
    .map((r) => ({ r, reasons: reasonsOf(r.item, stats.get(r.item.id)) }))
    .filter((x) => x.reasons.length)
    .map(({ r, reasons }) => ({
      id: r.item.id,
      stem: r.item.stem,
      format: r.item.format,
      status: r.item.status,
      source: r.item.source,
      concept: r.concept,
      course: r.courseTitle,
      reasons: reasons.map(reasonText),
    }));
}

/** Everything a reviewer needs about one question, including the key, the concept's mix-up catalogue and its history. */
export async function itemForReview(user: CurrentUser, itemId: string) {
  const { item, concept, courseTitle } = await reviewable(user, itemId);
  const stats = (await answerStats([item])).get(item.id)!;
  const history = await db
    .select({ action: schema.itemReviews.action, at: schema.itemReviews.createdAt, by: schema.users.name })
    .from(schema.itemReviews)
    .leftJoin(schema.users, eq(schema.users.id, schema.itemReviews.userId))
    .where(eq(schema.itemReviews.itemId, itemId))
    .orderBy(desc(schema.itemReviews.createdAt));
  return {
    item: {
      id: item.id,
      format: item.format,
      stem: item.stem,
      code: item.code,
      options: item.options,
      answer: item.answer,
      acceptable: item.acceptable,
      explanation: item.explanation,
      hints: item.hints,
      status: item.status,
      source: item.source,
      authoredLevel: item.authoredLevel,
      verifierNotes: item.verifierNotes,
      timesServed: item.timesServed,
      timesCorrect: item.timesCorrect,
    },
    editable: item.format !== 'code_exercise',
    concept: { id: concept.id, name: concept.name, misconceptions: concept.misconceptions },
    course: courseTitle,
    stats,
    reasons: reasonsOf(item, stats).map(reasonText),
    history,
  };
}

/** What the audit keeps of a question. */
const snapshot = (i: Item) => ({
  status: i.status,
  stem: i.stem,
  code: i.code,
  options: i.options,
  answer: i.answer,
  acceptable: i.acceptable,
  explanation: i.explanation,
  hints: i.hints,
  authoredLevel: i.authoredLevel,
});

async function record(itemId: string, user: CurrentUser, action: 'create' | 'approve' | 'edit' | 'retire', before: Item | null, after: Item) {
  await db.insert(schema.itemReviews).values({ itemId, userId: user.id, action, before: before ? snapshot(before) : null, after: snapshot(after) });
}

/** Approve: learners get it (again). A difficulty drift is accepted by moving the written level to how it plays. */
export async function approveItem(user: CurrentUser, itemId: string, now = new Date()) {
  const { item } = await reviewable(user, itemId);
  if (item.status === 'retired') throw new HttpError(409, 'This question is retired');
  const drift = reasonsOf(item, undefined).find((r): r is Extract<Reason, { kind: 'drift' }> => r.kind === 'drift');
  const [after] = await db
    .update(schema.items)
    .set({ status: 'active', reviewedAt: now, reviewedBy: user.id, ...(drift ? { authoredLevel: drift.plays } : {}) })
    .where(eq(schema.items.id, itemId))
    .returning();
  await record(itemId, user, 'approve', item, after!);
  return { status: after!.status };
}

/** Retire: learners no longer get it. Past answers stay. */
export async function retireItem(user: CurrentUser, itemId: string, now = new Date()) {
  const { item } = await reviewable(user, itemId);
  const [after] = await db.update(schema.items).set({ status: 'retired', reviewedAt: now, reviewedBy: user.id }).where(eq(schema.items.id, itemId)).returning();
  await record(itemId, user, 'retire', item, after!);
  return { status: after!.status };
}

// ── Editing and writing ────────────────────────────────────────────────────

const Option = z.object({
  id: z.string().optional(),
  text: z.string(),
  correct: z.boolean(),
  misconceptionId: z.string().nullable(),
  feedback: z.string(),
});
export const ChoiceInput = z.object({
  kind: z.literal('choice'),
  stem: z.string(),
  code: z.string().nullable().default(null),
  options: z.array(Option),
  explanation: z.string(),
  hints: z.array(z.string()),
});
export const ShortInput = z.object({
  kind: z.literal('short'),
  stem: z.string(),
  code: z.string().nullable().default(null),
  answer: z.string(),
  acceptable: z.array(z.string()).default([]),
  explanation: z.string(),
  hints: z.array(z.string()),
});
export const QuestionInput = z.discriminatedUnion('kind', [ChoiceInput, ShortInput]);
export type QuestionInput = z.infer<typeof QuestionInput>;
const Meta = z.object({ level: z.number().int().min(1).max(5), bloom: DraftItem.shape.bloom });

/** Runs the Author's structural checks; throws 400 listing every problem. */
async function checked(input: QuestionInput, meta: z.infer<typeof Meta>, conceptId: string, exceptItemId: string | null) {
  const concept = (await db.query.concepts.findFirst({ where: eq(schema.concepts.id, conceptId) }))!;
  const others = await db
    .select({ id: schema.items.id, stem: schema.items.stem })
    .from(schema.items)
    .where(and(eq(schema.items.conceptId, conceptId), inArray(schema.items.status, ['active', 'flagged'])));
  const ctx = {
    misconceptionIds: concept.misconceptions.map((m) => m.id),
    existingStems: others.filter((o) => o.id !== exceptItemId).map((o) => o.stem),
    retrievedChunkIds: new Set<string>(),
  };
  const code = input.code?.trim() ? input.code : null;
  const base = {
    stem: input.stem.trim(),
    code,
    codeLanguage: code ? 'python' : null,
    explanation: input.explanation.trim(),
    hints: input.hints.map((h) => h.trim()).filter(Boolean),
    ...meta,
    citations: [],
  };
  if (input.kind === 'choice') {
    const draft = DraftItem.safeParse({
      ...base,
      options: input.options.map((o) => ({
        text: o.text.trim(),
        correct: o.correct,
        misconceptionId: o.correct ? null : o.misconceptionId || null,
        feedback: o.feedback.trim(),
      })),
    });
    if (!draft.success) throw new HttpError(400, zodProblems(draft.error));
    const errs = validateDraft(draft.data, ctx);
    if (errs.length) throw new HttpError(400, errs.join(' '));
    return { kind: 'choice' as const, draft: draft.data };
  }
  const draft = DraftShortAnswer.safeParse({ ...base, answer: input.answer.trim(), acceptable: input.acceptable.map((a) => a.trim()).filter(Boolean) });
  if (!draft.success) throw new HttpError(400, zodProblems(draft.error));
  const errs = validateShortAnswer(draft.data, ctx);
  if (errs.length) throw new HttpError(400, errs.join(' '));
  return { kind: 'short' as const, draft: draft.data };
}

const zodProblems = (e: z.ZodError) => e.issues.map((i) => `${i.path.join('.') || 'question'}: ${i.message}`).join('; ');

/** Edit: the teacher's version is checked like the Author's and goes live as reviewed. Option ids (and so past answers) are kept. */
export async function editItem(user: CurrentUser, itemId: string, input: QuestionInput, now = new Date()) {
  const { item } = await reviewable(user, itemId);
  if (item.format === 'code_exercise') throw new HttpError(409, 'Coding exercises can’t be edited here');
  const isChoice = CHOICE.includes(item.format);
  if (isChoice !== (input.kind === 'choice')) throw new HttpError(400, 'An edit can’t change the kind of question');
  if (input.kind === 'choice' && input.options.length !== item.options.length) throw new HttpError(400, 'Keep the same number of options');
  const meta = { level: item.authoredLevel, bloom: (item.bloom ?? 'understand') as z.infer<typeof Meta>['bloom'] };
  const ok = await checked(input, meta, item.conceptId, item.id);
  const changes =
    ok.kind === 'choice'
      ? {
          stem: ok.draft.stem,
          code: ok.draft.code,
          codeLanguage: ok.draft.codeLanguage,
          options: ok.draft.options.map((o, i): ItemOption => ({
            id: item.options[i]!.id,
            text: o.text,
            misconceptionId: o.correct ? null : o.misconceptionId,
            feedback: o.feedback,
          })),
          answer: item.options[ok.draft.options.findIndex((o) => o.correct)]!.id,
          explanation: ok.draft.explanation,
          hints: ok.draft.hints,
        }
      : {
          stem: ok.draft.stem,
          code: ok.draft.code,
          codeLanguage: ok.draft.codeLanguage,
          answer: ok.draft.answer,
          acceptable: ok.draft.acceptable,
          explanation: ok.draft.explanation,
          hints: ok.draft.hints,
        };
  const [after] = await db
    .update(schema.items)
    .set({ ...changes, status: 'active', reviewedAt: now, reviewedBy: user.id })
    .where(eq(schema.items.id, itemId))
    .returning();
  await record(itemId, user, 'edit', item, after!);
  return { id: itemId, status: after!.status };
}

/** Concepts this person can write questions for (their courses' concepts; every course's for an admin). */
export async function writableConcepts(user: CurrentUser) {
  return db
    .select({ id: schema.concepts.id, name: schema.concepts.name, course: schema.courses.title, misconceptions: schema.concepts.misconceptions })
    .from(schema.concepts)
    .innerJoin(schema.courses, eq(schema.courses.id, schema.concepts.courseId))
    .where(and(courseScope(user), eq(schema.courses.status, 'ready')))
    .orderBy(schema.courses.title, schema.concepts.orderIndex);
}

/** A teacher's own question: checked like the Author's, options shuffled as the Author's are, live at once. */
export async function createItem(user: CurrentUser, conceptId: string, input: QuestionInput, metaIn: unknown, now = new Date()) {
  const meta = Meta.parse(metaIn);
  if (!(await writableConcepts(user)).some((c) => c.id === conceptId)) throw new HttpError(404, 'Concept not found');
  const ok = await checked(input, meta, conceptId, null);
  const common = {
    conceptId,
    stem: ok.draft.stem,
    code: ok.draft.code,
    codeLanguage: ok.draft.codeLanguage,
    explanation: ok.draft.explanation,
    hints: ok.draft.hints,
    authoredLevel: meta.level,
    difficulty: authoredDifficultyToLogit(meta.level),
    bloom: meta.bloom,
    source: 'teacher' as const,
    status: 'active' as const,
    createdBy: user.id,
    reviewedAt: now,
    reviewedBy: user.id,
  };
  let values: typeof schema.items.$inferInsert;
  if (ok.kind === 'choice') {
    const options = shuffledOptions(ok.draft.options, ok.draft.stem);
    values = {
      ...common,
      format: options.length === 2 ? 'true_false' : ok.draft.code ? 'code_output' : 'mcq',
      options: options.map((o, i) => ({ id: LETTERS[i]!, text: o.text, misconceptionId: o.correct ? null : o.misconceptionId, feedback: o.feedback })),
      answer: LETTERS[options.findIndex((o) => o.correct)]!,
    };
  } else {
    values = { ...common, format: 'short_answer', answer: ok.draft.answer, acceptable: ok.draft.acceptable };
  }
  const [row] = await db.insert(schema.items).values(values).returning();
  await record(row!.id, user, 'create', null, row!);
  return { id: row!.id };
}
