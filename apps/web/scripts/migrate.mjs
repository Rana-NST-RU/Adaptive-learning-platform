// Database migrations on deploy (Phase J): applies every file in drizzle/ that
// the database hasn't had yet. Plain JavaScript, so it runs in the production
// image without dev tools: `node scripts/migrate.mjs` (the image's start
// command runs it before the server). Safe with several instances starting at
// once: a Postgres advisory lock lets one migrate while the others wait.
//
//   DATABASE_URL     the database
//   MIGRATIONS_DIR   default: drizzle/ next to this script's folder

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const LOCK = 7_340_211; // any constant shared by every instance of this app
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('[migrate] DATABASE_URL is not set');
  process.exit(1);
}
const folder = process.env.MIGRATIONS_DIR ?? path.resolve(import.meta.dirname, '../drizzle');
const expected = JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8')).entries.length;

const sql = postgres(url, { max: 1, onnotice: () => {} });
const applied = async () => {
  const [t] = await sql`select to_regclass('drizzle.__drizzle_migrations') as t`;
  return t.t ? (await sql`select count(*)::int as n from drizzle.__drizzle_migrations`)[0].n : 0;
};
let code = 0;
try {
  await sql`select pg_advisory_lock(${LOCK})`;
  const before = await applied();
  const started = Date.now();
  await migrate(drizzle(sql), { migrationsFolder: folder });
  const after = await applied();
  console.log(
    after !== before
      ? `[migrate] applied ${after - before}, now ${after} of ${expected} (${((Date.now() - started) / 1000).toFixed(1)} s)`
      : after > expected
        ? `[migrate] up to date: the database has ${after} migrations, ${after - expected} newer than this release (a rollback; fine while migrations stay additive)`
        : `[migrate] up to date (${after} of ${expected})`,
  );
  if (after < expected) throw new Error(`database has ${after} migrations, expected ${expected}`);
} catch (e) {
  console.error(`[migrate] failed: ${e instanceof Error ? e.message : String(e)}`);
  code = 1;
} finally {
  await sql`select pg_advisory_unlock(${LOCK})`.catch(() => {});
  await sql.end();
}
process.exit(code);
