#!/usr/bin/env bash
# Operator-supplied PostgreSQL connection and public age recipient only.
set -euo pipefail
umask 077
: "${PGHOST:?}" "${PGUSER:?}" "${PGDATABASE:?}" "${BACKUP_RECIPIENT:?}" "${BACKUP_DIR:?}"
[[ "$PGHOST" == /* || ${PGSSLMODE:-} == verify-full ]] || { echo "Require verified TLS" >&2; exit 1; }
[[ "$BACKUP_RECIPIENT" == age1* && -d "$BACKUP_DIR" && "$BACKUP_DIR" == /* ]] || exit 1
export PGCONNECT_TIMEOUT=15
tmp=$(mktemp "$BACKUP_DIR/.backup.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$BACKUP_DIR/ringer-$stamp.dump.age"
# Deliberately omit provider-managed schemas and password data.
pg_dump --no-password --lock-wait-timeout=10s --format=custom --schema=public |
  age --encrypt --recipient "$BACKUP_RECIPIENT" > "$tmp"
test -s "$tmp"
ln "$tmp" "$out"
printf '%s\n' "$out"
