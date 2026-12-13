// Role guards for the teacher/admin portal (Step 49). Roles are read from the
// database on every request (getUser), so a promotion or demotion takes effect
// at once, with no stale role in the session cookie.
//
// Every portal route calls requireRole and every portal page requireRolePage;
// access.test.ts fails if a file under api/admin, api/teach, admin or teach
// doesn't.

import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { getUser, HttpError, requireUser, type CurrentUser } from './auth';

export type Role = CurrentUser['role'];
export type PortalRole = Exclude<Role, 'learner'>;

const RANK: Record<Role, number> = { learner: 0, teacher: 1, admin: 2 };

/** Admins can do everything teachers can. */
export const hasRole = (user: Pick<CurrentUser, 'role'>, role: Role) => RANK[user.role] >= RANK[role];

/** For API routes: 401 when signed out, 403 when the role is too low. */
export async function requireRole(role: PortalRole): Promise<CurrentUser> {
  const user = await requireUser();
  if (!hasRole(user, role)) throw new HttpError(403, 'Not allowed');
  return user;
}

/** For learner pages: sign-in when signed out, the consent page while an under-16 waits for approval (Step 50). */
export async function requireActivePage(): Promise<CurrentUser> {
  const user = await getUser();
  if (!user) redirect('/login');
  if (user.consent !== 'ok') redirect('/consent');
  return user;
}

/** For pages: sign-in when signed out; a plain 404 otherwise, so learners don't learn the portal exists. */
export async function requireRolePage(role: PortalRole): Promise<CurrentUser> {
  const user = await getUser();
  if (!user) redirect('/login');
  if (!hasRole(user, role)) notFound();
  return user;
}
