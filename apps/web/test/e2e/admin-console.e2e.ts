// The admin console in a real browser (Step 56): the run log and an audited
// trace, re-queueing a failed job, switching a flag (and back), usage,
// courses and eval reports.
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('an admin opens a run, re-queues a failed job and switches a flag', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const stamp = Date.now();
  const agent = `e2e-agent-${stamp}`;
  try {
    const email = `admin-${stamp}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Name').fill('Console Cleo');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Birth month').selectOption({ label: 'March' });
    await page.getByLabel('Birth year').fill('1990');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    await sql`update users set role = 'admin' where email = ${email}`;
    await sql`insert into agent_runs (agent, trigger, status, model, input, error, input_tokens, output_tokens)
      values (${agent}, 'e2e', 'failed', 'openai/gpt-oss-120b', ${sql.json({ message: 'what the learner wrote' })}, 'e2e boom', 1200, 300)`;
    await sql`insert into jobs (kind, payload, dedupe_key, status, attempts, error) values ('e2e_job', '{}', ${`e2e:${stamp}`}, 'failed', 3, 'e2e job broke')`;

    await page.goto(`/admin/runs?agent=${agent}`);
    await expect(page.getByTestId('run-log')).toContainText('e2e boom');
    await expect(page.getByTestId('run-log')).not.toContainText('what the learner wrote');
    await page.getByTestId('run-log').getByRole('link', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { name: `${agent}: failed` })).toBeVisible();
    await expect(page.getByText('what the learner wrote')).toBeVisible();

    await page.getByRole('navigation', { name: 'Admin console' }).getByRole('link', { name: 'Jobs' }).click();
    await expect(page.getByTestId('failed-jobs')).toContainText('e2e job broke');
    await page.getByRole('button', { name: 'Re-queue e2e_job job' }).click();
    await expect(page.getByText('e2e job broke')).toHaveCount(0);

    await page.goto('/admin/flags');
    page.once('dialog', (d) => void d.accept());
    await page.getByLabel('Reminder emails').selectOption('off');
    await expect(page.getByTestId('admin-log')).toContainText('set reminders from on to off');
    await expect(page.getByTestId('admin-log')).toContainText(`opened a ${agent} run`);
    await expect(page.getByTestId('admin-log')).toContainText('re-queued a e2e_job job');
    page.once('dialog', (d) => void d.accept());
    await page.getByLabel('Reminder emails').selectOption('on');
    await expect(page.getByTestId('admin-log')).toContainText('set reminders from off to on');

    await page.goto('/admin/usage');
    await expect(page.getByTestId('usage-agents')).toContainText(agent);
    await page.goto('/admin/courses');
    await expect(page.getByTestId('admin-courses')).toContainText('Probability Foundations');
    await page.goto('/admin/evals');
    await expect(page.getByTestId('eval-reports')).toContainText('guards');
  } finally {
    await sql`delete from feature_flags`;
    await sql`delete from jobs where kind = 'e2e_job'`;
    await sql`delete from agent_runs where agent = ${agent}`; // the runner fails on runs that used tokens
    await sql.end();
  }
});
