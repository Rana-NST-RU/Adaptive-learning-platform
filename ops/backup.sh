#!/bin/sh
# Database backup (docs/DEPLOYMENT.md). Writes one compressed dump, checks it
# can be read back, and deletes dumps older than the retention the privacy
# notice promises. Copy the folder off the machine (rclone, rsync) after it runs.
#
#   BACKUP_DATABASE_URL  database to dump (default: DATABASE_URL)
#   BACKUP_DIR           where dumps go (default: ./backups)
#   BACKUP_KEEP_DAYS     delete older dumps (default 30; keep in step with
#                        BACKUP_RETENTION_DAYS in apps/web/src/server/privacy/age.ts)
#   BACKUP_GPG_RECIPIENT if set, the dump is encrypted to this gpg key
#
# pg_dump must be the server's major version or newer.
set -eu

url="${BACKUP_DATABASE_URL:-${DATABASE_URL:-}}"
[ -n "$url" ] || { echo "backup: set BACKUP_DATABASE_URL or DATABASE_URL" >&2; exit 1; }
dir="${BACKUP_DIR:-./backups}"
keep="${BACKUP_KEEP_DAYS:-30}"
case "$keep" in '' | *[!0-9]*) echo "backup: BACKUP_KEEP_DAYS must be a whole number" >&2; exit 1 ;; esac

mkdir -p "$dir"
chmod 700 "$dir"
umask 077
name="alp-$(date -u +%Y%m%dT%H%M%SZ).dump"
part="$dir/.$name.part"
trap 'rm -f "$part"' EXIT

start=$(date +%s)
pg_dump --format=custom --compress=6 --no-owner --no-privileges --dbname="$url" --file="$part"
# A dump that pg_restore can't list is not a backup.
pg_restore --list "$part" > /dev/null
if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$dir/$name.gpg" "$part"
  out="$dir/$name.gpg"
else
  mv "$part" "$dir/$name"
  out="$dir/$name"
fi

find "$dir" -maxdepth 1 -type f \( -name 'alp-*.dump' -o -name 'alp-*.dump.gpg' \) -mtime "+$keep" -print -exec rm -f {} \; | sed 's/^/backup: deleted old /'
echo "backup: wrote $out ($(du -h "$out" | cut -f1 | tr -d " "), $(($(date +%s) - start)) s)"
