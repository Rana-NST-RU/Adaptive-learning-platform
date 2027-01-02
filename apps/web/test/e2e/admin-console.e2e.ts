// The admin console in a real browser (Step 56): the run log and an audited
// trace, re-queueing a failed job, switching a flag (and back), usage,
// courses, an eval's history (its drift alert, chart and acceptance), and a
// browser error reaching Monitoring, where it is resolved (Phase J observability),
// and the Analytics page (Phase J product analytics).
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('an admin opens a run, re-queues a failed job and switches a flag', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const stamp = Date.now();
  const agent = `e2e-agent-${stamp}`;
  const suite = `e2e-${stamp}`;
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

    const drift = { kind: 'drift', metric: 'Right answers', message: 'Right answers: 70.0%, usually 95.0% (allowed change 5.0%)', baseline: 0.95, margin: 0.05 };
    for (const [i, value] of [0.95, 0.96, 0.95, 0.7].entries()) {
      const at = new Date(stamp - (4 - i) * 86_400_000).toISOString();
      const metrics = [
        { name: 'Right answers', value, threshold: ['>=', 0.5], format: 'pct', pass: true },
        { name: 'Spend', value: 0.02 * (i + 1), format: 'usd', pass: null },
      ];
      await sql`insert into eval_runs (suite, setup, started_at, finished_at, commit, engine, models, config, metrics, detail, alerts)
        values (${suite}, '{}', ${at}, ${at}, 'abc1234def', '1.test', ${sql.json(['openai/gpt-oss-120b'])}, '{}', ${sql.json(metrics)},
          ${sql.json({ tables: [], failures: [], notes: [] })}, ${sql.json(value < 0.9 ? [drift] : [])})`;
    }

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
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('e2e browser boom');
      });
    });
    await expect.poll(async () => (await sql`select count(*)::int as n from app_errors where message = 'e2e browser boom'`)[0]!.n).toBe(1);
    await page.getByRole('navigation', { name: 'Admin console' }).getByRole('link', { name: 'Monitoring' }).click();
    await expect(page.getByTestId('spend')).toContainText('This month (UTC)');
    const boom = page.getByTestId('errors').getByRole('listitem').filter({ hasText: 'e2e browser boom' });
    await expect(boom).toContainText('Browser · /admin/usage · 1×');
    await boom.getByRole('button', { name: 'Resolve' }).click();
    await expect(page.getByRole('main').getByText('e2e browser boom')).toHaveCount(0); // the dev overlay lists it too
    await page.getByRole('link', { name: 'Resolved' }).click();
    await expect(page.getByTestId('errors')).toContainText('e2e browser boom');
    // Analytics (Phase J): the funnel from stored records; this run's sign-ups are in it.
    await page.getByRole('navigation', { name: 'Admin console' }).getByRole('link', { name: 'Analytics' }).click();
    await expect(page.getByTestId('funnel')).toContainText('Answered a first question');
    await page.getByRole('link', { name: 'Last 365 days' }).click();
    await expect(page).toHaveURL(/days=365/);
    await expect(page.getByTestId('weeks')).toBeVisible();
    await page.goto('/admin/courses');
    await expect(page.getByTestId('admin-courses')).toContainText('Probability Foundations');
    await page.goto('/admin/evals');
    await expect(page.getByTestId('eval-alerts')).toContainText('Right answers: 70.0%, usually 95.0%');
    await page.getByTestId('eval-reports').getByRole('link', { name: suite }).click();
    await expect(page.getByRole('heading', { name: suite })).toBeVisible();
    const chart = page.getByRole('img', { name: /^Right answers: 4 runs, latest 70\.0%, gate at least 50\.0%$/ });
    await chart.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('status')).toContainText('95.0%');
    await expect(page.getByTestId('eval-runs')).toContainText('abc1234');
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/evals.png`, fullPage: true });
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Accept as the new normal' }).click();
    await expect(page.getByTestId('eval-alerts')).toHaveCount(0);
    await expect(page.getByTestId('eval-runs')).toContainText('level accepted');
  } finally {
    await sql`delete from feature_flags`;
    await sql`delete from jobs where kind = 'e2e_job'`;
    await sql`delete from eval_runs where suite = ${suite}`;
    await sql`delete from app_errors where message = 'e2e browser boom'`;
    await sql`delete from agent_runs where agent = ${agent}`; // the runner fails on runs that used tokens
    await sql.end();
  }
});
