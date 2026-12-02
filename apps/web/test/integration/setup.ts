// Runs in each test worker before the test file is imported: point the app's
// database module at the throwaway database, and close its pool at the end.
import { afterAll, inject } from 'vitest';

process.env.DATABASE_URL = inject('databaseUrl');

afterAll(async () => {
  await globalThis.__alpSql?.end({ timeout: 5 });
  globalThis.__alpSql = undefined;
});
