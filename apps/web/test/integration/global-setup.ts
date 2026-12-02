// Creates a throwaway database on the configured Postgres server, applies
// every migration in drizzle/, seeds the DSA course, hands the URL to the
// tests, and drops the database when the run ends.

import { config } from 'dotenv';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import type { TestProject } from 'vitest/node';
import * as schema from '../../src/server/db/schema';
import { seedDsaCourse } from '../../src/server/db/seed/load';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    seedCourseId: string;
  }
}

const root = path.resolve(import.meta.dirname, '../..');
config({ path: path.join(root, '.env.local'), quiet: true });
config({ path: path.join(root, '.env'), quiet: true });

/** The server to create the test database on: TEST_DATABASE_URL, else the server in DATABASE_URL, else local Postgres. */
function serverUrl(): URL {
  const raw = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://localhost:5432/postgres';
  const u = new URL(raw);
  u.pathname = '/postgres';
  return u;
}

export default async function setup(project: TestProject) {
  const server = serverUrl();
  const name = `alp_it_${Date.now().toString(36)}_${process.pid}`;
  const admin = postgres(server.toString(), { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database "${name}"`);
  } catch (e) {
    await admin.end();
    throw new Error(
      `Integration tests need a Postgres server with pgvector (tried ${server.host}). Start one or set TEST_DATABASE_URL. Cause: ${(e as Error).message || (e as { code?: string }).code || String(e)}`,
    );
  }

  const url = new URL(server);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: path.join(root, 'drizzle') });
    const seeded = await seedDsaCourse(db);
    project.provide('databaseUrl', url.toString());
    project.provide('seedCourseId', seeded.courseId);
  } finally {
    await client.end();
  }

  return async () => {
    if (process.env.KEEP_TEST_DB === '1') {
      console.log(`Kept test database ${name}`);
    } else {
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
    }
    await admin.end();
  };
}
