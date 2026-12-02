// Integration tests: real Postgres, real migrations, real service code.
// Each run creates a throwaway database, migrates and seeds it, and drops it
// afterwards (test/throwaway-db.ts). Unit tests (vitest.config.ts)
// stay database-free.
//
//   npm run test:integration -w @alp/web
//   TEST_DATABASE_URL=postgres://user:pass@host:5432/postgres   server to use (default: the server in DATABASE_URL); see test/throwaway-db.ts
//   KEEP_TEST_DB=1                                              keep the database for inspection
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      // 'server-only' throws outside React Server Components; tests call server code directly.
      'server-only': path.resolve(import.meta.dirname, 'test/integration/server-only-stub.ts'),
    },
  },
  test: {
    include: ['test/integration/**/*.test.ts'],
    globalSetup: ['test/integration/global-setup.ts'],
    setupFiles: ['test/integration/setup.ts'],
    // One database per run, shared by all files; run files one at a time so
    // course-wide state (e.g. the calibrated learning step) is predictable.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
