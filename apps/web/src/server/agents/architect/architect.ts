// ─────────────────────────────────────────────────────────────────────────────
// Curriculum Architect agent (docs/ARCHITECTURE.md §3 #2, §4.1).
// Turns a goal (+ optional learner material) into a validated concept DAG
// with objectives, misconception catalogues and first-exposure lessons.
// Tools: search_material (RAG over uploads), submit_curriculum (validated;
// errors come back to fix), and optionally web search (Tavily, or Claude's
// server-side search; see agents/websearch.ts).
// ─────────────────────────────────────────────────────────────────────────────

import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '../../db';
import { searchKnowledge } from '../../rag/retrieve';
import { emit } from '../../conductor';
import { BudgetExceededError, structured, withAgentRun } from '../runtime';
import { assignChunksToConcepts, indexDocument, ingestDocument } from '../librarian';
import { webSearchFor } from '../websearch';
import { designCurriculum } from './design';
import { Lesson, LESSON_SYSTEM, lessonOnTopic, lessonPrompt } from './lesson';


export interface BuildRequest {
  courseId: string;
}

export async function buildCourse({ courseId }: BuildRequest) {
  const course = await db.query.courses.findFirst({ where: eq(schema.courses.id, courseId) });
  if (!course || course.status !== 'building') return;
  const ownerId = course.ownerId;
  const profile = ownerId ? await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, ownerId) }) : null;

  try {
    // 1. Librarian: make the learner's material searchable.
    const docs = await db.select().from(schema.documents).where(eq(schema.documents.courseId, courseId));
    for (const d of docs) await indexDocument(d.id, ownerId);
    const hasMaterial = docs.length > 0;

    // 2. Architect: design and validate the curriculum.
    const curriculum = await withAgentRun(
      { agent: 'architect', trigger: 'course_requested', userId: ownerId, input: { courseId, goal: course.goal, hasMaterial } },
      async (run) => {
        const c = await designCurriculum(run, {
          goal: course.goal ?? course.title,
          level: profile?.selfRatedLevel ?? 2,
          dailyMinutes: profile?.dailyGoalMinutes ?? null,
          material: hasMaterial ? { titles: docs.map((d) => d.title), search: (query) => searchKnowledge({ courseId, query, k: 6 }) } : null,
          // Web search only without uploaded material (the material defines the scope).
          web: hasMaterial ? { kind: 'none' } : webSearchFor(run, 4),
        });

        // Second pass: one small call per lesson, in order (Groq's per-minute limit).
        // A failed lesson leaves the concept on its summary rather than failing the course.
        const lessons = new Map<string, string>();
        const nameOf = new Map(c.concepts.map((x) => [x.slug, x.name]));
        for (const concept of c.concepts) {
          const material = concept.citations.length
            ? (await db.select({ title: schema.chunks.context, content: schema.chunks.content }).from(schema.chunks).where(inArray(schema.chunks.id, concept.citations))).map(
                (m) => ({ title: m.title ?? '', content: m.content }),
              )
            : [];
          try {
            const out = await structured(run, {
              system: LESSON_SYSTEM,
              prompt: lessonPrompt({
                courseTitle: c.title,
                goal: course.goal ?? course.title,
                level: profile?.selfRatedLevel ?? 2,
                concept,
                prerequisites: concept.prerequisites.map((p) => nameOf.get(p) ?? p),
                material,
              }),
              schema: Lesson,
              effort: 'low',
              maxTokens: 3_000,
            });
            if (lessonOnTopic(out.lesson, concept)) lessons.set(concept.slug, out.lesson);
            else console.error(`[architect] lesson for ${concept.slug} dropped: not about the concept`);
          } catch (e) {
            if (e instanceof BudgetExceededError) break; // the rest would fail the same way
            console.error(`[architect] lesson for ${concept.slug} failed`, (e as Error).message);
          }
        }
        const written = lessons.size === c.concepts.length ? 'with lessons' : `${lessons.size} of ${c.concepts.length} lessons written`;
        return { output: { ...c, lessons }, summary: `Designed “${c.title}”: ${c.concepts.length} concepts, ${written}` };
      },
    );

    // 3. Persist the graph + lessons (as curriculum chunks for RAG).
    const conceptIds = await db.transaction(async (tx) => {
      await tx.update(schema.courses).set({ title: curriculum.title, description: curriculum.description }).where(eq(schema.courses.id, courseId));
      const rows = await tx
        .insert(schema.concepts)
        .values(
          curriculum.concepts.map((c, i) => ({
            courseId,
            slug: c.slug,
            name: c.name,
            summary: c.summary,
            objectives: c.objectives,
            misconceptions: c.misconceptions,
            lesson: curriculum.lessons.get(c.slug) ?? null,
            orderIndex: i,
          })),
        )
        .returning({ id: schema.concepts.id, slug: schema.concepts.slug });
      const id = new Map(rows.map((r) => [r.slug, r.id]));
      const edges = curriculum.concepts.flatMap((c) =>
        c.prerequisites.map((p) => ({ courseId, fromConcept: id.get(p)!, toConcept: id.get(c.slug)!, kind: 'prerequisite' as const })),
      );
      if (edges.length) await tx.insert(schema.conceptEdges).values(edges);
      return id;
    });

    const lessonsText = curriculum.concepts
      .map((c) => `# ${c.name}\n\n${c.summary}\n\n${curriculum.lessons.get(c.slug) ?? ''}\n\nObjectives: ${c.objectives.join('; ')}.\n\nCommon misconceptions: ${c.misconceptions.map((m) => m.description).join('; ')}.`)
      .join('\n\n');
    const { documentId } = await ingestDocument({ courseId, ownerId: ownerId!, title: `${curriculum.title} — curriculum`, kind: 'curriculum', text: lessonsText });
    // One chunk per concept heading: link each to its concept.
    const lessonChunks = await db.select().from(schema.chunks).where(eq(schema.chunks.documentId, documentId)).orderBy(asc(schema.chunks.ordinal));
    for (const ch of lessonChunks) {
      const concept = curriculum.concepts.find((c) => ch.context?.endsWith(c.name));
      if (concept) await db.update(schema.chunks).set({ conceptId: conceptIds.get(concept.slug)! }).where(eq(schema.chunks.id, ch.id));
    }
    await indexDocument(documentId, ownerId);
    await assignChunksToConcepts(courseId);

    // 4. Open the course, enrol the owner, and start writing questions for the entry points.
    await db.update(schema.courses).set({ status: 'ready' }).where(eq(schema.courses.id, courseId));
    if (ownerId) await db.insert(schema.enrollments).values({ userId: ownerId, courseId }).onConflictDoNothing();
    const roots = curriculum.concepts.filter((c) => c.prerequisites.length === 0).slice(0, 4);
    await emit(
      ...roots.map((c) => ({ type: 'pool_low' as const, userId: ownerId ?? '', conceptId: conceptIds.get(c.slug)!, idealDifficulty: -0.9 })),
    );
  } catch (e) {
    await db.update(schema.courses).set({ status: 'failed' }).where(eq(schema.courses.id, courseId));
    throw e;
  }
}
