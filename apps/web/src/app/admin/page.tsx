import Link from 'next/link';
import { requireRolePage } from '@/server/access';
import { listUsers } from '@/server/admin/roles';
import { RoleButton } from '@/components/RoleButton';

// Users and roles (Step 49). The full admin console is Step 56.
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const admin = await requireRolePage('admin');
  const q = ((await searchParams).q ?? '').slice(0, 100);
  const users = await listUsers(q);

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Users and roles</h1>
        <Link href="/learn" className="btn btn-ghost">
          Back to learning
        </Link>
      </header>
      <p className="muted text-sm">Teachers can create classes and see their own learners’ progress. New admins are added from the server’s command line.</p>
      <form className="flex gap-2" action="/admin">
        <input name="q" defaultValue={q} placeholder="Search by name or email" aria-label="Search users" className="input flex-1" />
        <button className="btn btn-ghost">Search</button>
      </form>
      <table className="card w-full text-left text-sm">
        <thead>
          <tr>
            <th className="p-3">Name</th>
            <th className="p-3">Email</th>
            <th className="p-3">Role</th>
            <th className="p-3" />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} style={{ borderTop: '1px solid var(--line)' }}>
              <td className="p-3 font-medium">{u.name}</td>
              <td className="p-3">{u.email}</td>
              <td className="p-3 capitalize" data-testid={`role-${u.email}`}>
                {u.role}
              </td>
              <td className="p-3">{u.role !== 'admin' && u.id !== admin.id && <RoleButton userId={u.id} name={u.name} role={u.role} />}</td>
            </tr>
          ))}
          {users.length === 0 && (
            <tr>
              <td className="muted p-3" colSpan={4}>
                No one matches “{q}”.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </main>
  );
}
