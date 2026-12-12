// A throwaway Postgres database: created on the configured server, migrated
// with every file in drizzle/, seeded with both seed courses, and dropped when
// done. Used by the integration tests (test/integration/global-setup.ts) and
// by database-backed evals (evals/src/rag).
//
//   TEST_DATABASE_URL   server to use (default: the server in DATABASE_URL, else localhost)
//   KEEP_TEST_DB=1      keep the database for inspection

import { config } from 'dotenv';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from '../src/server/db/schema';
import { seedDsaCourse, seedProbabilityCourse } from '../src/server/db/seed/load';

const root = path.resolve(import.meta.dirname, '..');

function serverUrl(): URL {
  config({ path: path.join(root, '.env.local'), quiet: true });
  config({ path: path.join(root, '.env'), quiet: true });
  const u = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://localhost:5432/postgres');
  u.pathname = '/postgres';
  return u;
}

export interface ThrowawayDb {
  name: string;
  url: string;
  seedCourseId: string;
  /** Probability Foundations (Step 48), the non-code seed course. */
  probCourseId: string;
  drop(): Promise<void>;
}

export async function createThrowawayDb(prefix = 'alp_it'): Promise<ThrowawayDb> {
  const server = serverUrl();
  const name = `${prefix}_${Date.now().toString(36)}_${process.pid}`;
  const admin = postgres(server.toString(), { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database "${name}"`);
  } catch (e) {
    await admin.end();
    throw new Error(
      `Needs a Postgres server with pgvector (tried ${server.host}). Start one or set TEST_DATABASE_URL. Cause: ${(e as Error).message || (e as { code?: string }).code || String(e)}`,
    );
  }

  const url = new URL(server);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => {} });
  let seedCourseId: string;
  let probCourseId: string;
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: path.join(root, 'drizzle') });
    seedCourseId = (await seedDsaCourse(db)).courseId;
    probCourseId = (await seedProbabilityCourse(db)).courseId;
  } catch (e) {
    await client.end();
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    await admin.end();
    throw e;
  }
  await client.end();

  return {
    name,
    url: url.toString(),
    seedCourseId,
    probCourseId,
    async drop() {
      if (process.env.KEEP_TEST_DB === '1') console.log(`Kept database ${name}`);
      else await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    },
  };
}
