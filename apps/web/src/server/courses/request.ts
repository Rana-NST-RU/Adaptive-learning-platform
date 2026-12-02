// Request a course built from a goal (+ already-parsed material). Creates the
// course in 'building', stores the material for the Librarian, and queues the
// build (Librarian → Curriculum Architect → first questions) on the Conductor.
// Returns immediately. The HTTP route parses uploads and calls this; the
// integration tests call it directly.

import 'server-only';
import { db, schema } from '../db';
import { courseSlug } from '../agents/architect/rules';
import { ingestDocument } from '../agents/librarian';
import { emit } from '../conductor';

export interface CourseSource {
  title: string;
  kind: 'upload' | 'web';
  sourceUrl?: string;
  text: string;
}

export async function requestCourse(ownerId: string, goal: string, sources: CourseSource[]) {
  const [course] = await db
    .insert(schema.courses)
    .values({
      slug: courseSlug(goal),
      title: goal.length > 60 ? `${goal.slice(0, 57)}…` : goal,
      description: 'Being designed by the Curriculum Architect…',
      goal,
      ownerId,
      source: 'agent',
      status: 'building',
    })
    .returning();
  for (const s of sources) await ingestDocument({ courseId: course!.id, ownerId, ...s });
  await emit({ type: 'course_requested', userId: ownerId, courseId: course!.id });
  return { courseId: course!.id, sources: sources.length };
}
