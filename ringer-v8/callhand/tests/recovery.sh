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
-- Preserve a membership across recovery using only disposable identities.
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000101'), ('00000000-0000-4000-8000-000000000102');
begin;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000101';
set local role authenticated;
select public.create_company('Recovery fixture','recovery-fixture','plumbing','+14165550124','fixture-v1');
commit;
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
  psql -X -d "$database" -v ON_ERROR_STOP=1 <<'SQL'
begin;
do $ownership$
declare shop uuid;
begin
  select id into strict shop from public.companies where slug='recovery-fixture';
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000101',true);
  set local role authenticated;
  if public.is_member(shop) is not true or not exists (
    select from public.companies where id=shop and terms_accepted_by=auth.uid()
  ) then raise exception 'Recovered owner lost access or terms attribution'; end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000102',true);
  if public.is_member(shop) is not false or exists (
    select from public.companies where id=shop
  ) then raise exception 'Unrelated identity gained recovered shop access'; end if;
end $ownership$;
rollback;
SQL
  echo "Recovered owner and unrelated identity checks passed on $database."
  for suite in table-access booking-windows call-review account-access meter; do
    psql -X -d "$database" -v ON_ERROR_STOP=1 -f "tests/$suite.sql"
  done
  psql -X -d "$database" -v ON_ERROR_STOP=1 -c 'begin' -f tests/outbox.sql -c 'rollback'
  echo "Booking windows, access, call review, metering and outbox passed on $database."
}
verify_restored_database restored
echo 'Synthetic restore, call isolation and emergency outbox checks passed.'

# Test the exact public-schema export with a short-lived local age key.
export BACKUP_DIR="$tmp/app-backups"
mkdir "$BACKUP_DIR"
# A local readiness check works without any database and leaves no archive.
PGDATABASE=missing_fixture bash ops/backup.sh --check-only >"$tmp/check"
grep -q 'No database connection attempted' "$tmp/check"
if BACKUP_RECIPIENT=age1invalid bash ops/backup.sh --check-only >/dev/null 2>&1; then exit 1; fi
if bash ops/backup.sh --check-onyl >/dev/null 2>&1; then exit 1; fi
mkdir -m 0755 "$tmp/shared"
ln -s "$BACKUP_DIR" "$tmp/linked"
for dir in "$tmp/shared" "$tmp/linked"; do
  if BACKUP_DIR="$dir" bash ops/backup.sh >"$tmp/out" 2>"$tmp/err"; then exit 1; fi
  grep -q 'Require a private' "$tmp/err"
  test -z "$(ls -A "$dir")"
done
test -z "$(ls -A "$BACKUP_DIR")"
echo 'Local preflight rejected unsafe directories, invalid recipient and unknown option.'
# These cases must fail before opening any connection.
for setting in "PGHOST=$tmp,other.invalid" "PGHOSTADDR=192.0.2.1" "PGSERVICE=other" "PGDATABASE=dbname=fixture"; do
  if env "$setting" bash ops/backup.sh >"$tmp/out" 2>"$tmp/err"; then exit 1; fi
  grep -q 'Require a single explicit backup target' "$tmp/err"
  test ! -s "$tmp/out"
  test -z "$(ls -A "$BACKUP_DIR")"
done
# Simulate a dump that emitted bytes before failing. The encryptor may still
# exit successfully, so this also exercises pipefail and temporary cleanup.
mkdir "$tmp/stubs"
printf '%s\n' '#!/bin/sh' 'printf partial' 'exit 1' > "$tmp/stubs/pg_dump"
chmod +x "$tmp/stubs/pg_dump"
if PATH="$tmp/stubs:$PATH" bash ops/backup.sh >"$tmp/out" 2>"$tmp/err"; then exit 1; fi
test ! -s "$tmp/out"
test -z "$(ls -A "$BACKUP_DIR")"
rm "$tmp/stubs/pg_dump"
echo 'Ambiguous targets and partial exports rejected with no archive.'
# A failed export must publish nothing and remove temporary files.
if PGDATABASE=missing_fixture bash ops/backup.sh >/dev/null 2>&1; then
  echo 'Export of a missing database unexpectedly succeeded' >&2
  exit 1
fi
test -z "$(ls -A "$BACKUP_DIR")"
# A reachable database with public but no RINGER schema used to pass pg_dump.
createdb empty_fixture
for shape in empty incomplete; do
  if PGDATABASE=empty_fixture bash ops/backup.sh >"$tmp/out" 2>"$tmp/err"; then
    echo "Unexpected export of $shape schema" >&2
    exit 1
  fi
  grep -q 'Required RINGER tables missing' "$tmp/err"
  test ! -s "$tmp/out"
  test -z "$(ls -A "$BACKUP_DIR")"
  if [[ "$shape" == empty ]]; then
    psql -X -d empty_fixture -v ON_ERROR_STOP=1 -c 'create table public.companies(id int); create table public.jobs(id int); create view public.calls as select 1 as id;'
  fi
done
echo 'Empty and incomplete schemas rejected without publishing an archive.'
# Use a fixed clock to force the same final name twice.
printf '%s\n' '#!/bin/sh' 'echo 20261222T000000Z' > "$tmp/stubs/date"
chmod +x "$tmp/stubs/date"
archive=$(PATH="$tmp/stubs:$PATH" bash ops/backup.sh)
cp "$archive" "$tmp/original.age"
if PATH="$tmp/stubs:$PATH" bash ops/backup.sh >"$tmp/out" 2>"$tmp/err"; then exit 1; fi
grep -q 'Archive name in use' "$tmp/err"
test ! -s "$tmp/out"
cmp "$tmp/original.age" "$archive"
test "$(ls -A "$BACKUP_DIR")" = "ringer-20261222T000000Z.dump.age"
if age -d -i "$tmp/unrelated" "$archive" >/dev/null 2>&1; then exit 1; fi
echo 'Archive collision preserved the original and unrelated key rejected.'
test "$(stat -c %a "$archive")" = 600
head -c 100 "$archive" > "$tmp/truncated"
if age -d -i "$tmp/key" "$tmp/truncated" >/dev/null 2>&1; then exit 1; fi
# Rehearse loss of the working copy using only disposable local files.
# This does not exercise AWS APIs. Keep a separate version and compare bytes
# against the original checksum before decrypting the recovered copy.
mkdir "$tmp/versions"
sha256sum "$archive" | cut -d ' ' -f1 > "$tmp/digest"
cp "$archive" "$tmp/versions/v1.age"
head -c 100 "$archive" > "$tmp/versions/v2.age"
rm "$archive" "$tmp/original.age"
verify_copy() {
  test "$(sha256sum "$1" | cut -d ' ' -f1)" = "$(cat "$tmp/digest")"
}
if verify_copy "$tmp/versions/v2.age"; then exit 1; fi
cp "$tmp/versions/v1.age" "$tmp/recovered.age"
verify_copy "$tmp/recovered.age"
age -d -i "$tmp/key" "$tmp/recovered.age" > "$tmp/app.dump"
echo 'Rejected damaged latest copy and recovered earlier encrypted version locally.'
createdb appcheck
# Restore synthetic external identities first. The application export excludes auth.
pg_dump --schema=auth -Fc restored > "$tmp/auth-fixture.dump"
pg_restore --exit-on-error --dbname=appcheck "$tmp/auth-fixture.dump"
psql -X -v ON_ERROR_STOP=1 -d appcheck -c 'create extension if not exists btree_gist; create extension if not exists pgcrypto;'
pg_restore --list "$tmp/app.dump" > "$tmp/toc"
if grep -Eq ' TABLE DATA auth users ' "$tmp/toc"; then
  echo 'Unexpected auth data in the public export' >&2
  exit 1
fi
# New databases already have public. Skip only its CREATE entry.
sed -i '/ SCHEMA - public /d' "$tmp/toc"
pg_restore --use-list="$tmp/toc" --exit-on-error --single-transaction --dbname=appcheck "$tmp/app.dump"
test "$(psql -XAt -d appcheck -v ON_ERROR_STOP=1 -c "select count(*) from public.calls c join public.jobs j on c.job_id=j.id and j.company_id=c.company_id where c.vapi_call_id='fixture'")" = 1
verify_restored_database appcheck
echo 'Encrypted application archive restored and truncated file rejected.'
