import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { handler } from '@/server/http';
import { buildInfo } from '@/server/build-info';

// Health check for the host's load balancer and uptime monitor (Phase J
// deployment). 200 when the database answers and has every migration this
// build expects (or more: the previous release, after a rollback); 503
// otherwise. Also says which release is running. Nothing about settings or data.
export const dynamic = 'force-dynamic';

export const GET = handler(async () => {
  const folder = process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), 'drizzle');
  const expected = (JSON.parse(await readFile(path.join(folder, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length;
  let applied: number;
  try {
    const rows = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    applied = rows[0]?.n ?? 0;
  } catch {
    return NextResponse.json({ ok: false, release: buildInfo(), database: 'unreachable' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  const ok = applied >= expected;
  return NextResponse.json(
    { ok, release: buildInfo(), database: 'ok', migrations: { applied, expected } },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
});
