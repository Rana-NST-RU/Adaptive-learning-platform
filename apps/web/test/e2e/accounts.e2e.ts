// Accounts in a real browser (Phase J): confirming an email address from its
// link, "forgot your password" and choosing a new one, which signs out the
// other browser. Mail isn't sent in e2e, so the test stores a link token the
// way the server does (its SHA-256) and opens the link itself.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('a learner confirms their email, resets a forgotten password, and the old browser is signed out', async ({ page, browser }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const link = async (email: string, kind: 'verify' | 'reset') => {
    const token = randomBytes(32).toString('base64url');
    await sql`insert into email_tokens (user_id, kind, token_hash, expires_at)
      select id, ${kind}, ${createHash('sha256').update(token).digest('hex')}, now() + interval '1 hour' from users where email = ${email}`;
    return token;
  };
  try {
    const email = `una-${Date.now()}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Name').fill('Una User');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Birth month').selectOption({ label: 'June' });
    await page.getByLabel('Birth year').fill('1992');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);

    await page.goto('/account');
    await expect(page.getByTestId('security')).toContainText('not confirmed yet');
    await page.goto(`/verify-email?token=${await link(email, 'verify')}`);
    await page.getByRole('button', { name: 'Confirm my email' }).click();
    await expect(page.getByText('Thanks, your email address is confirmed.')).toBeVisible();
    await page.goto('/account');
    await expect(page.getByTestId('security')).toContainText(`${email} · confirmed`);

    // A second browser, signed in before the reset.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await otherPage.goto('/login');
    await otherPage.getByLabel('Email').fill(email);
    await otherPage.getByLabel('Password').fill(PASSWORD);
    await otherPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(otherPage).not.toHaveURL(/\/login$/);

    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot your password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await page.waitForLoadState('networkidle'); // typing before the page is live loses the text
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a link' }).click();
    await expect(page.getByRole('status')).toContainText('If that address has an account, we’ve emailed it a link.');

    await page.goto(`/reset-password?token=${await link(email, 'reset')}`);
    await page.getByLabel('New password').fill('a-brand-new-password');
    await page.getByRole('button', { name: 'Save and sign in' }).click();
    await expect(page).not.toHaveURL(/\/reset-password/);

    await otherPage.goto('/account');
    await expect(otherPage).toHaveURL(/\/login$/); // its session ended with the reset
    await other.close();

    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Wrong email or password')).toBeVisible();
    await page.getByLabel('Password').fill('a-brand-new-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).not.toHaveURL(/\/login$/);
  } finally {
    await sql.end();
  }
});
