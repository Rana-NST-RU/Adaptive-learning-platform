// Seed the database with the DSA Foundations course. Idempotent: re-running
// replaces the seed course (and its seed items) but keeps learner data for
// other courses. Usage: npm run db:seed
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const { db } = await import('../src/server/db/index');
const { seedDsaCourse } = await import('../src/server/db/seed/load');

const r = await seedDsaCourse(db);
console.log(`Seeded "${r.title}": ${r.concepts} concepts, ${r.edges} prerequisite edges, ${r.items} items.`);

process.exit(0);
