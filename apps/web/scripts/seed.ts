// Seed the database with the DSA Foundations and Probability Foundations
// courses. Idempotent: re-running replaces each seed course (and its seed items) but keeps learner data for
// other courses. Usage: npm run db:seed
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const { db } = await import('../src/server/db/index');
const { seedDsaCourse, seedProbabilityCourse } = await import('../src/server/db/seed/load');

for (const seed of [seedDsaCourse, seedProbabilityCourse]) {
  const r = await seed(db);
  console.log(`Seeded "${r.title}": ${r.concepts} concepts, ${r.edges} prerequisite edges, ${r.items} items.`);
}

process.exit(0);
