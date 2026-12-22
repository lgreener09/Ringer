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
