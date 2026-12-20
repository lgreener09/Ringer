-- No transcript copies. One row per observed call, including incomplete webhooks.
create table public.call_watch (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies on delete cascade,
 call_ref text not null,
 caller text,
 first_seen timestamptz not null default now(),
 attempted boolean not null default false,
 finished boolean not null default false,
 reviewed boolean not null default false,
 unique(company_id,call_ref)
);
alter table public.call_watch enable row level security;
revoke all on public.call_watch from public,anon,authenticated;
grant select,update(reviewed) on public.call_watch to authenticated;
grant select,insert,update on public.call_watch to service_role;
create policy read_watch on public.call_watch for select to authenticated using(public.is_member(company_id));
create policy close_watch on public.call_watch for update to authenticated using(public.is_member(company_id)) with check(public.is_member(company_id) and reviewed);
create index call_watch_open on public.call_watch(company_id,first_seen desc) where not reviewed;

-- A provider report can arrive before the booking link. Always use the latest saved link.
create view public.call_review with (security_invoker=true) as
select w.id,w.company_id,w.first_seen,coalesce(c.from_number,w.caller) as caller,
 case when not w.finished then 'missing_report'
      when w.attempted then 'unlinked_booking'
      else 'possible_missed' end as reason
from public.call_watch w
left join public.calls c on c.company_id=w.company_id and c.vapi_call_id=w.call_ref
where not w.reviewed and (
 (not w.finished and w.first_seen < now()-interval '20 minutes')
 or (w.finished and c.job_id is null and (w.attempted or
   (c.ended_reason='customer-ended-call' and c.duration_seconds < 90)
   or coalesce(c.ended_reason,'') ~* '(error|failed|no-answer|timeout)'))
);
revoke all on public.call_review from public,anon,authenticated;
grant select on public.call_review to authenticated,service_role;

-- Never move a saved call or job link to another shop during an upsert.
create function public.check_call_shop() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if (tg_op='UPDATE' and new.company_id is distinct from old.company_id)
 or (new.job_id is not null and not exists(select from public.jobs j where j.id=new.job_id and j.company_id=new.company_id))
 then raise exception 'Call shop mismatch'; end if;
 return new;
end $$;
revoke execute on function public.check_call_shop() from public,anon,authenticated;
create trigger check_call_shop before insert or update of company_id,job_id on public.calls
for each row execute function public.check_call_shop();
