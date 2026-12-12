// End-to-end browser tests (Step 38): run them with `npm run test:e2e -w @alp/web`,
// which creates the throwaway database and blanks the model keys (test/e2e/run.ts).
import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;

if (!/\/alp_e2e_\w+$/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error('Run the browser tests with `npm run test:e2e -w @alp/web`: it creates a throwaway database and blanks the model keys.');
}

export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '**/*.e2e.ts',
  outputDir: 'test-results/e2e',
  // One dev server and one database: run learners one at a time.
  workers: 1,
  // The dev server compiles each page on its first visit.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    // Never reuse a server: it could be pointed at another database or have keys set.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
