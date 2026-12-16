// Item-bank upkeep (docs/ARCHITECTURE.md §4.22), the same as /api/cron/upkeep.
// Usage: npm run items:upkeep -w @alp/web [-- --apply] [--course <id>]
// A dry run (the default) writes nothing. Refills are queued for the running app.
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const args = process.argv.slice(2);
const i = args.indexOf('--course');
const { runItemUpkeep, formatUpkeep } = await import('../src/server/upkeep/service');
console.log(formatUpkeep(await runItemUpkeep({ apply: args.includes('--apply'), courseId: i >= 0 ? args[i + 1] : undefined })));
process.exit(0);
