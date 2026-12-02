// Runs in each test worker before the test file is imported: point the app's
// database module at the throwaway database, and close its pool at the end.
import { afterAll, inject } from 'vitest';

process.env.DATABASE_URL = inject('databaseUrl');

// Never reach the real Claude API from tests. .env.local may hold a key; with
// one, every session start would queue a paid Director run. Agent tests point
// the SDK at the fake (test/integration/fake-claude.ts) and set a dummy key.
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ALP_AGENTS', 'ALP_MODEL', 'ALP_DAILY_TOKEN_BUDGET', 'VOYAGE_API_KEY']) {
  delete process.env[k];
}
for (const k of Object.keys(process.env)) if (k.startsWith('ALP_MODEL_')) delete process.env[k];

afterAll(async () => {
  await globalThis.__alpSql?.end({ timeout: 5 });
  globalThis.__alpSql = undefined;
});
