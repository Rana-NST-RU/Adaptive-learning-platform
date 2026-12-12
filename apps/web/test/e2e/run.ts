// End-to-end browser tests (Step 38). Creates a throwaway database (migrated
// and seeded, see test/throwaway-db.ts), runs Playwright against `next dev`
// on :3100 with every model key blanked, then drops the database. Fails if any
// agent spent a token, so a run can never cost money.
//
//   npm run test:e2e -w @alp/web                 all specs
//   npm run test:e2e -w @alp/web -- --headed     extra arguments go to `playwright test`
//   TEST_DATABASE_URL / KEEP_TEST_DB=1           as for the integration tests

import { spawnSync } from 'node:child_process';
import postgres from 'postgres';
import { createThrowawayDb } from '../throwaway-db';

const tdb = await createThrowawayDb('alp_e2e');
let code = 1;
try {
  const env = {
    ...process.env,
    DATABASE_URL: tdb.url,
    AUTH_SECRET: 'e2e-only-secret-not-for-real-sessions',
    // Blank, not unset: Next.js does not override a variable that is already set, even to ''.
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_AUTH_TOKEN: '',
    ALP_AGENTS: '',
    GROQ_API_KEY: '',
    TAVILY_API_KEY: '',
    VOYAGE_API_KEY: '',
    RESEND_API_KEY: '',
  };
  code = spawnSync('npx', ['playwright', 'test', ...process.argv.slice(2)], { stdio: 'inherit', env }).status ?? 1;

  const sql = postgres(tdb.url, { max: 1, onnotice: () => {} });
  const [row] = await sql<{ runs: number; tokens: number }[]>`
    select count(*) filter (where status <> 'skipped')::int as runs, coalesce(sum(input_tokens + output_tokens), 0)::int as tokens from agent_runs`;
  await sql.end();
  if (row && (row.runs > 0 || row.tokens > 0)) {
    console.error(`E2E runs must not call a model, but ${row.runs} agent runs used ${row.tokens} tokens.`);
    code = 1;
  }
} finally {
  await tdb.drop();
}
process.exit(code);
