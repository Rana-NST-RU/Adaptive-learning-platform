// Set a user's role from the server's shell (Step 49). This is the only way to
// make an admin, including the first one; the admin page can only move people
// between learner and teacher. Recorded in role_changes with via 'cli'.
// Usage: npm run user:role -w @alp/web -- <email> <learner|teacher|admin>
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const [email, role] = process.argv.slice(2);
const ROLES = ['learner', 'teacher', 'admin'] as const;
if (!email || !ROLES.includes(role as (typeof ROLES)[number])) {
  console.error('Usage: npm run user:role -w @alp/web -- <email> <learner|teacher|admin>');
  process.exit(2);
}

const { db, schema } = await import('../src/server/db/index');
const { eq } = await import('drizzle-orm');
const { setRole } = await import('../src/server/admin/roles');

const user = await db.query.users.findFirst({ where: eq(schema.users.email, email.trim().toLowerCase()) });
if (!user) {
  console.error(`No user with the email ${email}. They need to register first.`);
  process.exit(1);
}
const r = await setRole(user.id, role as (typeof ROLES)[number], { via: 'cli' });
console.log(r.changed ? `${user.email}: ${user.role} → ${r.role}` : `${user.email} is already ${r.role}`);
process.exit(0);
