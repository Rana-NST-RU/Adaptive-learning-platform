import { requireRolePage } from '@/server/access';
import { courseBuilds } from '@/server/admin/console';
import { when } from '@/lib/format';

// Courses and their build status (Step 56).
export default async function AdminCoursesPage() {
  await requireRolePage('admin');
  const courses = await courseBuilds();
  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-bold">Courses</h1>
      <table className="card w-full text-left text-sm" data-testid="admin-courses">
        <thead>
          <tr>
            <th className="p-3">Course</th>
            <th className="p-3">Source</th>
            <th className="p-3">Status</th>
            <th className="p-3">Concepts</th>
            <th className="p-3">Questions</th>
            <th className="p-3">Last build job</th>
          </tr>
        </thead>
        <tbody>
          {courses.map((c) => (
            <tr key={c.id} style={{ borderTop: '1px solid var(--line)' }}>
              <td className="p-3">
                <span className="font-medium">{c.title}</span>
                <span className="muted block text-xs">
                  {c.owner ? `${c.owner} · ` : ''}
                  {when(c.createdAt)}
                </span>
              </td>
              <td className="p-3">
                {c.source}
                {c.source === 'teacher' && <span className="muted block text-xs">{c.publishedAt ? 'published' : 'draft'}</span>}
              </td>
              <td className="p-3" style={{ color: c.status === 'failed' ? 'var(--bad)' : undefined }}>
                {c.status}
              </td>
              <td className="p-3">{c.concepts}</td>
              <td className="p-3">{c.questions}</td>
              <td className="p-3">
                {c.job ? (
                  <>
                    {c.job.status} · {c.job.attempts} attempt{c.job.attempts === 1 ? '' : 's'}
                    {c.job.error && <span className="muted block text-xs">{c.job.error.slice(0, 160)}</span>}
                  </>
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
