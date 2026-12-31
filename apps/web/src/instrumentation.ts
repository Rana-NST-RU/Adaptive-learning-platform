// Runs once when the Next.js server starts (Phase J deployment): a production
// server with unsafe or missing settings refuses to start instead of serving
// learners half-configured. Development and tests skip the check.

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production' || process.env.ALP_SKIP_ENV_CHECK === '1') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return; // building reads no settings
  const { buildInfo } = await import('./server/build-info');
  const { version, commit } = buildInfo();
  console.log(`[release] ${version}${commit ? ` (${commit})` : ''}`);
  const { checkEnv } = await import('./server/env-check');
  const { runtimeReady } = await import('./server/code/runtime');
  const { errors, warnings } = checkEnv(process.env, { pythonReady: runtimeReady() });
  for (const w of warnings) console.warn(`[settings] ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`[settings] ${e}`);
    console.error('[settings] Not starting: fix the settings above (see docs/DEPLOYMENT.md).');
    process.exit(1);
  }
}
