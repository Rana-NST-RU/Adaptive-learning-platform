// Classes in a real browser (Step 51): a teacher opens a class, an 11-year-old
// signs up, joins it with the code from the waiting page, and is in the class's
// course once the teacher confirms them; the teacher sets them a focus and leaves a note
// (Step 55). Then the child leaves, which pauses the account again.
import { expect, test, type Page } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

async function register(page: Page, name: string, age: number) {
  const email = `${name.split(' ')[0]!.toLowerCase()}-${Date.now()}@example.test`;
  const year = new Date().getUTCFullYear() - age;
  await page.context().clearCookies();
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('Birth month').selectOption({ label: 'January' });
  await page.getByLabel('Birth year').fill(String(new Date().getUTCMonth() === 0 ? year - 1 : year));
  await page.getByRole('button', { name: 'Create account' }).click();
  return email;
}
async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

test('an under-13 joins a class and starts once the teacher confirms them', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const teacher = await register(page, 'Tara Teacher', 35);
    await expect(page).toHaveURL(/\/onboarding$/);
    await sql`update users set role = 'teacher' where email = ${teacher}`;

    await page.goto('/teach');
    await page.getByLabel('Class name').fill('Year 6 Probability');
    await page.getByLabel('Course').selectOption({ label: 'Probability Foundations' });
    await page.getByRole('button', { name: 'Open class' }).click();
    await expect(page.getByText(/Class opened\. Its join code is/)).toBeVisible();
    await page.getByRole('link', { name: 'Year 6 Probability' }).click();
    const code = (await page.getByTestId('join-code').textContent())!;
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const child = await register(page, 'Robin Small', 11);
    await expect(page).toHaveURL(/\/consent$/);
    await page.getByLabel('Class code from your teacher').fill(code.toLowerCase());
    await expect(page.getByText('your tutor chats', { exact: false })).toBeVisible(); // what the teacher won't see
    await expect(page.getByRole('button', { name: 'Join class' })).toBeDisabled();
    await page.getByLabel('I understand what my teacher will see').check();
    await page.getByRole('button', { name: 'Join class' }).click();
    await expect(page.getByText('You asked to join Year 6 Probability. Your teacher needs to confirm you.')).toBeVisible();
    await expect(page.getByTestId('waiting-classes')).toContainText('Year 6 Probability');
    await page.goto('/learn');
    await expect(page).toHaveURL(/\/consent$/); // still waiting

    await signIn(page, teacher);
    await page.goto('/teach');
    await expect(page.getByText(/0 learners, 1 waiting/)).toBeVisible();
    await page.getByRole('link', { name: 'Year 6 Probability' }).click();
    await page.getByRole('button', { name: 'Confirm Robin Small' }).click();
    await expect(page.getByRole('heading', { name: 'Learners (1)' })).toBeVisible();
    // Step 52: the class's progress, and the drill-down.
    await expect(page.getByTestId('progress-grid')).toContainText('Sample spaces');
    await expect(page.getByTestId('needs-look')).toContainText('Robin Small: hasn’t started');
    await page.getByTestId('progress-grid').getByRole('link', { name: 'Robin Small' }).click();
    await expect(page.getByRole('heading', { name: 'Robin Small' })).toBeVisible();
    await expect(page.getByText(/Mastered 0 of 8 · placement in progress/)).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Bayes’ rule' })).toBeVisible();
    // Step 55: a focus for this learner and a note for the Tutor and Coach.
    await page.getByRole('checkbox', { name: 'Sample spaces' }).check();
    await page.getByRole('button', { name: 'Set focus for this learner' }).click();
    await expect(page.getByText('Focus set.')).toBeVisible();
    await page.getByLabel('Note for the Tutor and Coach').fill('Prefers worked examples.');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('Note saved. The Tutor and Coach will see it.')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('teacher-actions')).toContainText('Focus set: Sample spaces');

    await signIn(page, child);
    await expect(page).toHaveURL(/\/learn$/); // confirming enrolled them in the class's course
    await expect(page.getByRole('img', { name: 'Concept map with mastery' })).toContainText('Sample spaces');
    await expect(page.getByTestId('teacher-focus')).toContainText('Sample spaces');
    await page.goto('/account');
    await expect(page.getByTestId('memory-note').filter({ hasText: 'Prefers worked examples.' })).toContainText('From your teacher');
    await page.goto('/classes');
    await expect(page.getByText('Year 6 Probability')).toBeVisible();
    page.once('dialog', (d) => {
      expect(d.message()).toContain('your account will pause');
      void d.accept();
    });
    await page.getByRole('button', { name: 'Leave Year 6 Probability' }).click();
    await expect(page).toHaveURL(/\/consent$/); // the school's approval ended with the class
  } finally {
    await sql.end();
  }
});
