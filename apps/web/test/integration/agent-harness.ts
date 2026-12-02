// Shared setup for agent integration tests: start the fake Claude, point the
// SDK at it with a dummy key, reset scripts per test, and after each test wait
// for background jobs and fail on unscripted calls.
//
// Defaults keep background events quiet: the Director keeps the current plan
// and the Item Author writes nothing. Tests override per agent with fake.on().

import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { FakeClaude } from './fake-claude';
import { jobsIdle } from './helpers';

export function useFakeClaude(): FakeClaude {
  const fake = new FakeClaude();

  beforeAll(async () => {
    process.env.ANTHROPIC_BASE_URL = await fake.start();
    process.env.ANTHROPIC_API_KEY = 'fake-key-for-tests';
  });
  afterAll(async () => {
    await jobsIdle();
    await fake.stop();
  });

  beforeEach(() => {
    fake.reset();
    fake.on('director', (r) => (r.turn === 0 ? { toolUse: [{ name: 'keep_current_plan', input: { reason: 'The engine is on track.' } }] } : { text: 'Done.' }));
    fake.on('author', () => ({ text: 'Nothing to add.' }));
  });
  afterEach(async () => {
    await jobsIdle();
    fake.assertNoStrays();
  });

  return fake;
}
