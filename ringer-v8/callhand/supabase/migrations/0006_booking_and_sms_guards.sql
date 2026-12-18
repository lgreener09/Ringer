-- Enforce the single-crew calendar at commit time, even without a Google connection.
-- Existing conflicts must be resolved by the shop before applying this migration.
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
alter table public.jobs add constraint jobs_valid_window check (
  status not in ('scheduled','dispatched') or
  (status='dispatched' and scheduled_start is null and scheduled_end is null) or
  (scheduled_start is not null and scheduled_end is not null and scheduled_start < scheduled_end)
);
alter table public.jobs add constraint jobs_one_crew_no_overlap
  exclude using gist (company_id with =, tstzrange(scheduled_start,scheduled_end,'[)') with &&)
  where (status in ('scheduled','dispatched') and scheduled_start is not null);

-- Historical rows have no provider receipt. Never retry those automatically.
alter table public.customer_texts
  add column send_state text not null default 'unknown'
    check(send_state in ('pending','accepted','failed','unknown')),
  add column provider_sid text;
