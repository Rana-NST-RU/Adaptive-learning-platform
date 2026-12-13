// Course and curriculum editing (Step 54): rename, reorder and split
// concepts, add or remove prerequisites (no cycles), link source material,
// publish the course for classes, and ask the Author for more questions.
// Every change is recorded in course_edits.
//
// Scope: a teacher edits courses they own; an admin edits any course. A
// teacher's own course is a draft for classes until published; edits after
// publishing apply live (learners' progress on existing concepts is kept).

import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { topoSort, type ConceptNode } from '@alp/engine';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import { hasRole } from '../access';
import { loadGraph } from '../learner/repo';
import { agentsEnabled, tokensUsedToday } from '../agents/runtime';
import { emit } from '../conductor';

type Action = (typeof schema.courseEdits.$inferInsert)['action'];
/** The Author's cooldown per concept (conductor COOLDOWN_MINUTES.author_items). */
const AUTHOR_COOLDOWN_MIN = 15;

async function editable(user: CurrentUser, courseId: string) {
  if (!hasRole(user, 'teacher')) throw new HttpError(403, 'Not allowed');
  const course = await db.query.courses.findFirst({ where: eq(schema.courses.id, courseId) });
  if (!course || (user.role !== 'admin' && course.ownerId !== user.id)) throw new HttpError(404, 'Course not found');
  if (course.status !== 'ready') throw new HttpError(409, 'The course is still being built');
  return course;
}

async function conceptIn(user: CurrentUser, conceptId: string) {
  const concept = await db.query.concepts.findFirst({ where: eq(schema.concepts.id, conceptId) });
  if (!concept) throw new HttpError(404, 'Concept not found');
  const course = await editable(user, concept.courseId);
  return { concept, course };
}

const record = (courseId: string, user: CurrentUser, action: Action, detail: Record<string, unknown>) =>
  db.insert(schema.courseEdits).values({ courseId, userId: user.id, action, detail });

/** Courses this person can edit. */
export async function editableCourses(user: CurrentUser) {
  if (!hasRole(user, 'teacher')) throw new HttpError(403, 'Not allowed');
  return db
    .select({ id: schema.courses.id, title: schema.courses.title, source: schema.courses.source, publishedAt: schema.courses.publishedAt })
    .from(schema.courses)
    .where(and(eq(schema.courses.status, 'ready'), user.role === 'admin' ? undefined : eq(schema.courses.ownerId, user.id)))
    .orderBy(asc(schema.courses.title));
}

/** The editor's view: concepts in order with prerequisites and question counts, the source material, and recent edits. */
export async function curriculumView(user: CurrentUser, courseId: string) {
  const course = await editable(user, courseId);
  const { concepts, nodes } = await loadGraph(courseId);
  const counts = await db
    .select({ conceptId: schema.items.conceptId, status: schema.items.status, n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .where(eq(schema.concepts.courseId, courseId))
    .groupBy(schema.items.conceptId, schema.items.status);
  const chunks = await db
    .select({
      id: schema.chunks.id,
      documentId: schema.chunks.documentId,
      document: schema.documents.title,
      ordinal: schema.chunks.ordinal,
      conceptId: schema.chunks.conceptId,
      preview: sql<string>`left(${schema.chunks.content}, 160)`,
    })
    .from(schema.chunks)
    .innerJoin(schema.documents, eq(schema.documents.id, schema.chunks.documentId))
    .where(eq(schema.chunks.courseId, courseId))
    .orderBy(asc(schema.documents.title), asc(schema.chunks.ordinal));
  const questions = await db
    .select({ id: schema.items.id, conceptId: schema.items.conceptId, stem: sql<string>`left(${schema.items.stem}, 120)` })
    .from(schema.items)
    .innerJoin(schema.concepts, eq(schema.concepts.id, schema.items.conceptId))
    .where(and(eq(schema.concepts.courseId, courseId), inArray(schema.items.status, ['active', 'flagged'])))
    .orderBy(asc(schema.items.createdAt));
  const edits = await db
    .select({ action: schema.courseEdits.action, detail: schema.courseEdits.detail, at: schema.courseEdits.createdAt, by: schema.users.name })
    .from(schema.courseEdits)
    .leftJoin(schema.users, eq(schema.users.id, schema.courseEdits.userId))
    .where(eq(schema.courseEdits.courseId, courseId))
    .orderBy(sql`${schema.courseEdits.createdAt} desc`)
    .limit(20);
  const name = new Map(concepts.map((c) => [c.id, c.name]));
  return {
    course: { id: course.id, title: course.title, ownerId: course.ownerId, publishedAt: course.publishedAt, canPublish: !!course.ownerId },
    concepts: nodes.map((n) => {
      const c = concepts.find((x) => x.id === n.id)!;
      const of = (s: string) => counts.find((r) => r.conceptId === n.id && r.status === s)?.n ?? 0;
      return {
        id: n.id,
        name: n.name,
        summary: c.summary,
        prerequisites: n.prerequisites.map((p) => ({ id: p, name: name.get(p) ?? p })),
        active: of('active'),
        retired: of('retired'),
        material: chunks.filter((ch) => ch.conceptId === n.id).length,
        questions: questions.filter((q) => q.conceptId === n.id).map((q) => ({ id: q.id, stem: q.stem })),
      };
    }),
    chunks,
    edits,
    agents: agentsEnabled(),
  };
}

export async function renameConcept(user: CurrentUser, conceptId: string, input: { name: string; summary: string }) {
  const { concept } = await conceptIn(user, conceptId);
  const name = input.name.trim();
  const summary = input.summary.trim();
  if (!name || !summary) throw new HttpError(400, 'A concept needs a name and a summary');
  await db.update(schema.concepts).set({ name, summary }).where(eq(schema.concepts.id, conceptId));
  await record(concept.courseId, user, 'rename', { conceptId, from: { name: concept.name, summary: concept.summary }, to: { name, summary } });
  return { ok: true };
}

/** Concepts as engine nodes, with a change applied, checked for cycles. */
function checkedGraph(nodes: ConceptNode[]) {
  try {
    return topoSort(nodes);
  } catch (e) {
    throw new HttpError(400, (e as Error).message === 'Concept graph contains a cycle' ? 'That would make a loop of prerequisites' : (e as Error).message);
  }
}

/** Writes order_index from a list of ids. */
async function saveOrder(ids: string[]) {
  for (const [i, id] of ids.entries()) await db.update(schema.concepts).set({ orderIndex: i }).where(eq(schema.concepts.id, id));
}

/** A new order; every prerequisite must still come before the concepts that need it. */
export async function reorderConcepts(user: CurrentUser, courseId: string, order: string[]) {
  await editable(user, courseId);
  const { nodes } = await loadGraph(courseId);
  if (order.length !== nodes.length || new Set(order).size !== order.length || !nodes.every((n) => order.includes(n.id))) {
    throw new HttpError(400, 'The new order must list every concept once');
  }
  const pos = new Map(order.map((id, i) => [id, i]));
  const name = new Map(nodes.map((n) => [n.id, n.name]));
  for (const n of nodes) {
    for (const p of n.prerequisites) {
      if (pos.get(p)! > pos.get(n.id)!) throw new HttpError(400, `“${name.get(p)}” must come before “${n.name}”, which needs it`);
    }
  }
  await saveOrder(order);
  await record(courseId, user, 'reorder', { from: nodes.map((n) => n.id), to: order });
  return { ok: true };
}

/** `from` becomes a prerequisite of `to`. Refused if it makes a loop; the order is adjusted if `from` came later. */
export async function addPrerequisite(user: CurrentUser, courseId: string, from: string, to: string) {
  await editable(user, courseId);
  if (from === to) throw new HttpError(400, 'A concept can’t be its own prerequisite');
  const { nodes } = await loadGraph(courseId);
  const target = nodes.find((n) => n.id === to);
  if (!target || !nodes.some((n) => n.id === from)) throw new HttpError(404, 'Concept not found');
  if (target.prerequisites.includes(from)) return { ok: true };
  const next = nodes.map((n) => (n.id === to ? { ...n, prerequisites: [...n.prerequisites, from] } : n));
  const order = checkedGraph(next);
  await db.insert(schema.conceptEdges).values({ courseId, fromConcept: from, toConcept: to, kind: 'prerequisite' }).onConflictDoNothing();
  const was = [...nodes].sort((a, b) => a.order - b.order).map((n) => n.id);
  const pos = new Map(was.map((id, i) => [id, i]));
  if (pos.get(from)! > pos.get(to)!) await saveOrder(order);
  await record(courseId, user, 'add_edge', { from, to });
  return { ok: true };
}

export async function removePrerequisite(user: CurrentUser, courseId: string, from: string, to: string) {
  await editable(user, courseId);
  const gone = await db
    .delete(schema.conceptEdges)
    .where(
      and(
        eq(schema.conceptEdges.courseId, courseId),
        eq(schema.conceptEdges.fromConcept, from),
        eq(schema.conceptEdges.toConcept, to),
        eq(schema.conceptEdges.kind, 'prerequisite'),
      ),
    )
    .returning({ from: schema.conceptEdges.fromConcept });
  if (!gone.length) throw new HttpError(404, 'No such prerequisite');
  await record(courseId, user, 'remove_edge', { from, to });
  return { ok: true };
}

/**
 * Splits a concept: a new concept right after it, which needs it, takes the
 * chosen questions and material and a copy of its mix-up catalogue. Learners
 * keep their progress on the original; the new one starts from their prior.
 */
export async function splitConcept(user: CurrentUser, conceptId: string, input: { name: string; summary: string; itemIds: string[]; chunkIds: string[] }) {
  const { concept } = await conceptIn(user, conceptId);
  const name = input.name.trim();
  const summary = input.summary.trim();
  if (!name || !summary) throw new HttpError(400, 'The new concept needs a name and a summary');
  const items = input.itemIds.length
    ? await db.select({ id: schema.items.id, conceptId: schema.items.conceptId }).from(schema.items).where(inArray(schema.items.id, input.itemIds))
    : [];
  if (items.length !== input.itemIds.length || items.some((i) => i.conceptId !== conceptId)) throw new HttpError(400, 'Only this concept’s questions can move');
  const chunks = input.chunkIds.length
    ? await db.select({ id: schema.chunks.id, conceptId: schema.chunks.conceptId }).from(schema.chunks).where(inArray(schema.chunks.id, input.chunkIds))
    : [];
  if (chunks.length !== input.chunkIds.length || chunks.some((c) => c.conceptId !== conceptId))
    throw new HttpError(400, 'Only this concept’s material can move');

  const created = await db.transaction(async (tx) => {
    const taken = new Set(
      (await tx.select({ slug: schema.concepts.slug }).from(schema.concepts).where(eq(schema.concepts.courseId, concept.courseId))).map((r) => r.slug),
    );
    let slug = `${concept.slug}-2`;
    for (let i = 3; taken.has(slug); i++) slug = `${concept.slug}-${i}`;
    await tx
      .update(schema.concepts)
      .set({ orderIndex: sql`${schema.concepts.orderIndex} + 1` })
      .where(and(eq(schema.concepts.courseId, concept.courseId), sql`${schema.concepts.orderIndex} > ${concept.orderIndex}`));
    const [row] = await tx
      .insert(schema.concepts)
      .values({ courseId: concept.courseId, slug, name, summary, misconceptions: concept.misconceptions, orderIndex: concept.orderIndex + 1 })
      .returning();
    await tx.insert(schema.conceptEdges).values({ courseId: concept.courseId, fromConcept: concept.id, toConcept: row!.id, kind: 'prerequisite' });
    if (input.itemIds.length) await tx.update(schema.items).set({ conceptId: row!.id }).where(inArray(schema.items.id, input.itemIds));
    if (input.chunkIds.length) await tx.update(schema.chunks).set({ conceptId: row!.id }).where(inArray(schema.chunks.id, input.chunkIds));
    return row!;
  });
  await record(concept.courseId, user, 'split', { from: conceptId, created: created.id, name, items: input.itemIds, chunks: input.chunkIds });
  return { id: created.id };
}

/** Sets which pieces of the course's material belong to this concept (the Author and Tutor search them first). */
export async function linkMaterial(user: CurrentUser, conceptId: string, chunkIds: string[]) {
  const { concept } = await conceptIn(user, conceptId);
  const wanted = new Set(chunkIds);
  const course = await db
    .select({ id: schema.chunks.id, conceptId: schema.chunks.conceptId })
    .from(schema.chunks)
    .where(eq(schema.chunks.courseId, concept.courseId));
  if (chunkIds.some((id) => !course.some((c) => c.id === id))) throw new HttpError(400, 'That material isn’t in this course');
  const link = course.filter((c) => wanted.has(c.id) && c.conceptId !== conceptId).map((c) => c.id);
  const unlink = course.filter((c) => !wanted.has(c.id) && c.conceptId === conceptId).map((c) => c.id);
  if (link.length) await db.update(schema.chunks).set({ conceptId }).where(inArray(schema.chunks.id, link));
  if (unlink.length) await db.update(schema.chunks).set({ conceptId: null }).where(inArray(schema.chunks.id, unlink));
  if (link.length || unlink.length) await record(concept.courseId, user, 'link_material', { conceptId, linked: link, unlinked: unlink });
  return { linked: link.length, unlinked: unlink.length };
}

/** A teacher's own course becomes available for classes. */
export async function publishCourse(user: CurrentUser, courseId: string, now = new Date()) {
  const course = await editable(user, courseId);
  if (!course.ownerId) throw new HttpError(409, 'Ready-made courses are always available');
  if (course.publishedAt) return { publishedAt: course.publishedAt };
  await db
    .update(schema.courses)
    .set({ publishedAt: now })
    .where(and(eq(schema.courses.id, courseId), isNull(schema.courses.publishedAt)));
  await record(courseId, user, 'publish', {});
  return { publishedAt: now };
}

/**
 * Asks the Author for more questions on a concept. The run counts against the
 * teacher's own daily budget; one at a time per concept, with the Author's
 * usual cooldown.
 */
export async function rerunAuthor(user: CurrentUser, conceptId: string) {
  const { concept } = await conceptIn(user, conceptId);
  if (!agentsEnabled()) throw new HttpError(503, 'Question writing is switched off on this server');
  const budget = Number(process.env.ALP_DAILY_TOKEN_BUDGET ?? 400_000);
  if ((await tokensUsedToday(user.id)) >= budget) throw new HttpError(429, 'You’ve used today’s AI budget. Try again tomorrow.');
  const [job] = await db.execute<{ status: string; recent: boolean }>(sql`
    select status, created_at > now() - make_interval(mins => ${AUTHOR_COOLDOWN_MIN}) as recent from jobs
    where dedupe_key = ${`author:${conceptId}`} order by created_at desc limit 1`);
  if (job && (job.status === 'queued' || job.status === 'running')) throw new HttpError(409, 'The Author is already writing questions for this concept');
  if (job?.recent) throw new HttpError(429, `The Author wrote for this concept in the last ${AUTHOR_COOLDOWN_MIN} minutes. Try again shortly.`);
  await emit({ type: 'pool_low', userId: user.id, conceptId, idealDifficulty: 0 });
  await record(concept.courseId, user, 'rerun_author', { conceptId });
  return { queued: true };
}
