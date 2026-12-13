// Question review in a real browser (Step 53): an admin writes a question for
// a ready-made concept, is told what the Author's checks found, fixes it, edits
// it, and retires it; the history records each step.
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('an admin writes, edits and retires a question', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const email = `rae-${Date.now()}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Name').fill('Rae Reviewer');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Birth month').selectOption({ label: 'March' });
    await page.getByLabel('Birth year').fill('1985');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);
    await sql`update users set role = 'admin' where email = ${email}`;

    await page.goto('/teach/review');
    await expect(page.getByRole('heading', { name: 'Question review' })).toBeVisible();
    await page.getByLabel('Concept').selectOption({ label: 'Probability Foundations · Counting: permutations & combinations' });
    await page.getByRole('button', { name: 'Write a question' }).click();
    await expect(page.getByRole('heading', { name: 'Write a question' })).toBeVisible();

    await page.getByLabel('Question').fill('A café offers 3 drinks and 4 cakes. How many drink-and-cake pairs can you order?');
    const answers = ['Twelve pairs', 'Seven pairs', 'Thirteen pairs', 'Four pairs'];
    for (const [i, text] of answers.entries()) {
      await page.getByLabel(`Option ${i + 1}`, { exact: true }).fill(text);
      await page.getByLabel(`Option ${i + 1} feedback`).fill(i === 0 ? 'Yes: 3 × 4.' : 'Not quite: pair each drink with each cake.');
    }
    await page.getByLabel('Explanation').fill('Each of the 3 drinks pairs with each of the 4 cakes, so there are 3 × 4 = 12 pairs.');
    await page.getByLabel('Hint 1').fill('List the pairs for one drink first.');
    await page.getByLabel('Hint 2').fill('Every drink has the same number of cakes.');
    await page.getByRole('button', { name: 'Add question' }).click();
    await expect(page.getByRole('status')).toContainText('At least two distractors must be tagged'); // the Author's checks apply

    for (const i of [2, 3]) await page.getByLabel(`Option ${i} mix-up`).selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Add question' }).click();
    await expect(page.getByRole('heading', { name: 'Review a question' })).toBeVisible();
    await expect(page.getByTestId('item-status')).toHaveText('active');

    await page.getByLabel('Explanation').fill('Each of the 3 drinks pairs with each of the 4 cakes: 3 × 4 = 12 different orders.');
    await page.getByRole('button', { name: 'Save and approve' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved. Learners get this version now.');

    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Retire' }).click();
    await expect(page.getByTestId('item-status')).toHaveText('retired');
    await expect(page.getByText(/^retire by Rae Reviewer/)).toBeVisible();
    await expect(page.getByText(/^edit by Rae Reviewer/)).toBeVisible();
    await expect(page.getByText(/^create by Rae Reviewer/)).toBeVisible();
  } finally {
    await sql.end();
  }
});
