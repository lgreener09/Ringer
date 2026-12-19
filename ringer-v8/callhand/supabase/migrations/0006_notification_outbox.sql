-- Durable retry queue for crew/owner job-card alerts.
create table if not exists notification_outbox (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references companies(id) on delete cascade,
 job_id uuid not null references jobs(id) on delete cascade,
 kind text not null check (kind in ('dispatch','owner')),
 to_number text,
 body text not null,
 status text not null default 'pending' check (status in ('pending','sending','accepted','exhausted')),
 attempts integer not null default 0,
 next_attempt_at timestamptz not null default now(),
 claimed_at timestamptz,
 last_error text,
 created_at timestamptz not null default now(),
 unique(job_id,kind)
);
create index if not exists notification_outbox_due on notification_outbox(next_attempt_at) where status='pending';
alter table notification_outbox enable row level security;
create policy "members read notification outbox" on notification_outbox for select to authenticated using (is_member(company_id));
-- Atomic lease prevents concurrent cron workers sending the same alert.
create or replace function public.claim_notification_outbox(p_limit integer default 25)
returns setof notification_outbox language plpgsql security definer set search_path = public
as $$
begin
 if auth.role() <> 'service_role' then raise exception 'not authorized'; end if;
 return query
 with due as (
  select id from notification_outbox
  where (status='pending' and next_attempt_at <= now())
     or (status='sending' and claimed_at < now() - interval '5 minutes')
  order by next_attempt_at, created_at
  limit least(greatest(p_limit,1),100)
  for update skip locked
 )
 update notification_outbox o
 set status='sending', claimed_at=now(), attempts=o.attempts+1
 from due where o.id=due.id
 returning o.*;
end $$;
revoke all on function public.claim_notification_outbox(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_outbox(integer) to service_role;
