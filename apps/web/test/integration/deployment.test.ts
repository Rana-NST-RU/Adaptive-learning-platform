// Deployment (Phase J): the health check, and migrations on deploy against a
// brand-new database, run twice at once (as two instances starting together).

import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { afterEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { GET as health } from '../../src/app/api/health/route';

const run = promisify(execFile);
const web = path.resolve(import.meta.dirname, '../..');
const journal = path.join(web, 'drizzle/meta/_journal.json');

afterEach(() => {
  delete process.env.MIGRATIONS_DIR;
});

describe('health check', () => {
  it('is healthy when the database has every migration', async () => {
    const res = await health();
    const n = (JSON.parse(await readFile(journal, 'utf8')) as { entries: unknown[] }).entries.length;
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, database: 'ok', migrations: { applied: n, expected: n } });
  });

  it('is unhealthy when this build expects a migration the database lacks', async () => {
    const j = JSON.parse(await readFile(journal, 'utf8')) as { entries: unknown[] };
    const dir = await mkdtemp(path.join(tmpdir(), 'alp-migrations-'));
    await mkdir(path.join(dir, 'meta'));
    await writeFile(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...j, entries: [...j.entries, { tag: '9999_next' }] }));
    process.env.MIGRATIONS_DIR = dir;
    const res = await health();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, migrations: { applied: j.entries.length, expected: j.entries.length + 1 } });
  });
});

describe('migrations on deploy', () => {
  it('builds a new database once, even when two instances start together, and then has nothing to do', async () => {
    const server = new URL(inject('databaseUrl'));
    const name = `alp_mig_${Date.now().toString(36)}`;
    const admin = postgres({
      host: server.hostname,
      port: Number(server.port || 5432),
      user: decodeURIComponent(server.username) || undefined,
      password: decodeURIComponent(server.password) || undefined,
      database: 'postgres',
      max: 1,
      onnotice: () => {},
    });
    await admin.unsafe(`create database "${name}"`);
    const url = new URL(server);
    url.pathname = `/${name}`;
    const env = { ...process.env, DATABASE_URL: url.toString() };
    const migrate = () => run(process.execPath, ['scripts/migrate.mjs'], { cwd: web, env });
    try {
      const both = await Promise.all([migrate(), migrate()]);
      const out = both.map((r) => r.stdout).sort();
      expect(out[0]).toMatch(/^\[migrate\] applied \d+, now (\d+) of \1/);
      expect(out[1]).toMatch(/^\[migrate\] up to date \((\d+) of \1\)/);
      expect((await migrate()).stdout).toMatch(/up to date/);
      const db = postgres(url.toString(), { max: 1, onnotice: () => {} });
      try {
        expect((await db`select count(*)::int as n from drizzle.__drizzle_migrations`)[0]!.n).toBe(
          (JSON.parse(await readFile(journal, 'utf8')) as { entries: unknown[] }).entries.length,
        );
        expect((await db`select extname from pg_extension where extname = 'vector'`).length).toBe(1);
      } finally {
        await db.end();
      }
    } finally {
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end();
    }
  }, 120_000);

  it('fails clearly without a database', async () => {
    const err = await run(process.execPath, ['scripts/migrate.mjs'], { cwd: web, env: { ...process.env, DATABASE_URL: '' } }).catch(
      (e: { code: number; stderr: string }) => e,
    );
    expect(err).toMatchObject({ code: 1, stderr: expect.stringContaining('DATABASE_URL is not set') });
  });
});
