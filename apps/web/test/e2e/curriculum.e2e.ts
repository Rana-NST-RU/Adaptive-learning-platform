// The course editor in a real browser (Step 54): a teacher's own draft course
// can't be used for a class; the teacher renames a concept, is stopped from
// making a prerequisite loop, reorders, publishes, and then opens a class on it.
// Then (Phase I) they approve the Author's question from their review queue.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';

const PASSWORD = 'correct-horse-battery';

test('a teacher edits and publishes their course, then opens a class on it', async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const email = `ted-${Date.now()}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Name').fill('Ted Teacher');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Birth month').selectOption({ label: 'May' });
    await page.getByLabel('Birth year').fill('1980');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);

    const title = `Fractions ${randomUUID().slice(0, 6)}`;
    const [t] = await sql<{ id: string }[]>`update users set role = 'teacher' where email = ${email} returning id`;
    const [c] = await sql<
      { id: string }[]
    >`insert into courses (slug, title, description, owner_id, source) values (${`e2e-${randomUUID()}`}, ${title}, 'x', ${t!.id}, 'agent') returning id`;
    const ids: string[] = [];
    for (const [i, name] of ['Halves', 'Quarters', 'Adding fractions'].entries()) {
      const [row] = await sql<
        { id: string }[]
      >`insert into concepts (course_id, slug, name, summary, order_index) values (${c!.id}, ${`c${i}`}, ${name}, ${`About ${name}.`}, ${i}) returning id`;
      ids.push(row!.id);
    }
    await sql`insert into concept_edges (course_id, from_concept, to_concept) values (${c!.id}, ${ids[0]!}, ${ids[1]!}), (${c!.id}, ${ids[1]!}, ${ids[2]!})`;

    await page.goto('/teach');
    await expect(page.getByLabel('Course')).not.toContainText(title); // a draft can't be used for a class yet
    await page.getByRole('link', { name: title }).click();
    await expect(page.getByTestId('publish-state')).toContainText('Draft');

    const halves = page.getByTestId('concept-Halves');
    await halves.locator('summary').click();
    await halves.getByLabel('Add a prerequisite to Halves').selectOption({ label: 'Adding fractions' });
    await halves.getByRole('button', { name: 'Add' }).click();
    await expect(halves.getByRole('status')).toHaveText('That would make a loop of prerequisites');

    await halves.getByLabel('Name of Halves').fill('One half');
    await halves.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByTestId('concept-One half')).toBeVisible();

    await page.getByRole('button', { name: 'Move Quarters down' }).click();
    await expect(page.getByRole('status').first()).toContainText('“Quarters” must come before “Adding fractions”');

    await page.getByRole('button', { name: 'Publish for classes' }).click();
    await expect(page.getByTestId('publish-state')).toContainText('Published');
    await expect(page.getByText('Ted Teacher published the course')).toBeVisible();
    await expect(page.getByText('Ted Teacher renamed a concept')).toBeVisible();

    await page.goto('/teach');
    await page.getByLabel('Class name').fill('Fractions group');
    await page.getByLabel('Course').selectOption({ label: title });
    await page.getByRole('button', { name: 'Open class' }).click();
    await expect(page.getByText(/Class opened\. Its join code is/)).toBeVisible();

    // The review queue shows the Author's unreviewed question in the teacher's own course.
    const stem = `What is one half of 8? (${title})`;
    const options = [
      { id: 'a', text: 'Four', misconceptionId: null, feedback: 'Yes: 8 ÷ 2.' },
      { id: 'b', text: 'Two', misconceptionId: null, feedback: 'That is a quarter.' },
      { id: 'c', text: 'Sixteen', misconceptionId: null, feedback: 'That doubles it.' },
      { id: 'd', text: 'Six', misconceptionId: null, feedback: 'That takes away 2.' },
    ];
    await sql`insert into items (concept_id, format, stem, options, answer, explanation, hints, source, verifier_notes)
      values (${ids[0]!}, 'mcq', ${stem}, ${sql.json(options)}, 'a', 'Half of 8 is 8 ÷ 2 = 4.', ${sql.json(['Split 8 into two equal groups.'])}, 'agent', 'ACCEPTED: blind solve matched key')`;
    await page.goto('/teach/review');
    await page.getByTestId('review-queue').getByRole('link', { name: stem }).click();
    await expect(page.getByRole('heading', { name: 'Review a question' })).toBeVisible();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(page.getByText(/^approve by Ted Teacher/)).toBeVisible();
    await page.goto('/teach/review');
    await expect(page.getByRole('link', { name: stem })).toHaveCount(0);
  } finally {
    await sql.end();
  }
});
