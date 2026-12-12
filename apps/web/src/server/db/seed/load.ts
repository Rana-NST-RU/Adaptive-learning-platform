// Seed loader for the hand-written courses (DSA Foundations; Probability
// Foundations since Step 48). Idempotent: replaces that seed course (and its
// seed items) but keeps learner data for other courses.
// Takes the database handle, so the seed script and the integration tests
// (which run against a throwaway database) share it.

import { eq } from 'drizzle-orm';
import { validateGraph, authoredDifficultyToLogit } from '@alp/engine';
import type { DB } from '../index';
import * as schema from '../schema';
import { DSA_COURSE, DSA_CONCEPTS, isChoiceItem, isCodeItem, type SeedConcept } from './dsa';
import { PROB_COURSE, PROB_CONCEPTS } from './probability';

export interface SeedCourse {
  slug: string;
  title: string;
  description: string;
  goal: string;
}

export const seedDsaCourse = (db: Pick<DB, 'transaction'>) => seedCourse(db, DSA_COURSE, DSA_CONCEPTS);
export const seedProbabilityCourse = (db: Pick<DB, 'transaction'>) => seedCourse(db, PROB_COURSE, PROB_CONCEPTS);

export async function seedCourse(db: Pick<DB, 'transaction'>, COURSE: SeedCourse, CONCEPTS: SeedConcept[]) {
  const graphCheck = validateGraph(
    CONCEPTS.map((c, i) => ({ id: c.slug, name: c.name, prerequisites: c.prerequisites, order: i })),
  );
  if (!graphCheck.ok) throw new Error(`Seed graph invalid: ${graphCheck.error}`);

  return db.transaction(async (tx) => {
    await tx.delete(schema.courses).where(eq(schema.courses.slug, COURSE.slug));

    const [course] = await tx
      .insert(schema.courses)
      .values({ ...COURSE, source: 'seed', status: 'ready' })
      .returning();

    const conceptRows = await tx
      .insert(schema.concepts)
      .values(
        CONCEPTS.map((c, i) => ({
          courseId: course!.id,
          slug: c.slug,
          name: c.name,
          summary: c.summary,
          objectives: c.objectives,
          misconceptions: c.misconceptions,
          lesson: c.lesson,
          orderIndex: i,
        })),
      )
      .returning();
    const idBySlug = new Map(conceptRows.map((r) => [r.slug, r.id]));

    const edges = CONCEPTS.flatMap((c) =>
      c.prerequisites.map((p) => ({
        courseId: course!.id,
        fromConcept: idBySlug.get(p)!,
        toConcept: idBySlug.get(c.slug)!,
        kind: 'prerequisite' as const,
      })),
    );
    if (edges.length) await tx.insert(schema.conceptEdges).values(edges);

    const letters = 'abcdefgh';
    let itemCount = 0;
    for (const c of CONCEPTS) {
      for (const it of c.items) {
        const common = {
          conceptId: idBySlug.get(c.slug)!,
          stem: it.stem,
          code: isCodeItem(it) ? it.starter : (it.code ?? null),
          codeLanguage: isCodeItem(it) || it.code ? 'python' : null,
          explanation: it.explanation,
          hints: it.hints,
          authoredLevel: it.level,
          difficulty: authoredDifficultyToLogit(it.level),
          source: 'seed' as const,
          status: 'active' as const,
        };
        if (isCodeItem(it)) {
          await tx.insert(schema.items).values({ ...common, format: 'code_exercise', answer: it.reference, exercise: { entry: it.entry, tests: it.tests } });
          itemCount++;
          continue;
        }
        if (!isChoiceItem(it)) {
          await tx.insert(schema.items).values({ ...common, format: 'short_answer', answer: it.answer, acceptable: it.acceptable ?? [] });
          itemCount++;
          continue;
        }
        const answers = it.options.filter((o) => o[1] === null);
        if (answers.length !== 1) throw new Error(`Item in ${c.slug} must have exactly one correct option: ${it.stem}`);
        const isTf = it.options.length === 2 && it.options[0]![0] === 'True';
        await tx.insert(schema.items).values({
          ...common,
          format: isTf ? 'true_false' : it.code ? 'code_output' : 'mcq',
          options: it.options.map(([text, mis, fb], i) => ({
            id: letters[i]!,
            text,
            misconceptionId: mis,
            feedback: fb ?? null,
          })),
          answer: letters[it.options.findIndex((o) => o[1] === null)]!,
        });
        itemCount++;
      }
    }

    // Curriculum text is indexed for RAG (full-text now; embeddings added by the Librarian).
    const [doc] = await tx
      .insert(schema.documents)
      .values({ courseId: course!.id, title: `${COURSE.title} — curriculum`, kind: 'curriculum' })
      .returning();
    await tx.insert(schema.chunks).values(
      CONCEPTS.map((c, i) => ({
        documentId: doc!.id,
        courseId: course!.id,
        conceptId: idBySlug.get(c.slug)!,
        ordinal: i,
        context: `${COURSE.title} › ${c.name}`,
        content: `${c.summary}\n\n${c.lesson}\n\nObjectives: ${c.objectives.join('; ')}.\nCommon misconceptions: ${c.misconceptions
          .map((m) => m.description)
          .join('; ')}.`,
      })),
    );

    return { courseId: course!.id, title: COURSE.title, concepts: conceptRows.length, edges: edges.length, items: itemCount };
  });
}
