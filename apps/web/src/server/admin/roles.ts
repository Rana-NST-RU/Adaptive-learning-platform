// Who has which role, and changing it (Step 49). The portal can only move
// people between learner and teacher; making an admin needs shell access to
// the server (scripts/set-role.ts), so a stolen admin session can't mint more
// admins, and nobody can lock out the last admin from the browser.
// Every change is recorded in role_changes, in the same transaction.

import 'server-only';
import { asc, eq, ilike, or } from 'drizzle-orm';
import { db, schema } from '../db';
import { HttpError, type CurrentUser } from '../auth';
import type { Role } from '../access';
import { ageAt, STAFF_AGE } from '../privacy/age';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
}

/** Users for the admin page, filtered by name or email, at most `limit`. */
export async function listUsers(query = '', limit = 50): Promise<UserRow[]> {
  const q = query.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  return db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, role: schema.users.role, createdAt: schema.users.createdAt })
    .from(schema.users)
    .where(q ? or(ilike(schema.users.email, `%${q}%`), ilike(schema.users.name, `%${q}%`)) : undefined)
    .orderBy(asc(schema.users.email))
    .limit(limit);
}

type Change = { via: 'portal'; actor: CurrentUser } | { via: 'cli' };

/**
 * Set a user's role. From the portal: the actor must be an admin, the new role
 * learner or teacher, and the target neither the actor nor an admin.
 */
export async function setRole(userId: string, toRole: Role, change: Change) {
  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(schema.users).where(eq(schema.users.id, userId)).for('update');
    if (!target) throw new HttpError(404, 'No such user');
    if (change.via === 'portal') {
      if (change.actor.role !== 'admin') throw new HttpError(403, 'Not allowed');
      if (toRole === 'admin') throw new HttpError(403, 'Admins are made from the server command line');
      if (target.id === change.actor.id) throw new HttpError(403, 'You can’t change your own role');
      if (target.role === 'admin') throw new HttpError(403, 'Admin roles are changed from the server command line');
      // Phase J (soft gate): staff must have proved their email address.
      if (toRole === 'teacher' && target.role !== 'teacher' && !target.emailVerifiedAt)
        throw new HttpError(409, `${target.name} hasn’t confirmed their email address yet`);
    }
    // Teachers and admins see other people's data, so they must be adults (Step 50). Unknown ages (older accounts) are allowed.
    const age = ageAt(target, new Date());
    if (toRole !== 'learner' && age !== null && age < STAFF_AGE) throw new HttpError(403, `Teachers and admins must be ${STAFF_AGE} or over`);
    if (target.role === toRole) return { id: target.id, role: toRole, changed: false };
    await tx.update(schema.users).set({ role: toRole }).where(eq(schema.users.id, target.id));
    await tx.insert(schema.roleChanges).values({
      userId: target.id,
      fromRole: target.role,
      toRole,
      changedBy: change.via === 'portal' ? change.actor.id : null,
      via: change.via,
    });
    return { id: target.id, role: toRole, changed: true };
  });
}
