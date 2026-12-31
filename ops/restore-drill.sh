#!/bin/sh
# Restore drill (docs/DEPLOYMENT.md): restores a backup into a new scratch
# database, checks that it is complete and usable, reports how long it took,
# then drops the scratch database. Nothing else is touched. Run it monthly,
# and after any change to how backups are made.
#
# It is also the migration rehearsal (docs/RELEASING.md): run from a checkout
# of the new release against last night's production backup, it applies that
# release's pending migrations to the copy, times them and checks no table
# lost rows.
#
#   ops/restore-drill.sh [dump]       default: the newest dump in BACKUP_DIR
#   DRILL_SERVER_URL     a Postgres server to restore onto, as a URL to an
#                        existing database there (e.g. .../postgres); needs
#                        the right to create databases. Not production.
#   SOURCE_DATABASE_URL  optional: compare row counts with the live database
#   BACKUP_DIR           default ./backups
#   KEEP_DRILL_DB=1      keep the restored database for a look
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
server="${DRILL_SERVER_URL:?set DRILL_SERVER_URL to a non-production Postgres server}"
dump="${1:-$(ls -t "${BACKUP_DIR:-./backups}"/alp-*.dump* 2>/dev/null | head -1)}"
[ -n "$dump" ] && [ -f "$dump" ] || { echo "drill: no dump found" >&2; exit 1; }

case "$dump" in
  *.gpg)
    plain=$(mktemp "${TMPDIR:-/tmp}/alp-drill.XXXXXX")
    trap 'rm -f "$plain"' EXIT
    gpg --batch --yes --decrypt --output "$plain" "$dump"
    file="$plain"
    ;;
  *) file="$dump" ;;
esac

db="alp_drill_$(date -u +%Y%m%d%H%M%S)"
target=$(node -e 'const u = new URL(process.argv[1]); u.pathname = "/" + process.argv[2]; console.log(u.toString())' "$server" "$db")
drop() {
  if [ "${KEEP_DRILL_DB:-}" = 1 ]; then echo "drill: kept database $db"; else psql "$server" -qtAc "drop database if exists \"$db\" with (force)" > /dev/null; fi
}

start=$(date +%s)
psql "$server" -qtAc "create database \"$db\"" > /dev/null
trap 'drop; rm -f "${plain:-}"' EXIT
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$target" "$file" || { echo "drill: FAILED could not restore $(basename "$dump")"; exit 1; }
restored=$(($(date +%s) - start))

fail=0
expected=$(node -e 'console.log(require(process.argv[1]).entries.length)' "$root/apps/web/drizzle/meta/_journal.json")
applied=$(psql "$target" -qtAc "select count(*) from drizzle.__drizzle_migrations")
echo "drill: the backup has $applied migrations; this code has $expected"
[ "$applied" -le "$expected" ] || { echo "drill: FAIL the backup is newer than this code"; fail=1; }
[ "$(psql "$target" -qtAc "select count(*) from pg_extension where extname = 'vector'")" = 1 ] || { echo "drill: FAIL pgvector missing"; fail=1; }

TABLES="users courses concepts items attempts concept_states eval_runs"
count() { psql "$target" -qtAc "select count(*) from $1" 2>/dev/null || echo missing; }
before=""
for t in $TABLES; do before="$before $t=$(count "$t")"; done

# What a real restore does next, and what a release does: the app's own
# migration step brings the backup up to this code.
echo "drill: $((expected - applied)) migrations to apply"
mstart=$(date +%s)
DATABASE_URL="$target" MIGRATIONS_DIR="$root/apps/web/drizzle" node "$root/apps/web/scripts/migrate.mjs" || fail=1
echo "drill: migrations took $(($(date +%s) - mstart)) s"

for t in $TABLES; do
  n=$(count "$t")
  was=$(echo "$before" | tr ' ' '\n' | sed -n "s/^$t=//p")
  line="drill: $t $n"
  if [ -n "${SOURCE_DATABASE_URL:-}" ]; then line="$line (live: $(psql "$SOURCE_DATABASE_URL" -qtAc "select count(*) from $t" 2>/dev/null || echo '?'))"; fi
  echo "$line"
  [ "$n" != missing ] || fail=1
  if [ "$was" != missing ] && [ "$n" != missing ] && [ "$n" -lt "$was" ]; then echo "drill: FAIL migrating lost rows in $t ($was before, $n after)"; fail=1; fi
done
[ "$(psql "$target" -qtAc "select count(*) from courses where status = 'ready'")" -gt 0 ] || { echo "drill: FAIL no ready course"; fail=1; }


if [ "$fail" = 0 ]; then
  echo "drill: PASS $(basename "$dump") restored in ${restored} s, checked in $(($(date +%s) - start)) s"
else
  echo "drill: FAILED for $(basename "$dump")"
  exit 1
fi
