// Recompute learners computed under an older engine (docs/ARCHITECTURE.md §4.21).
// Usage: npm run engine:migrate -w @alp/web [-- --apply | --adopt] [--user <id>] [--course <id>] [--json]
// A dry run (the default) writes nothing and prints what would change.
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const args = process.argv.slice(2);
const value = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
if (args.includes('--apply') && args.includes('--adopt')) {
  console.error('Choose one of --apply and --adopt.');
  process.exit(1);
}
const mode = args.includes('--apply') ? 'apply' : args.includes('--adopt') ? 'adopt' : 'dry-run';

const { migrateEngine, formatReport } = await import('../src/server/learner/migrate');
const report = await migrateEngine({ mode, userId: value('--user'), courseId: value('--course') });
console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report));
process.exit(report.busy ? 2 : 0);
