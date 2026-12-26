-- Draft only. Apply to the isolated test database before the app preview.
-- CAS revision is server-maintained; authenticated clients can't update it.
alter table public.companies
  add column if not exists stripe_sync_revision integer not null default 0;
alter table public.companies
  drop constraint if exists companies_stripe_sync_revision_nonnegative;
alter table public.companies
  add constraint companies_stripe_sync_revision_nonnegative
  check (stripe_sync_revision >= 0);
revoke update (stripe_sync_revision) on public.companies from anon, authenticated;
