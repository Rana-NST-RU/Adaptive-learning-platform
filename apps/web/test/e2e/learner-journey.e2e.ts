// A learner's first visit in a real browser: registration → onboarding →
// placement → practice → session end, plus sign-in and a phone-width check.
// No model keys are set (test/e2e/run.ts), so this is the app without agents.
import { expect, test, type Page } from '@playwright/test';

/** Console errors, uncaught exceptions and HTTP errors seen by the page. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`page: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.request().method()} ${r.url()}`));
  return errors;
}

const PASSWORD = 'correct-horse-battery';

/** Registers, onboards at the given familiarity with the ready-made course, and starts a session. */
async function startAsNewLearner(page: Page, name: string, level: string): Promise<string> {
  const email = `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}@example.test`;
  await page.goto('/register');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByRole('button', { name: level, exact: true }).click();
  await expect(page.getByRole('radio')).toBeChecked(); // the ready-made course is preselected
  await page.getByRole('button', { name: 'Start learning' }).click();

  await expect(page).toHaveURL(/\/learn$/);
  await page.getByRole('button', { name: 'Start session' }).click();
  await expect(page).toHaveURL(/\/learn\/session\//);
  return email;
}

/** Answers whatever question is showing (first option, or a typed guess), through a lesson card if one comes first. */
async function answerQuestion(page: Page) {
  const tryQuestion = page.getByRole('button', { name: 'Try a question' });
  const option = page.locator('button[data-option]').first();
  const typed = page.getByPlaceholder('Type your answer');
  await expect(tryQuestion.or(option).or(typed)).toBeVisible();
  // In dev, React runs the first load twice and the second skips the lesson it has marked seen, so the card can vanish under the click.
  if (await tryQuestion.isVisible()) await tryQuestion.click({ timeout: 5_000 }).catch(() => {});
  await expect(option.or(typed)).toBeVisible();

  if (await typed.isVisible()) await typed.fill('not sure');
  else await option.click();

  const check = page.getByRole('button', { name: 'Check answer' });
  if (await check.isVisible()) await check.click();
  else await page.getByText('How sure are you?').locator('..').getByRole('button').first().click(); // the confidence buttons submit
}

const placementChip = (page: Page, n: number) => page.getByText(new RegExp(`^Placement ${n} / \\d+$`));

test('placement, then practice: probes stay out of the session summary', async ({ page }) => {
  const errors = watchErrors(page);
  await startAsNewLearner(page, 'Comfortable Casey', 'Comfortable');

  await expect(placementChip(page, 1)).toBeVisible();
  await expect(page.getByText('Finding your starting point.')).toBeVisible();
  const stop = page.getByRole('button', { name: 'Stop here and start practising' });
  await expect(stop).toBeHidden(); // offered from the second probe on

  await answerQuestion(page);
  await expect(placementChip(page, 2)).toBeVisible();
  // Probes give no hints and ask no confidence.
  await expect(page.getByRole('button', { name: 'Need a nudge?' })).toBeHidden();
  await expect(page.getByText('How sure are you?')).toBeHidden();
  await answerQuestion(page);
  await expect(placementChip(page, 3)).toBeVisible();
  await stop.click();

  await expect(page.getByRole('heading', { name: 'Your starting point is set' })).toBeVisible();
  await page.getByRole('button', { name: 'Start practising' }).click();

  await answerQuestion(page);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  await expect(page.getByText(/^1 questions · [01] correct · \d+ min$/)).toBeVisible(); // the 2 probes are not counted (Step 37)
  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Your knowledge map' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('a brand-new learner skips placement, practises, sees today’s goal, turns on reminders, and signs back in', async ({ page }) => {
  const errors = watchErrors(page);
  const email = await startAsNewLearner(page, 'Brand New Bo', 'Brand new');

  await answerQuestion(page);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  await expect(page.getByText(/^Placement /)).toBeHidden();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await answerQuestion(page);
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End', exact: true }).click();

  await expect(page.getByText(/^2 questions · [012] correct · \d+ min$/)).toBeVisible();
  await page.getByRole('link', { name: 'Back to dashboard' }).click();

  // Today's goal and the streak (Step 46): onboarding's 20 minutes, one practice day so far; the goal can be changed here.
  await expect(page.getByTestId('goal-progress')).toHaveText(/^\d+ of 20 min$/);
  await expect(page.getByTestId('streak')).toHaveText('1-day streak');
  const goalSaved = page.waitForResponse((r) => r.url().endsWith('/api/profile') && r.request().method() === 'PUT' && r.ok());
  await page.getByRole('group', { name: 'Daily goal' }).getByRole('button', { name: '10 min' }).click();
  await goalSaved;
  await expect(page.getByTestId('goal-progress')).toHaveText(/^\d+ of 10 min$/);

  // Review reminders are opt-in (Step 45): off by default, and turning them on survives a reload.
  const reminders = page.getByTestId('reminder-toggle');
  await expect(reminders).not.toBeChecked();
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/profile') && r.request().method() === 'PUT' && r.ok());
  await reminders.check();
  await saved;
  await page.reload();
  await expect(page.getByTestId('reminder-toggle')).toBeChecked();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /^Welcome back, Brand$/ })).toBeVisible();

  expect(errors).toEqual([]);
});

test('on a phone, the session header fits on one line', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await startAsNewLearner(page, 'Phone Pat', 'Strong');

  const chip = placementChip(page, 1);
  const end = page.getByRole('button', { name: 'End', exact: true });
  await expect(chip).toBeVisible();
  const [a, b] = [await chip.boundingBox(), await end.boundingBox()];
  expect(Math.abs(a!.y + a!.height / 2 - (b!.y + b!.height / 2))).toBeLessThan(8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  expect(errors).toEqual([]);
});
