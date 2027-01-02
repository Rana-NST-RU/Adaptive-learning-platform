// Consent for under-16s in a real browser (Step 50): a 14-year-old signs up and
// lands on the waiting page, sends their parent the email, and once the parent
// approves on their link, the learner goes on to onboarding. The emailed token
// is stored only as a hash, so the test adds a request with a known token.
// Phase J privacy: the terms linked from sign-up, and correcting the name.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('a 14-year-old waits for a parent’s approval, then starts', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const email = `kit-${Date.now()}@example.test`;
    const year = new Date().getUTCFullYear() - 14;
    await page.goto('/register');
    await page.getByRole('link', { name: 'terms of service' }).click();
    await expect(page.getByRole('heading', { name: 'Terms of service' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Who we are and how to reach us' })).toBeVisible();
    await page.goBack();
    await page.getByLabel('Name').fill('Kit Young');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Birth month').selectOption({ label: 'January' });
    await page.getByLabel('Birth year').fill(String(new Date().getUTCMonth() === 0 ? year - 1 : year));
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/consent$/);
    await expect(page.getByRole('heading', { name: 'One more step, Kit' })).toBeVisible();
    await page.goto('/learn');
    await expect(page).toHaveURL(/\/consent$/); // practice stays closed
    expect((await page.request.get('/api/courses')).status()).toBe(403);

    await page.getByLabel('Your parent or guardian’s email').fill(`parent-${Date.now()}@example.test`);
    await page.getByRole('button', { name: 'Send approval email' }).click();
    await expect(page.getByText(/^Sent to p…@example\.test\./)).toBeVisible();

    const token = randomBytes(32).toString('base64url');
    const [kid] = await sql<{ id: string }[]>`select id from users where email = ${email}`;
    await sql`insert into consents (user_id, kind, parent_email, token_hash, expires_at, notice_version)
              values (${kid!.id}, 'parent', 'parent@example.test', ${createHash('sha256').update(token).digest('hex')}, now() + interval '14 days', 'test')`;

    await page.context().clearCookies();
    await page.goto(`/consent/parent?token=${encodeURIComponent(token)}`);
    await expect(page.getByRole('heading', { name: 'Approve Kit’s learning account' })).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByTestId('consent-status')).toHaveText('You have approved this account.');
    await expect(page.getByRole('button', { name: 'Withdraw approval' })).toBeVisible();

    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);

    await page.goto('/account');
    await expect(page.getByRole('heading', { name: 'Your data', exact: true })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toMatch(/^my-learning-data-\d{4}-\d{2}-\d{2}\.json$/);

    await page.getByLabel('Your name').fill('Kit Younger');
    await page.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByText('Name saved.')).toBeVisible();
    const [renamed] = await sql<{ name: string; terms_version: string | null }[]>`select name, terms_version from users where email = ${email}`;
    expect(renamed).toEqual({ name: 'Kit Younger', terms_version: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  } finally {
    await sql.end();
  }
});
