import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { journalProblems, migrationProblems, type JournalEntry } from './migration-safety';

const folder = path.resolve(import.meta.dirname, '../../../drizzle');
const journal = (JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8')) as { entries: JournalEntry[] }).entries;
const files = readdirSync(folder).filter((f) => f.endsWith('.sql'));

describe('the migrations in drizzle/', () => {
  it('are all additive, so the previous release still runs on the new schema', () => {
    const found = files.flatMap((f) => migrationProblems(readFileSync(path.join(folder, f), 'utf8')).map((p) => `${f} ${p}`));
    expect(found).toEqual([]);
  });

  it('match the journal, in order', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(journalProblems(journal, files)).toEqual([]);
  });
});

describe('migrationProblems', () => {
  it('accepts what drizzle writes for additive changes', () => {
    expect(
      migrationProblems(`CREATE TABLE "notes" ("id" uuid PRIMARY KEY NOT NULL, "body" text NOT NULL);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "nickname" text;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade;--> statement-breakpoint
CREATE INDEX "notes_idx" ON "notes" ("user_id");--> statement-breakpoint
DROP INDEX "old_idx";--> statement-breakpoint
UPDATE "users" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" = 'UTC';`),
    ).toEqual([]);
  });

  it.each([
    ['DROP TABLE "notes";', 'drops a table'],
    ['ALTER TABLE "users" DROP COLUMN "name";', 'drops a column'],
    ['ALTER TABLE "users" RENAME COLUMN "name" TO "full_name";', 'renames something'],
    ['ALTER TABLE "users" ALTER COLUMN "age" SET DATA TYPE bigint;', "changes a column's type"],
    ['ALTER TABLE "users" ALTER COLUMN "age" TYPE bigint;', "changes a column's type"],
    ['ALTER TABLE "users" ALTER COLUMN "name" SET NOT NULL;', 'makes an existing column NOT NULL'],
    ['ALTER TABLE "users" ADD COLUMN "nickname" text NOT NULL;', 'adds a NOT NULL column without a default'],
    ['TRUNCATE "attempts";', 'empties a table'],
    ['DELETE FROM "attempts" WHERE true;', 'deletes rows'],
  ])('flags %s', (sql, why) => {
    expect(migrationProblems(sql)).toEqual([why]);
  });

  it('looks at each statement on its own, and ignores comments and string contents', () => {
    expect(migrationProblems('ALTER TABLE "a" ADD COLUMN "x" text NOT NULL;--> statement-breakpoint\nALTER TABLE "b" ALTER COLUMN "y" SET DEFAULT 1;')).toEqual(
      ['adds a NOT NULL column without a default'],
    );
    expect(migrationProblems(`-- we used to drop table "x" here\nINSERT INTO "logs" ("msg") VALUES ('drop table users; delete from x');`)).toEqual([]);
  });

  it('accepts the second step of a two-release change when it says why it is safe', () => {
    expect(migrationProblems('-- breaking: 2.3.0 stopped reading "name"\nALTER TABLE "users" DROP COLUMN "name";')).toEqual([]);
    expect(migrationProblems('-- breaking:\nALTER TABLE "users" DROP COLUMN "name";')).toEqual(['drops a column']);
  });
});

describe('journalProblems', () => {
  const e = (idx: number, when: number, tag: string) => ({ idx, when, tag });
  it('finds missing files, unlisted files, bad indexes and out-of-order timestamps', () => {
    expect(journalProblems([e(0, 1, 'a'), e(1, 2, 'b')], ['a.sql', 'b.sql'])).toEqual([]);
    expect(journalProblems([e(0, 1, 'a'), e(1, 2, 'b')], ['a.sql'])).toEqual(['b: in the journal but there is no b.sql']);
    expect(journalProblems([e(0, 1, 'a')], ['a.sql', 'c.sql'])).toEqual(['c.sql: not in the journal, so it never runs']);
    expect(journalProblems([e(0, 1, 'a'), e(2, 2, 'b')], ['a.sql', 'b.sql'])).toEqual(['b: idx 2, expected 1']);
    expect(journalProblems([e(0, 5, 'a'), e(1, 5, 'b')], ['a.sql', 'b.sql'])).toEqual([
      'b: its "when" is not later than a\'s, so databases that have a would skip it',
    ]);
  });
});
