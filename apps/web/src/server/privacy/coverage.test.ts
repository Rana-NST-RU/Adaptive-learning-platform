// Every foreign key to users is accounted for in the data export's coverage list (Phase J privacy).
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { USER_COLUMNS } from './coverage';

const userColumns = () =>
  (Object.values(schema as Record<string, unknown>).filter((t) => t instanceof PgTable) as PgTable[])
    .flatMap((t) => {
      const c = getTableConfig(t);
      return c.foreignKeys
        .map((fk) => fk.reference())
        .filter((r) => getTableConfig(r.foreignTable).name === 'users')
        .flatMap((r) => r.columns.map((col) => `${c.name}.${col.name}`));
    })
    .sort();

describe('user data coverage', () => {
  it('lists exactly the columns that point at a user', () => {
    expect(userColumns()).toEqual(Object.keys(USER_COLUMNS).sort());
  });

  it('gives a reason for every column the export leaves out', () => {
    for (const [col, c] of Object.entries(USER_COLUMNS)) if ('skip' in c) expect(c.skip.length, col).toBeGreaterThan(20);
  });
});
