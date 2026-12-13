// Roles in a real browser (Step 49): a learner can't see the portal, an admin
// (made directly in the database, as the CLI does) promotes them to teacher
// from the admin page, and the teacher's page then opens for them.
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

async function register(page: Page, name: string): Promise<string> {
  const email = `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}@example.test`;
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Birth month').selectOption({ label: 'March' });
  await page.getByLabel('Birth year').fill('1990');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  return email;
}

test('an admin promotes a learner to teacher; until then the portal is a 404 for them', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const tess = await register(page, 'Teacher Tess');
    expect((await page.goto('/admin'))!.status()).toBe(404);
    expect((await page.goto('/teach'))!.status()).toBe(404);
    expect((await page.request.get('/api/admin/users')).status()).toBe(403);

    await page.context().clearCookies();
    const ada = await register(page, 'Admin Ada');
    await sql`update users set role = 'admin' where email = ${ada}`;
    await sql`update users set email_verified_at = now() where email = ${tess}`; // only confirmed addresses can become teachers (Phase J)

    await page.goto(`/admin?q=${encodeURIComponent(tess)}`);
    await expect(page.getByRole('heading', { name: 'Users and roles' })).toBeVisible();
    await expect(page.getByTestId(`role-${tess}`)).toHaveText('learner');
    await page.getByRole('button', { name: 'Make Teacher Tess a teacher' }).click();
    await expect(page.getByTestId(`role-${tess}`)).toHaveText('teacher');
    await expect(page.getByRole('button', { name: 'Make Teacher Tess a learner' })).toBeVisible();

    await page.context().clearCookies();
    await page.goto('/login');
    await page.getByLabel('Email').fill(tess);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).not.toHaveURL(/\/login$/);
    expect((await page.goto('/teach'))!.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Teaching' })).toBeVisible();
    await expect(page.getByText('You haven’t built a course yet.')).toBeVisible();
    expect((await page.goto('/admin'))!.status()).toBe(404);
  } finally {
    await sql.end();
  }
});
