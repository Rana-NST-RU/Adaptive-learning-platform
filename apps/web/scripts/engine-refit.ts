// Refit the engine's constants on this database's answers and judge them on
// held-out learners (docs/ARCHITECTURE.md §4.23). Read-only: it proposes, a
// person decides and edits the constants.
// Usage: npm run engine:refit -w @alp/web [-- --json]
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const { formatRefit, refit } = await import('@alp/engine');
const { refitLogs } = await import('../src/server/refit/logs');
const results = refit(await refitLogs());
console.log(process.argv.includes('--json') ? JSON.stringify(results, null, 2) : formatRefit(results));
process.exit(0);
