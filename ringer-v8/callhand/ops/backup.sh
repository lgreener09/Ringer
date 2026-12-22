#!/usr/bin/env bash
# Operator-supplied PostgreSQL connection and public age recipient only.
set -euo pipefail
umask 077
: "${PGHOST:?}" "${PGUSER:?}" "${PGDATABASE:?}" "${BACKUP_RECIPIENT:?}" "${BACKUP_DIR:?}"
# Use one explicit target for both preflight and export. A host list or
# inherited connection overrides can select a different endpoint.
if [[ "$PGHOST" == *,* || -n ${PGHOSTADDR:-} || -n ${PGSERVICE:-} ||
      "$PGDATABASE" == *=* || "$PGDATABASE" == *://* ]]; then
  echo "Require a single explicit backup target" >&2
  exit 1
fi
[[ "$PGHOST" == /* || ${PGSSLMODE:-} == verify-full ]] || { echo "Require verified TLS" >&2; exit 1; }
[[ "$BACKUP_RECIPIENT" == age1* && -d "$BACKUP_DIR" && "$BACKUP_DIR" == /* ]] || exit 1
# Fail before reading the database if local storage or encryption is unusable.
# Both GNU and BSD stat are supported. Never change directory permissions here.
mode=$(stat -c '%a' "$BACKUP_DIR" 2>/dev/null || stat -f '%Lp' "$BACKUP_DIR")
if [[ -L "${BACKUP_DIR%/}" || ! -O "$BACKUP_DIR" || "$mode" != 700 ]]; then
  echo "Require a private, owner-only backup directory (0700)" >&2
  exit 1
fi
case "$#:${1:-}" in
  0:|1:--check-only) ;;
  *) echo "Usage: bash ops/backup.sh [--check-only]" >&2; exit 2 ;;
esac
for tool in pg_dump psql age; do command -v "$tool" >/dev/null; done
# Only an empty stream is used for this local recipient and filesystem check.
(
  probe=$(mktemp -d "$BACKUP_DIR/.probe.XXXXXXXX")
  trap 'rm -f -- "$probe/link" "$probe/sample"; rmdir "$probe"' EXIT
  age --encrypt --recipient "$BACKUP_RECIPIENT" </dev/null > "$probe/sample"
  test -s "$probe/sample"
  ln "$probe/sample" "$probe/link"
)
if [[ ${1:-} == --check-only ]]; then
  echo "Local encryption and storage checks passed. No database connection attempted."
  exit 0
fi
export PGCONNECT_TIMEOUT=15
# Reject an empty or unrelated schema before streaming any data. This checks
# table metadata only. Operators must still verify the project independently.
tables=$(psql -X -w -A -t -v ON_ERROR_STOP=1 -c "
  SELECT count(*) FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
    AND c.relname IN ('companies','jobs','calls')")
[[ "$tables" == 3 ]] || { echo "Required RINGER tables missing" >&2; exit 1; }
tmp=$(mktemp "$BACKUP_DIR/.backup.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$BACKUP_DIR/ringer-$stamp.dump.age"
# Deliberately omit provider-managed schemas and password data.
pg_dump --no-password --lock-wait-timeout=10s --format=custom --schema=public |
  age --encrypt --recipient "$BACKUP_RECIPIENT" > "$tmp"
test -s "$tmp"
# Refuse collisions, including a directory or symlink at the output path.
[[ ! -e "$out" && ! -L "$out" ]] || { echo "Archive name in use" >&2; exit 1; }
ln "$tmp" "$out"
printf '%s\n' "$out"
