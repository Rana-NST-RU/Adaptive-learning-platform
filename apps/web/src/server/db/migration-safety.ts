// Migrations must stay additive (docs/RELEASING.md, rollback plan): the
// previous release has to keep working on the schema the new release leaves
// behind, so going back is "run the previous image" and never "restore a
// backup". These checks run over every file in drizzle/ in the unit tests.
//
// A change that old code can't live with (dropping or renaming a table or
// column, changing a type, a new NOT NULL column without a default, deleting
// rows) is done in two releases instead: the first adds the new shape and
// stops using the old one, the second removes the old one. A migration that
// is that second step says so with a line `-- breaking: <why it is safe now>`.

export interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

const RULES: [RegExp, string][] = [
  [/\bdrop\s+(table|schema|type|view|materialized\s+view)\b/, 'drops a $1'],
  [/\bdrop\s+column\b/, 'drops a column'],
  [/\brename\b/, 'renames something'],
  [/\balter\s+column\s+\S+\s+(set\s+data\s+)?type\b/, "changes a column's type"],
  [/\bset\s+not\s+null\b/, 'makes an existing column NOT NULL'],
  [/\btruncate\b/, 'empties a table'],
  [/\bdelete\s+from\b/, 'deletes rows'],
];

/** Why old code could break on this migration (empty when it is additive or marked `-- breaking:`). */
export function migrationProblems(sql: string): string[] {
  if (/^[ \t]*--[ \t]*breaking:[ \t]*\S/im.test(sql)) return [];
  const code = sql
    .replace(/--.*$/gm, '')
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase();
  const problems = RULES.flatMap(([re, why]) => {
    const m = re.exec(code);
    return m ? [why.replace('$1', m[1] ?? '')] : [];
  });
  for (const statement of code.split(/;|-->\s*statement-breakpoint/)) {
    if (/\badd\s+column\b/.test(statement) && /\bnot\s+null\b/.test(statement) && !/\bdefault\b/.test(statement)) {
      problems.push('adds a NOT NULL column without a default');
    }
  }
  return problems;
}

/**
 * Whether drizzle/meta/_journal.json and the SQL files agree. Order matters:
 * the migrator skips any migration whose `when` is older than the newest one a
 * database already has, so a migration merged from an older branch would
 * silently never run in production.
 */
export function journalProblems(entries: JournalEntry[], files: string[]): string[] {
  const problems: string[] = [];
  const tags = new Set(entries.map((e) => e.tag));
  entries.forEach((e, i) => {
    if (e.idx !== i) problems.push(`${e.tag}: idx ${e.idx}, expected ${i}`);
    if (!files.includes(`${e.tag}.sql`)) problems.push(`${e.tag}: in the journal but there is no ${e.tag}.sql`);
    if (i > 0 && e.when <= entries[i - 1]!.when)
      problems.push(`${e.tag}: its "when" is not later than ${entries[i - 1]!.tag}'s, so databases that have ${entries[i - 1]!.tag} would skip it`);
  });
  for (const f of files) if (!tags.has(f.replace(/\.sql$/, ''))) problems.push(`${f}: not in the journal, so it never runs`);
  return problems;
}
