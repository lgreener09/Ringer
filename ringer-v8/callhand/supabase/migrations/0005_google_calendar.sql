-- Apply only to the environment using this integration. No credentials in companies.
begin;
create table public.google_connections (
  company_id uuid primary key references public.companies(id) on delete cascade,
  credential text not null,
  connected_at timestamptz not null default now()
);
create table public.google_job_sync (
  company_id uuid references public.companies(id) on delete cascade,
  job_id uuid not null,
  event_id uuid not null default gen_random_uuid(),
  revision uuid not null default gen_random_uuid(),
  pending boolean not null default true,
  retry_at timestamptz not null default now(),
  lease_until timestamptz not null default '-infinity',
  primary key(company_id,job_id)
);
create index google_pending on public.google_job_sync(retry_at) where pending;
alter table public.google_connections enable row level security;
alter table public.google_job_sync enable row level security;
revoke all on public.google_connections, public.google_job_sync from public, anon, authenticated;
grant select, insert, update, delete on public.google_connections, public.google_job_sync to service_role;

-- Serialize competing bookings inside a connected shop. Existing appointments are not modified.
create function public.calendar_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('scheduled','dispatched') and new.scheduled_start is not null
    and exists(select 1 from public.google_connections where company_id=new.company_id) then
    perform pg_advisory_xact_lock(hashtextextended(new.company_id::text, 42));
    if new.scheduled_end is null or new.scheduled_end <= new.scheduled_start or exists(
        select 1 from public.jobs j where j.company_id=new.company_id and j.id<>new.id
        and j.status in ('scheduled','dispatched') and j.scheduled_start<new.scheduled_end
        and j.scheduled_end>new.scheduled_start) then
      raise exception 'Appointment overlaps another job or has invalid times' using errcode='23P01';
    end if;
  end if;
  return new;
end $$;

create function public.queue_google_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    if tg_op = 'DELETE' or old.company_id <> new.company_id then
      update public.google_job_sync set pending=true,revision=gen_random_uuid(),retry_at=now()
      where company_id=old.company_id and job_id=old.id and exists(select 1 from public.google_connections where company_id=old.company_id);
    end if;
  end if;
  if tg_op <> 'DELETE' then
    insert into public.google_job_sync(company_id,job_id)
    select company_id,new.id from public.google_connections where company_id=new.company_id
      and (new.scheduled_start is not null or exists(
        select 1 from public.google_job_sync where company_id=new.company_id and job_id=new.id))
    on conflict(company_id,job_id) do update set pending=true,revision=gen_random_uuid(),retry_at=now();
  end if;
  return null;
end $$;

create function public.calendar_initial_jobs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then
    update public.google_job_sync set pending=false,revision=gen_random_uuid() where company_id=old.company_id;
    return null;
  end if;
  insert into public.google_job_sync(company_id,job_id)
    select company_id,id from public.jobs where company_id=new.company_id
      and status in ('scheduled','dispatched') and scheduled_end>now()
    on conflict(company_id,job_id) do update set pending=true,revision=gen_random_uuid(),retry_at=now(),lease_until='-infinity';
  return null;
end $$;
revoke all on function public.calendar_guard(),public.queue_google_job(),public.calendar_initial_jobs() from public,anon,authenticated;
create trigger guard_calendar before insert or update of scheduled_start,scheduled_end,status on public.jobs
for each row execute function public.calendar_guard();
create trigger sync_calendar after insert or update or delete on public.jobs
for each row execute function public.queue_google_job();
create trigger calendar_initial after insert or delete on public.google_connections
for each row execute function public.calendar_initial_jobs();
commit;
