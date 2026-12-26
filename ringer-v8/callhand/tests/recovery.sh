#!/usr/bin/env bash
# Local, disposable cluster only. No production credentials or network listeners.
set -euo pipefail
umask 077
export PATH="$(pg_config --bindir):$PATH"
tmp=$(mktemp -d)
cleanup() {
  if [[ -e "$tmp/cluster/postmaster.pid" ]]; then
    pg_ctl -D "$tmp/cluster" -m fast -w stop || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
unset PGSERVICE PGHOSTADDR PGPASSWORD PGOPTIONS
export PGHOST="$tmp" PGUSER=postgres PGDATABASE=fixture
initdb -U postgres -D "$tmp/cluster" --auth-local=trust --auth-host=reject >/dev/null
pg_ctl -D "$tmp/cluster" -o "-k $tmp -c listen_addresses=''" -w start
createdb fixture
psql -X -v ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated, service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant select on tables to authenticated;
SQL
for file in supabase/migrations/*.sql; do
  # Reproduce legacy grants only in the disposable local fixture.
  if [[ "$file" == */0012_restrict_table_privileges.sql ]]; then
    psql -X -v ON_ERROR_STOP=1 -c 'grant truncate, references, trigger on public.jobs, public.companies to authenticated, anon'
  fi
  psql -X -v ON_ERROR_STOP=1 -f "$file" >/dev/null
done
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.jobs(company_id,source,urgency,summary)
select id,'call','routine','Restore fixture' from public.companies where slug='demo';
insert into public.calls(company_id,job_id,vapi_call_id)
select company_id,id,'fixture' from public.jobs where summary='Restore fixture';
SQL
# Rehearse the full-database streaming pipeline used for manual uploads.
# Use disposable identities and the isolated local socket, never AWS or production.
age-keygen -o "$tmp/key" 2>/dev/null
age-keygen -o "$tmp/unrelated" 2>/dev/null
BACKUP_RECIPIENT=$(age-keygen -y "$tmp/key")
export BACKUP_RECIPIENT
pg_dump --dbname="$PGDATABASE" --no-password --format=custom |
  age -r "$BACKUP_RECIPIENT" -o "$tmp/full.age"
if age -d -i "$tmp/unrelated" "$tmp/full.age" >/dev/null 2>&1; then
  echo 'Unexpected decryption with unrelated identity' >&2
  exit 1
fi
# A missing final byte must be rejected even when the header is intact.
head -c -1 "$tmp/full.age" > "$tmp/incomplete.age"
if age -d -i "$tmp/key" "$tmp/incomplete.age" >/dev/null 2>&1; then
  echo 'Unexpected decryption of incomplete archive' >&2
  exit 1
fi
age -d -i "$tmp/key" "$tmp/full.age" > "$tmp/fixture.dump"
pg_restore --list "$tmp/fixture.dump" >/dev/null
echo 'Full encrypted dump verified. Wrong key and missing final byte rejected.'
createdb restored
pg_restore --exit-on-error --single-transaction --dbname=restored "$tmp/fixture.dump"
export PGDATABASE=restored
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "select count(*) from public.calls c join public.jobs j on c.job_id=j.id and c.company_id=j.company_id where c.vapi_call_id='fixture' and j.summary='Restore fixture'")" = 1
verify_restored_database() {
  local database=$1 suite
  for suite in table-access booking-windows call-review account-access meter; do
    psql -X -d "$database" -v ON_ERROR_STOP=1 -f "tests/$suite.sql"
  done
  psql -X -d "$database" -v ON_ERROR_STOP=1 -c 'begin' -f tests/outbox.sql -c 'rollback'
  psql -X -d "$database" -v ON_ERROR_STOP=1 -f tests/weekly-report.sql
  echo "Booking windows, access, call review, metering, outbox and draft weekly report passed on $database."
}
verify_restored_database restored
echo 'Synthetic restore, call isolation and emergency outbox checks passed.'

# Test the exact public-schema export with a short-lived local age key.
export BACKUP_DIR="$tmp/app-backups"
mkdir "$BACKUP_DIR"
# A failed export must publish nothing and remove temporary files.
if PGDATABASE=missing_fixture bash ops/backup.sh >/dev/null 2>&1; then
  echo 'Export of a missing database unexpectedly succeeded' >&2
  exit 1
fi
test -z "$(ls -A "$BACKUP_DIR")"
archive=$(bash ops/backup.sh)
test "$(stat -c %a "$archive")" = 600
head -c 100 "$archive" > "$tmp/truncated"
if age -d -i "$tmp/key" "$tmp/truncated" >/dev/null 2>&1; then exit 1; fi
age -d -i "$tmp/key" "$archive" > "$tmp/app.dump"
createdb appcheck
# The synthetic fixture has an empty auth.users table. Restore external dependencies first.
pg_dump --schema=auth -Fc restored > "$tmp/auth-fixture.dump"
pg_restore --exit-on-error --dbname=appcheck "$tmp/auth-fixture.dump"
psql -X -v ON_ERROR_STOP=1 -d appcheck -c 'create extension if not exists btree_gist; create extension if not exists pgcrypto;'
pg_restore --list "$tmp/app.dump" > "$tmp/toc"
# New databases already have public. Skip only its CREATE entry.
sed -i '/ SCHEMA - public /d' "$tmp/toc"
pg_restore --use-list="$tmp/toc" --exit-on-error --single-transaction --dbname=appcheck "$tmp/app.dump"
test "$(psql -XAt -d appcheck -v ON_ERROR_STOP=1 -c "select count(*) from public.calls c join public.jobs j on c.job_id=j.id and j.company_id=c.company_id where c.vapi_call_id='fixture'")" = 1
verify_restored_database appcheck
echo 'Encrypted application archive restored and truncated file rejected.'

# Rehearse the exact draft release sequence on a clone of the restored archive.
# The delivery migration opens/commits its own transaction; the clone is disposable.
createdb --template=appcheck draftcheck
psql -X -d draftcheck -v ON_ERROR_STOP=1 -f tests/draft-release-pre.sql
for migration in \
  docs/customer-sms-delivery-migration.draft.sql \
  docs/customer-sms-claim.draft.sql \
  docs/customer-sms-transition.draft.sql \
  docs/customer-sms-callback-inbox.draft.sql \
  docs/customer-sms-inbox-reconcile.draft.sql \
  docs/customer-sms-inbox-monitor.draft.sql \
  docs/customer-sms-inbox-retention.draft.sql \
  docs/customer-sms-missed-call-reservation.draft.sql \
  docs/stripe-webhook-revision.draft.sql \
  docs/weekly-report-reservation.draft.sql; do
  psql -X -d draftcheck -v ON_ERROR_STOP=1 -f "$migration" >/dev/null
done
psql -X -d draftcheck -v ON_ERROR_STOP=1 -f tests/table-access.sql
psql -X -d draftcheck -v ON_ERROR_STOP=1 -f tests/account-access.sql
psql -X -d draftcheck -v ON_ERROR_STOP=1 -f tests/draft-release.sql
psql -X -d draftcheck -v ON_ERROR_STOP=1 -v weekly_schema_installed=1 -f tests/weekly-report.sql
echo 'Complete ordered draft migration rehearsal passed on the disposable restored archive.'
