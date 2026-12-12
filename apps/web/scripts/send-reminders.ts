// Send due review reminders once (Step 45), the same run as the hourly cron
// route. Without RESEND_API_KEY and MAIL_FROM nothing is emailed: sends are
// logged only. Usage: npm run reminders -w @alp/web
import { config } from 'dotenv';
config({ path: '.env.local' });
config({ path: '.env' });

const { sendDueReminders } = await import('../src/server/reminders/send');
const { mailProvider } = await import('../src/server/reminders/mail');
console.log(`provider: ${mailProvider()}`);
console.log(JSON.stringify(await sendDueReminders(), null, 2));
process.exit(0);
