// Fill a staging database with demo data (docs/RELEASING.md): the seed courses,
// one account per role, a class and learners with some practice. Run it from a
// checkout with DATABASE_URL pointing at staging and the demo password in
// STAGING_PASSWORD (12+ characters; share it only with testers). It refuses a
// database that has accounts other than the demo ones.
// Usage: DATABASE_URL=... STAGING_PASSWORD=... npm run db:seed:staging -w @alp/web
import { createRequire } from 'node:module';
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

// The learner and class code it reuses is guarded by 'server-only', which throws outside Next.js (the
// react-server condition other scripts use breaks on auth.ts's Next imports instead). Stand it in, as the
// integration tests do.
const require = createRequire(import.meta.url);
require.cache[require.resolve('server-only')] = { exports: {} } as NodeJS.Module;

const { seedStaging, DEMO_ACCOUNTS } = await import('../src/server/db/seed/staging');
try {
  const r = await seedStaging({ password: process.env.STAGING_PASSWORD ?? '' });
  if (r.coursesSeeded.length) console.log(`Seeded courses: ${r.coursesSeeded.join(', ')}`);
  console.log(`Demo accounts (password from STAGING_PASSWORD): ${DEMO_ACCOUNTS.map((a) => `${a.email} (${a.role})`).join(', ')}`);
  for (const [email, n] of Object.entries(r.answered)) console.log(`${email}: ${n ? `answered ${n} questions` : 'already had practice, left as it was'}`);
  console.log(`Demo class join code: ${r.classCode}`);
  process.exit(0);
} catch (e) {
  console.error(`[staging] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
