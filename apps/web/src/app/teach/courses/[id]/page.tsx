import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireRolePage } from '@/server/access';
import { HttpError } from '@/server/auth';
import { curriculumView } from '@/server/curriculum/service';
import { CurriculumEditor, PublishButton } from '@/components/CurriculumEditor';

const ACTION: Record<string, string> = {
  rename: 'renamed a concept',
  reorder: 'reordered concepts',
  split: 'split a concept',
  add_edge: 'added a prerequisite',
  remove_edge: 'removed a prerequisite',
  link_material: 'changed linked material',
  publish: 'published the course',
  rerun_author: 'asked the Author for questions',
};

// A course's curriculum for its owner or an admin (Step 54).
export default async function CourseEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRolePage('teacher');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const v = await curriculumView(user, id.data).catch((e) => {
    if (e instanceof HttpError && (e.status === 404 || e.status === 409)) notFound();
    throw e;
  });

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{v.course.title}</h1>
        <Link href="/teach" className="btn btn-ghost">
          Back to teaching
        </Link>
      </header>
      {v.course.canPublish && (
        <section className="card space-y-2 p-5">
          {v.course.publishedAt ? (
            <p data-testid="publish-state">Published: you can open classes on this course. Changes apply to learners straight away.</p>
          ) : (
            <>
              <p data-testid="publish-state">Draft: review it, then publish it to open classes on it.</p>
              <PublishButton courseId={v.course.id} />
            </>
          )}
        </section>
      )}
      <p className="muted text-sm">
        Concepts in teaching order. A concept’s prerequisites must come before it; learners keep their progress when you rename, reorder or split.
      </p>
      <CurriculumEditor courseId={v.course.id} concepts={v.concepts} chunks={v.chunks} agents={v.agents} />
      {v.edits.length > 0 && (
        <section className="card space-y-1 p-5 text-sm">
          <h2 className="text-lg font-semibold">Recent changes</h2>
          <ul>
            {v.edits.map((e, i) => (
              <li key={i}>
                {e.by ?? 'A deleted user'} {ACTION[e.action] ?? e.action} on {e.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
