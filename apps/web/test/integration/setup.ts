// Runs in each test worker before the test file is imported: point the app's
// database module at the throwaway database, and close its pool at the end.
import { afterAll, inject } from 'vitest';

process.env.DATABASE_URL = inject('databaseUrl');

// Never reach a real LLM or search API from tests. .env.local may hold a key; with
// one, every session start would queue a paid Director run. Agent tests point
// the SDK at the fake (test/integration/fake-claude.ts) and set a dummy key.
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ALP_AGENTS', 'ALP_MODEL', 'ALP_DAILY_TOKEN_BUDGET', 'ALP_WEB_SEARCH', 'VOYAGE_API_KEY', 'RESEND_API_KEY', 'MAIL_FROM', 'CRON_SECRET']) {
  delete process.env[k];
}
// Other providers and services too: Groq would otherwise be preferred over the fake Claude.
for (const k of Object.keys(process.env)) if (/^(ALP_MODEL_|ALP_PROVIDER|GROQ_|TAVILY_)/.test(k)) delete process.env[k];

afterAll(async () => {
  await globalThis.__alpSql?.end({ timeout: 5 });
  globalThis.__alpSql = undefined;
});
