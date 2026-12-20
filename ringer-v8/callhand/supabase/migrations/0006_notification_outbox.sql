-- Opt in per insert so installing this before the app cannot double-send legacy jobs.
alter table public.jobs add column queue_alerts boolean not null default false;
create table public.notification_outbox (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies on delete cascade,
 job_id uuid not null references public.jobs on delete cascade,
 kind text not null check(kind in ('dispatch','owner','escalation')),
 emergency boolean not null,
 status text not null default 'pending' check(status in
   ('pending','sending','accepted','delivered','unknown','exhausted','emailed','skipped')),
 attempts int not null default 0 check(attempts between 0 and 5),
 sid text unique,
 lease uuid,
 next_attempt_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 last_error text,
 unique(job_id,kind)
);
alter table public.notification_outbox enable row level security;
revoke all on public.notification_outbox from public,anon,authenticated;
grant select,insert,update on public.notification_outbox to service_role;
grant select(company_id,job_id,kind,status,emergency,next_attempt_at,created_at) on public.notification_outbox to authenticated;
create policy member_status on public.notification_outbox for select to authenticated using(public.is_member(company_id));
create index notification_due on public.notification_outbox(next_attempt_at)
 where status in ('pending','sending','accepted');

create function public.enqueue_job_alerts() returns trigger language plpgsql security invoker
set search_path='' as $$
begin
 if new.queue_alerts and current_user='service_role' then
  insert into public.notification_outbox(company_id,job_id,kind,emergency)
  select c.id,new.id,k,new.urgency='emergency' from public.companies c
  cross join (values ('dispatch'),('owner')) as kinds(k)
  where c.id=new.company_id and not c.is_demo and (k='dispatch' or nullif(trim(c.owner_phone),'') is not null);
 end if;
 return new;
end $$;
create trigger enqueue_alerts after insert on public.jobs for each row execute function public.enqueue_job_alerts();

-- A single independent email per emergency, even when both SMS routes fail.
create function public.escalate_job_alert() returns trigger language plpgsql security invoker
set search_path='' as $$
begin
 if new.emergency and new.kind='dispatch' and
   (new.status in ('exhausted','unknown') or (new.status='pending' and new.attempts>0)
     or (new.status='accepted' and now() >= new.created_at + interval '2 minutes')) then
  insert into public.notification_outbox(company_id,job_id,kind,emergency)
  values(new.company_id,new.job_id,'escalation',true) on conflict(job_id,kind) do nothing;
 end if;
 return new;
end $$;
create trigger escalate_alert after update on public.notification_outbox for each row execute function public.escalate_job_alert();

create function public.claim_notification_outbox(p_limit integer, p_company uuid default null, p_job uuid default null)
returns setof public.notification_outbox language plpgsql security invoker set search_path='' as $$
begin
 -- An interrupted submission may already have reached Twilio. Never blindly resubmit.
 update public.notification_outbox set status='unknown',last_error='interrupted',lease=null
 where status='sending' and next_attempt_at<=now() and sid is null and kind<>'escalation'
 and (p_company is null or company_id=p_company) and (p_job is null or job_id=p_job);
 update public.notification_outbox set status='exhausted',last_error='email_timeout',lease=null
 where status='sending' and next_attempt_at<=now() and kind='escalation' and attempts>=5
 and (p_company is null or company_id=p_company) and (p_job is null or job_id=p_job);
 return query with due as (
 select id from public.notification_outbox
 where status in ('pending','accepted','sending') and next_attempt_at<=now()
 and (sid is not null or attempts<5)
 and (p_company is null or company_id=p_company) and (p_job is null or job_id=p_job)
 order by emergency desc,(kind='escalation') desc,next_attempt_at
 limit greatest(1,least(25,p_limit)) for update skip locked
 )
 update public.notification_outbox o set status='sending',lease=gen_random_uuid(),
 attempts=o.attempts+case when o.sid is null then 1 else 0 end,
 next_attempt_at=now()+interval '90 seconds'
 from due where o.id=due.id returning o.*;
end $$;
revoke execute on function public.enqueue_job_alerts(),public.escalate_job_alert(),public.claim_notification_outbox(integer,uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_notification_outbox(integer,uuid,uuid) to service_role;
