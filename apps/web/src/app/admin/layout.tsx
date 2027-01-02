import Link from 'next/link';
import { requireRolePage } from '@/server/access';

// The admin console (Step 56). Each page also checks the role itself.
const SECTIONS = [
  ['/admin', 'Users'],
  ['/admin/courses', 'Courses'],
  ['/admin/runs', 'Agent runs'],
  ['/admin/usage', 'Usage'],
  ['/admin/jobs', 'Jobs'],
  ['/admin/monitoring', 'Monitoring'],
  ['/admin/analytics', 'Analytics'],
  ['/admin/flags', 'Flags'],
  ['/admin/evals', 'Evals'],
] as const;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireRolePage('admin');
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Admin console" className="flex flex-wrap gap-1">
          {SECTIONS.map(([href, label]) => (
            <Link key={href} href={href} className="btn btn-ghost text-sm">
              {label}
            </Link>
          ))}
        </nav>
        <Link href="/learn" className="btn btn-ghost">
          Back to learning
        </Link>
      </header>
      {children}
    </div>
  );
}
