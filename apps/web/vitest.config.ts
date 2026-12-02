import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      // 'server-only' throws outside React Server Components; unit tests import server modules directly.
      'server-only': path.resolve(import.meta.dirname, 'test/integration/server-only-stub.ts'),
    },
  },
  test: { include: ['src/**/*.test.ts'] },
});
