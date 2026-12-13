// Run the daily data retention once (Step 50), the same as /api/cron/retention:
// deletes tutor chats older than 180 days, strips old agent-run inputs and
// outputs, and deletes under-16 accounts nobody approved within 30 days.
// Usage: npm run retention -w @alp/web
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const { runRetention } = await import('../src/server/privacy/retention');
console.log(JSON.stringify(await runRetention(), null, 2));
process.exit(0);
