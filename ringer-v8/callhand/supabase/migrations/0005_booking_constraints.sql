-- Applied to the main RINGER Supabase database on 2026-12-19.
-- Existing scheduled/dispatched jobs were checked for overlaps and invalid windows
-- before these constraints were added. The test database already had equivalents.
-- V1 intentionally treats each company as ONE shared booking calendar.
-- Do not use this constraint for multi-crew parallel booking without redesigning scheduling.
create extension if not exists btree_gist;

do $migration$ begin
if not exists (select 1 from pg_constraint where conrelid = 'public.jobs'::regclass and conname = 'jobs_valid_window') then
alter table public.jobs
  add constraint jobs_valid_window
  check (
    (status <> 'scheduled' or
      (scheduled_start is not null and scheduled_end is not null and scheduled_end > scheduled_start))
    and
    (status <> 'dispatched' or scheduled_start is null or
      (scheduled_end is not null and scheduled_end > scheduled_start))
  );
end if;
end $migration$;

do $migration$ begin
if not exists (select 1 from pg_constraint where conrelid = 'public.jobs'::regclass and conname = 'jobs_one_crew_no_overlap') then
alter table public.jobs
  add constraint jobs_one_crew_no_overlap
  exclude using gist (
    company_id with =,
    tstzrange(scheduled_start, scheduled_end, '[)') with &&
  )
  where (status in ('scheduled', 'dispatched') and scheduled_start is not null);
end if;
end $migration$;
